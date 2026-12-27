import { daysAgoIsoDate, isoDatetime, parsePublicationDate } from "../shared/dates.ts";
import { fetchBoundedText } from "../shared/http.ts";
import { parseFeedXml } from "../shared/rss.ts";
import { sanitizeText } from "../shared/text.ts";
import {
  CollectionError,
  MAX_NEWS_ITEMS_PER_FETCH,
  MAX_NEWS_ITEMS_PER_SOURCE,
  NEWS_RETENTION_DAYS,
  NEWS_USER_AGENT,
  type NewsCandidate,
  type NewsCategory,
  type NewsSource,
  type NewsSourceRegistry,
  type SourceRunResult,
} from "../shared/types.ts";
import { canonicalizeUrl, hostMatchesDomains, stableIdSync } from "../shared/url.ts";

export const CATEGORY_TERMS: ReadonlyArray<readonly [NewsCategory, readonly string[]]> = [
  [
    "quantum_ai",
    [
      "quantum ai",
      "quantum-ai",
      "quantum machine learning",
      "qml",
      "artificial intelligence",
      "machine learning",
      "neural network",
      "neural quantum",
      "deep learning",
      "generative ai",
      "llm",
      "ai decoder",
      "reinforcement learning",
      "quantum neural",
      "hybrid quantum-classical",
    ],
  ],
  [
    "quantum_computing",
    [
      "quantum comput",
      "qubit",
      "error correction",
      "qec",
      "qldpc",
      "surface code",
      "logical qubit",
      "quantum processor",
      "quantum chip",
      "quantum circuit",
      "quantum algorithm",
      "quantum advantage",
      "quantum supremacy",
      "fault-tolerant",
      "fault tolerant",
      "post-quantum",
      "cryptography",
      "qpu",
      "quantum software",
      "quantum annealing",
    ],
  ],
  [
    "quantum_mechanics",
    [
      "quantum mechanic",
      "wave function",
      "wavefunction",
      "schrödinger",
      "schrodinger",
      "decoherence",
      "bell inequality",
      "bell test",
      "measurement problem",
      "many-body",
      "many body",
      "eigenstate",
      "tunneling",
      "tunnelling",
      "hamiltonian",
      "superposition",
      "uncertainty principle",
      "hilbert space",
    ],
  ],
];

export const TAG_TERMS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["error_correction", ["error correction", "qec", "qldpc", "surface code", "fault-tolerant"]],
  ["quantum_ai", ["quantum ai", "machine learning", "neural", "artificial intelligence", "qml"]],
  ["logical_qubits", ["logical qubit", "logical qubits", "magic state"]],
  ["photonics", ["photonic", "photon", "optical", "interferometer"]],
  ["superconducting", ["superconducting", "transmon", "josephson"]],
  ["neutral_atoms", ["neutral atom", "rydberg", "optical tweezer"]],
  ["trapped_ions", ["trapped ion", "trapped-ion", "ion trap"]],
  ["post_quantum_crypto", ["post-quantum", "quantum cryptography", "qkd", "quantum key"]],
  ["entanglement", ["entangle", "bell test", "bell inequality"]],
  ["quantum_simulation", ["quantum simulat", "many-body", "hamiltonian"]],
];

const ALLOWED_CATEGORIES = new Set<NewsCategory>([
  "quantum_computing",
  "quantum_physics",
  "quantum_mechanics",
  "quantum_ai",
]);

const ALLOWED_ACCESS_BASES = new Set([
  "public_feed_metadata",
  "public_bibliographic_metadata",
]);

const ALLOWED_PRECISIONS = new Set(["day", "month", "year", "unknown"]);

function compileTermsRegex(terms: readonly string[]): RegExp {
  return new RegExp(
    terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
    "i",
  );
}

const CATEGORY_REGEXES: ReadonlyArray<readonly [NewsCategory, RegExp]> = CATEGORY_TERMS.map(
  ([category, terms]) => [category, compileTermsRegex(terms)] as const,
);

const TAG_REGEXES: ReadonlyArray<readonly [string, RegExp]> = TAG_TERMS.map(
  ([tag, terms]) => [tag, compileTermsRegex(terms)] as const,
);

export function classifyNews(title: string): { category: NewsCategory; tags: string[] } {
  let category: NewsCategory = "quantum_physics";
  for (let i = 0; i < CATEGORY_REGEXES.length; i++) {
    const [candidate, regex] = CATEGORY_REGEXES[i];
    if (regex.test(title)) {
      category = candidate;
      break;
    }
  }

  const tagSet = new Set<string>([category, "needs_review"]);
  for (let i = 0; i < TAG_REGEXES.length; i++) {
    const [tag, regex] = TAG_REGEXES[i];
    if (regex.test(title)) {
      tagSet.add(tag);
    }
  }
  return { category, tags: [...tagSet].sort() };
}

export function validateNewsCandidate(candidate: NewsCandidate): void {
  if (candidate.schema_version !== 1) {
    throw new CollectionError("unsupported candidate schema version");
  }
  if (!ALLOWED_CATEGORIES.has(candidate.category)) {
    throw new CollectionError("candidate has an unknown category");
  }
  if (!ALLOWED_ACCESS_BASES.has(candidate.content_access_basis)) {
    throw new CollectionError("candidate has an unknown content-access basis");
  }
  if (candidate.review_state !== "candidate" || candidate.summary !== null) {
    throw new CollectionError("collector output must remain an unsummarized candidate");
  }
  if (candidate.evidence_notes !== null) {
    throw new CollectionError("collector output must not invent evidence notes");
  }
  if (!candidate.title || !candidate.title.trim() || candidate.title.length > 500) {
    throw new CollectionError("candidate title must be non-empty text <= 500 chars");
  }
  if (!candidate.publisher || !candidate.publisher.trim()) {
    throw new CollectionError("candidate publisher must be non-empty text");
  }
  if (!/^[a-f0-9]{64}$/.test(candidate.item_id)) {
    throw new CollectionError("candidate item ID must be a SHA-256 hex digest");
  }
  if (!candidate.source_url.startsWith("https://")) {
    throw new CollectionError("candidate source URL must use HTTPS");
  }
  if (!ALLOWED_PRECISIONS.has(candidate.publication_date_precision)) {
    throw new CollectionError("candidate publication-date precision is invalid");
  }
  if (candidate.publication_date_precision === "day" && !candidate.publication_date) {
    throw new CollectionError("day-precision dates must have a normalized publication date");
  }
  if (candidate.publication_date_precision !== "day" && candidate.publication_date !== null) {
    throw new CollectionError("partial dates must not be represented as exact dates");
  }
  if (candidate.publication_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(candidate.publication_date)) {
    throw new CollectionError("candidate publication date must be an ISO date");
  }
  if (candidate.publication_date_raw !== null && candidate.publication_date_raw.length > 80) {
    throw new CollectionError("raw publication date exceeds 80 characters");
  }
  const uniqueTags = new Set(candidate.tags);
  if (
    uniqueTags.size !== candidate.tags.length ||
    candidate.tags.some((t) => !/^[a-z0-9][a-z0-9_-]*$/.test(t))
  ) {
    throw new CollectionError("candidate tags must be unique normalized strings");
  }
}

export async function buildNewsCandidate(params: {
  source: NewsSource;
  upstreamId: string;
  title: string;
  articleUrl: string;
  publicationDate: string | null;
  publicationDatePrecision?: "day" | "month" | "year" | "unknown";
  publicationDateRaw?: string | null;
  author: string | null;
  publisher?: string | null;
  collectedAt: string;
  runId: string;
  accessBasis: "public_feed_metadata" | "public_bibliographic_metadata";
}): Promise<NewsCandidate> {
  const cleanTitle = sanitizeText(params.title);
  if (!cleanTitle || cleanTitle.length > 500) {
    throw new CollectionError("article title is empty or exceeds 500 characters");
  }
  const canonicalUrl = canonicalizeUrl(params.articleUrl, params.source.allowed_domains, {
    label: "article",
  });
  const { category, tags } = classifyNews(cleanTitle);
  const cleanAuthor =
    params.author && params.author.trim()
      ? sanitizeText(params.author).slice(0, 250) || null
      : null;
  const cleanPublisher =
    params.publisher && params.publisher.trim()
      ? sanitizeText(params.publisher).slice(0, 250)
      : sanitizeText(params.source.publisher);
  const itemId = stableIdSync(canonicalUrl);

  const candidate: NewsCandidate = {
    schema_version: 1,
    item_id: itemId,
    source_id: params.source.source_id,
    source_record_id: String(params.upstreamId),
    title: cleanTitle,
    publisher: cleanPublisher,
    author: cleanAuthor,
    source_url: canonicalUrl,
    publication_date: params.publicationDate,
    publication_date_precision:
      params.publicationDatePrecision ?? (params.publicationDate ? "day" : "unknown"),
    publication_date_raw: params.publicationDateRaw ?? null,
    collected_at: params.collectedAt,
    content_access_basis: params.accessBasis,
    category,
    category_method: "rules_candidate",
    tags,
    summary: null,
    evidence_notes: null,
    review_state: "candidate",
    run_id: params.runId,
    last_updated: params.collectedAt,
  };
  validateNewsCandidate(candidate);
  return candidate;
}

export async function parseNewsRss(
  source: NewsSource,
  xml: string,
  collectedAt: string,
  runId: string,
  maxItems: number = MAX_NEWS_ITEMS_PER_FETCH,
): Promise<NewsCandidate[]> {
  const entries = parseFeedXml(xml);
  const filterTerms = (source.filter_terms ?? []).map((t) => t.toLowerCase());
  const dateCache = new Map<string, ReturnType<typeof parsePublicationDate>>();
  const candidates: NewsCandidate[] = [];

  for (const entry of entries) {
    if (candidates.length >= maxItems) {
      break;
    }
    if (
      filterTerms.length > 0 &&
      !filterTerms.some((term) => entry.title.toLowerCase().includes(term))
    ) {
      continue;
    }
    let parsedDate = dateCache.get(entry.rawDate);
    if (!parsedDate) {
      parsedDate = parsePublicationDate(entry.rawDate);
      dateCache.set(entry.rawDate, parsedDate);
    }
    try {
      const candidate = await buildNewsCandidate({
        source,
        upstreamId: entry.link,
        title: entry.title,
        articleUrl: entry.link,
        publicationDate: parsedDate.date,
        publicationDatePrecision: parsedDate.precision,
        publicationDateRaw: parsedDate.raw,
        author: entry.author,
        collectedAt,
        runId,
        accessBasis: "public_feed_metadata",
      });
      candidates.push(candidate);
    } catch (error) {
      if (error instanceof CollectionError) continue;
      throw error;
    }
  }
  return candidates;
}

export async function fetchNewsPubmed(
  source: NewsSource,
  collectedAt: string,
  runId: string,
  fetchFn?: typeof fetch,
): Promise<NewsCandidate[]> {
  const base = source.feed_url.replace(/\/+$/, "");
  const searchParams = new URLSearchParams({
    db: "pubmed",
    term: source.query ?? "",
    datetype: "pdat",
    reldate: String(source.date_window_days ?? 30),
    retmax: String(source.max_results ?? 50),
    retmode: "json",
    sort: "date",
  });
  const searchRaw = await fetchBoundedText(`${base}/esearch.fcgi?${searchParams}`, {
    userAgent: NEWS_USER_AGENT,
    fetchFn,
  });
  let identifiers: string[];
  try {
    const parsed = JSON.parse(searchRaw) as { esearchresult?: { idlist?: string[] } };
    identifiers = parsed.esearchresult?.idlist ?? [];
    if (!Array.isArray(identifiers)) {
      throw new Error("idlist is not an array");
    }
  } catch (error) {
    throw new CollectionError(`invalid PubMed ESearch response: ${String(error)}`);
  }
  if (identifiers.length === 0) return [];

  const summaryParams = new URLSearchParams({
    db: "pubmed",
    id: identifiers.join(","),
    retmode: "json",
    version: "2.0",
  });
  const summaryRaw = await fetchBoundedText(`${base}/esummary.fcgi?${summaryParams}`, {
    userAgent: NEWS_USER_AGENT,
    fetchFn,
  });
  let result: Record<string, unknown>;
  try {
    const parsed = JSON.parse(summaryRaw) as { result?: Record<string, unknown> };
    if (!parsed.result || typeof parsed.result !== "object") {
      throw new Error("missing result object");
    }
    result = parsed.result;
  } catch (error) {
    throw new CollectionError(`invalid PubMed ESummary response: ${String(error)}`);
  }

  const uids = Array.isArray(result.uids) ? (result.uids as string[]) : identifiers;
  const candidates: NewsCandidate[] = [];
  for (const id of uids) {
    const record = result[id] as
      | {
          title?: unknown;
          authors?: Array<{ name?: string }>;
          pubdate?: string;
          epubdate?: string;
          fulljournalname?: string;
        }
      | undefined;
    if (!record || typeof record !== "object" || typeof record.title !== "string" || !record.title.trim()) {
      continue;
    }
    const firstAuthor = record.authors?.[0]?.name ?? null;
    const rawDate = record.pubdate || record.epubdate || "";
    const parsedDate = parsePublicationDate(rawDate);
    try {
      const candidate = await buildNewsCandidate({
        source,
        upstreamId: id,
        title: record.title,
        articleUrl: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
        publicationDate: parsedDate.date,
        publicationDatePrecision: parsedDate.precision,
        publicationDateRaw: parsedDate.raw,
        author: firstAuthor,
        publisher: record.fulljournalname ?? null,
        collectedAt,
        runId,
        accessBasis: "public_bibliographic_metadata",
      });
      candidates.push(candidate);
    } catch (error) {
      if (error instanceof CollectionError) continue;
      throw error;
    }
  }
  return candidates;
}

export function validateNewsSources(registry: NewsSourceRegistry): NewsSource[] {
  if (registry.registry_version !== 1 || !Array.isArray(registry.sources)) {
    throw new CollectionError("source registry has an unsupported or invalid shape");
  }
  const seen = new Set<string>();
  for (const source of registry.sources) {
    if (!source.source_id || seen.has(source.source_id)) {
      throw new CollectionError("source IDs must be present and unique");
    }
    seen.add(source.source_id);
    if (source.source_type !== "rss" && source.source_type !== "pubmed_eutils") {
      throw new CollectionError(`${source.source_id} has an unsupported source type`);
    }
    const url = new URL(source.feed_url);
    if (url.protocol !== "https:" || !url.hostname) {
      throw new CollectionError(`${source.source_id} feed URL must use HTTPS`);
    }
    if (source.source_type === "rss" && !hostMatchesDomains(url.hostname, source.allowed_domains)) {
      throw new CollectionError(`${source.source_id} RSS host is outside its allowlist`);
    }
  }
  const enabled = registry.sources.filter((s) => s.enabled === true);
  if (enabled.length === 0) {
    throw new CollectionError("source registry contains no enabled sources");
  }
  return enabled;
}

export function mergeAndPruneNewsSourceItems(params: {
  existing: NewsCandidate[];
  incoming: NewsCandidate[];
  now: Date;
  maxItems?: number;
}): { items: NewsCandidate[]; newCount: number } {
  const cutoffIso = daysAgoIsoDate(params.now, NEWS_RETENTION_DAYS);
  const maxItems = params.maxItems ?? MAX_NEWS_ITEMS_PER_SOURCE;
  const byId = new Map<string, NewsCandidate>();

  for (const item of params.existing) {
    if (item.collected_at.slice(0, 10) >= cutoffIso) {
      byId.set(item.item_id, item);
    }
  }

  let newCount = 0;
  for (const candidate of params.incoming) {
    if (!byId.has(candidate.item_id)) {
      byId.set(candidate.item_id, candidate);
      newCount += 1;
    }
  }

  const sorted = [...byId.values()].sort((a, b) => {
    const da = a.publication_date ?? "";
    const db = b.publication_date ?? "";
    if (da !== db) return db.localeCompare(da);
    return b.item_id.localeCompare(a.item_id);
  });

  return {
    items: sorted.slice(0, maxItems),
    newCount,
  };
}

export async function collectSingleNewsSource(params: {
  source: NewsSource;
  existingItems: NewsCandidate[];
  runId: string;
  now?: Date;
  fetchFn?: typeof fetch;
}): Promise<{ items: NewsCandidate[]; result: SourceRunResult }> {
  const runTime = params.now ?? new Date();
  const collectedAt = isoDatetime(runTime);
  const fetchedCandidates =
    params.source.source_type === "rss"
      ? await parseNewsRss(
          params.source,
          await fetchBoundedText(params.source.feed_url, {
            userAgent: NEWS_USER_AGENT,
            fetchFn: params.fetchFn,
          }),
          collectedAt,
          params.runId,
        )
      : await fetchNewsPubmed(params.source, collectedAt, params.runId, params.fetchFn);

  const { items, newCount } = mergeAndPruneNewsSourceItems({
    existing: params.existingItems,
    incoming: fetchedCandidates,
    now: runTime,
  });

  return {
    items,
    result: {
      source_id: params.source.source_id,
      status: "success",
      fetched: fetchedCandidates.length,
      new: newCount,
    },
  };
}
