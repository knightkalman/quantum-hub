import {
  compareEventsDesc,
  daysAgoIsoDate,
  isCurrentOrFutureYearEvent,
  isoDateFromUtc,
  isoDatetime,
  parsePublicationDate,
} from "../shared/dates.ts";
import { fetchBoundedText } from "../shared/http.ts";
import { parseFeedXml } from "../shared/rss.ts";
import { sanitizeText } from "../shared/text.ts";
import {
  CollectionError,
  EVENTS_RETENTION_DAYS,
  EVENTS_USER_AGENT,
  type EventAccessBasis,
  type EventCandidate,
  type EventLocation,
  type EventLocationGroup,
  type EventSource,
  type EventSourceRegistry,
  type SeedEvent,
  type SourceRunResult,
} from "../shared/types.ts";
import { canonicalizeUrl, hostMatchesDomains, stableId } from "../shared/url.ts";

export const LOCATION_PRECEDENCE: readonly EventLocationGroup[] = [
  "vienna",
  "europe",
  "us",
  "asia",
];

const ALLOWED_LOCATIONS = new Set<EventLocation>(["vienna", "europe", "us", "asia", "other"]);
const ALLOWED_LOCATION_GROUPS = new Set<EventLocationGroup>(["vienna", "europe", "us", "asia"]);

const ALLOWED_ACCESS_BASES = new Set<EventAccessBasis>([
  "public_feed_metadata",
  "public_bibliographic_metadata",
  "openalex_api",
  "crossref_api",
  "search_engine_api",
  "event_platform_api",
  "curated_primary_listing",
  "community_submission",
]);

const US_VIENNA_DISAMBIGUATION: readonly string[] = [
  "vienna, va",
  "vienna, virginia",
  "vienna virginia",
];

const LOCATION_TERMS: ReadonlyArray<readonly [EventLocationGroup, readonly string[]]> = [
  [
    "vienna",
    [
      "vienna",
      "wien",
      "hofburg",
      "austria center vienna",
      "medical university of vienna",
      "meduni wien",
      "wexelerate",
      "viennaup",
      "alma mater europaea",
      "messe wien",
      "praterstraße",
    ],
  ],
  [
    "europe",
    [
      "europe",
      "european",
      "eugms",
      "ardd",
      "emas",
      "esmo",
      "easd",
      "eaps",
      "escp",
      "eacts",
      "ebmt",
      "austria",
      "austrian",
      "österreich",
      "österreichischen",
      "innsbruck",
      "graz",
      "salzburg",
      "germany",
      "german",
      "deutschland",
      "deutschen",
      "berlin",
      "munich",
      "münchen",
      "heidelberg",
      "tutzing",
      "frankfurt",
      "hamburg",
      "cologne",
      "switzerland",
      "swiss",
      "schweizerischen",
      "zurich",
      "zürich",
      "basel",
      "geneva",
      "st. gallen",
      "st gallen",
      "lausanne",
      "bern",
      "united kingdom",
      "british",
      "scotland",
      "scottish",
      "london",
      "oxford",
      "edinburgh",
      "manchester",
      "france",
      "french",
      "paris",
      "lyon",
      "nice",
      "grenoble",
      "netherlands",
      "dutch",
      "amsterdam",
      "rotterdam",
      "utrecht",
      "denmark",
      "danish",
      "copenhagen",
      "sweden",
      "swedish",
      "stockholm",
      "gothenburg",
      "norway",
      "norwegian",
      "oslo",
      "finland",
      "finnish",
      "helsinki",
      "iceland",
      "reykjavik",
      "belgium",
      "brussels",
      "spain",
      "spanish",
      "madrid",
      "barcelona",
      "valencia",
      "italy",
      "italian",
      "milan",
      "rome",
      "florence",
      "bologna",
      "portugal",
      "lisbon",
      "porto",
      "ireland",
      "dublin",
      "poland",
      "warsaw",
      "krakow",
      "czech",
      "prague",
      "hungary",
      "budapest",
      "greece",
      "athens",
      "malta",
      "valletta",
    ],
  ],
  [
    "us",
    [
      "united states",
      "u.s.a.",
      "u.s.",
      "usa",
      "us fda",
      "american",
      "national institute on aging",
      "midwest aging",
      "rhode island",
      "boston",
      "san francisco",
      "san diego",
      "los angeles",
      "new york",
      "bethesda",
      "washington, dc",
      "washington, d.c.",
      "chicago",
      "seattle",
      "austin",
      "miami",
      "philadelphia",
      "atlanta",
      "houston",
      "novato",
      "buck institute",
      "stanford",
      "harvard",
      "colorado",
      "aspen",
      "north carolina",
      "raleigh",
    ],
  ],
  [
    "asia",
    [
      "asia",
      "asian",
      "asia-pacific",
      "asia pacific",
      "apscvir",
      "timepie",
      "singapore",
      "japan",
      "japanese",
      "tokyo",
      "kyoto",
      "osaka",
      "tsukuba",
      "yokohama",
      "korea",
      "korean",
      "seoul",
      "busan",
      "china",
      "chinese",
      "beijing",
      "shanghai",
      "shenzhen",
      "guangzhou",
      "hong kong",
      "taiwan",
      "taiwanese",
      "taipei",
      "india",
      "indian",
      "mumbai",
      "bengaluru",
      "bangalore",
      "new delhi",
      "thailand",
      "bangkok",
      "malaysia",
      "kuala lumpur",
      "vietnam",
      "indonesia",
      "philippines",
      "manila",
      "israel",
      "tel aviv",
      "jerusalem",
      "dubai",
      "abu dhabi",
      "united arab emirates",
      "riyadh",
      "saudi arabia",
      "doha",
      "qatar",
    ],
  ],
];

const EVENT_TAG_TERMS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["conference", ["conference", "conferences"]],
  ["symposium", ["symposium", "symposia"]],
  ["congress", ["congress", "congresses", "jahrestagung"]],
  ["workshop", ["workshop", "workshops"]],
  ["summit", ["summit", "summits"]],
  ["forum", ["forum", "forums", "colloquium"]],
  ["meeting", ["meeting", "annual meeting", "scientific meeting"]],
  ["consensus", ["consensus", "guideline", "guidelines"]],
  ["expo", ["expo", "expos", "exposition", "exhibition"]],
  ["quantum_ai", ["quantum ai", "quantum machine learning", "qml", "artificial intelligence", "machine learning"]],
  ["quantum_computing", ["quantum computing", "quantum information", "qubit", "qec", "cryptography"]],
  ["hybrid_or_online", ["virtual", "online", "webinar", "hybrid"]],
];

const KEYWORD_REGEX_CACHE = new Map<string, RegExp>();

function keywordMatches(text: string, keyword: string): boolean {
  let re = KEYWORD_REGEX_CACHE.get(keyword);
  if (!re) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    re = new RegExp(`(?<![a-z0-9äöüß])${escaped}(?![a-z0-9äöüß])`);
    KEYWORD_REGEX_CACHE.set(keyword, re);
  }
  return re.test(text);
}

export function normalizeLocationGroups(
  primaryLocation: EventLocation,
  groups?: Iterable<EventLocationGroup>,
): { location: EventLocation; locationGroups: EventLocationGroup[] } {
  const groupSet = new Set<EventLocationGroup>();
  if (groups) {
    for (const g of groups) {
      if (ALLOWED_LOCATION_GROUPS.has(g)) {
        groupSet.add(g);
      }
    }
  }
  if (primaryLocation !== "other" && ALLOWED_LOCATION_GROUPS.has(primaryLocation)) {
    groupSet.add(primaryLocation);
  }
  if (groupSet.has("vienna")) {
    groupSet.add("europe");
  }
  const ordered = LOCATION_PRECEDENCE.filter((loc) => groupSet.has(loc));
  return {
    location: ordered[0] ?? "other",
    locationGroups: ordered,
  };
}

export function classifyLocation(
  title: string,
  options?: { publisher?: string | null; defaultLocation?: EventLocation },
): { location: EventLocation; locationGroups: EventLocationGroup[]; tags: string[] } {
  const combined = `${title} ${options?.publisher ?? ""}`.toLowerCase();
  const isUsVienna = US_VIENNA_DISAMBIGUATION.some((term) => combined.includes(term));
  let scrubbedForVienna = combined;
  if (isUsVienna) {
    for (const term of US_VIENNA_DISAMBIGUATION) {
      scrubbedForVienna = scrubbedForVienna.replaceAll(term, " ");
    }
  }

  const matched = new Set<EventLocationGroup>();
  if (isUsVienna) {
    matched.add("us");
  }

  for (const [region, keywords] of LOCATION_TERMS) {
    const target = region === "vienna" ? scrubbedForVienna : combined;
    if (keywords.some((kw) => keywordMatches(target, kw))) {
      matched.add(region);
    }
  }

  const defLoc = options?.defaultLocation;
  if (defLoc && defLoc !== "other" && ALLOWED_LOCATION_GROUPS.has(defLoc) && !isUsVienna) {
    if (matched.size === 0) {
      matched.add(defLoc);
    } else if (
      defLoc === "vienna" &&
      !["innsbruck", "graz", "salzburg", "heidelberg", "berlin", "munich", "zurich"].some((c) =>
        keywordMatches(combined, c),
      )
    ) {
      matched.add("vienna");
    }
  }

  const { location, locationGroups } = normalizeLocationGroups("other", matched);

  const tagSet = new Set<string>(["needs_review", ...locationGroups]);
  for (const [tag, keywords] of EVENT_TAG_TERMS) {
    if (keywords.some((kw) => keywordMatches(combined, kw))) {
      tagSet.add(tag);
    }
  }
  const eventKinds = ["conference", "symposium", "congress", "workshop", "summit", "forum", "meeting"];
  if (!eventKinds.some((k) => tagSet.has(k))) {
    tagSet.add("event");
  }

  return { location, locationGroups, tags: [...tagSet].sort() };
}

export function validateEventCandidate(candidate: EventCandidate): void {
  if (candidate.schema_version !== 1) {
    throw new CollectionError("unsupported candidate schema version");
  }
  if (!ALLOWED_LOCATIONS.has(candidate.location)) {
    throw new CollectionError("candidate has an unknown location");
  }
  const uniqueGroups = new Set(candidate.location_groups);
  if (
    uniqueGroups.size !== candidate.location_groups.length ||
    candidate.location_groups.some((g) => !ALLOWED_LOCATION_GROUPS.has(g))
  ) {
    throw new CollectionError("candidate location_groups must be unique valid region keys");
  }
  if (
    candidate.location === "vienna" &&
    (!uniqueGroups.has("vienna") || !uniqueGroups.has("europe"))
  ) {
    throw new CollectionError("vienna events must include both vienna and europe in location_groups");
  }
  if (
    candidate.location !== "other" &&
    !uniqueGroups.has(candidate.location)
  ) {
    throw new CollectionError("primary location must be present in location_groups");
  }
  if (candidate.location === "other" && candidate.location_groups.length > 0) {
    throw new CollectionError("other location must have empty location_groups");
  }
  if (!ALLOWED_ACCESS_BASES.has(candidate.content_access_basis)) {
    throw new CollectionError("candidate has an unknown content-access basis");
  }
  if (candidate.review_state !== "candidate") {
    throw new CollectionError("collector output must remain a candidate");
  }
  if (candidate.summary !== null && candidate.summary.length > 1200) {
    throw new CollectionError("candidate summary exceeds 1200 characters");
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
  if (candidate.publication_date_precision === "day" && !candidate.publication_date) {
    throw new CollectionError("day-precision dates must have a normalized publication date");
  }
  if (candidate.publication_date_precision !== "day" && candidate.publication_date !== null) {
    throw new CollectionError("partial dates must not be represented as exact dates");
  }
  if (candidate.publication_date_raw !== null && candidate.publication_date_raw.length > 80) {
    throw new CollectionError("raw publication date exceeds 80 characters");
  }
}

export async function buildEventCandidate(params: {
  source: EventSource;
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
  accessBasis: EventAccessBasis;
  summary?: string | null;
}): Promise<EventCandidate> {
  const cleanTitle = sanitizeText(params.title);
  if (!cleanTitle || cleanTitle.length > 500) {
    throw new CollectionError("event title is empty or exceeds 500 characters");
  }
  const canonicalUrl = canonicalizeUrl(params.articleUrl, params.source.allowed_domains, {
    checkPredatory: true,
    label: "event",
  });
  const resolvedPublisher =
    params.publisher && params.publisher.trim()
      ? sanitizeText(params.publisher).slice(0, 250)
      : sanitizeText(params.source.publisher);
  const cleanAuthor =
    params.author && params.author.trim()
      ? sanitizeText(params.author).slice(0, 250) || null
      : null;
  const { location, locationGroups, tags } = classifyLocation(cleanTitle, {
    publisher: resolvedPublisher,
    defaultLocation: params.source.default_location,
  });
  const cleanSummary = params.summary ? sanitizeText(params.summary).slice(0, 1200) || null : null;
  const itemId = await stableId(canonicalUrl);

  const candidate: EventCandidate = {
    schema_version: 1,
    item_id: itemId,
    source_id: params.source.source_id,
    source_record_id: String(params.upstreamId),
    title: cleanTitle,
    publisher: resolvedPublisher,
    author: cleanAuthor,
    source_url: canonicalUrl,
    publication_date: params.publicationDate,
    publication_date_precision:
      params.publicationDatePrecision ?? (params.publicationDate ? "day" : "unknown"),
    publication_date_raw: params.publicationDateRaw ?? null,
    collected_at: params.collectedAt,
    content_access_basis: params.accessBasis,
    location,
    location_groups: locationGroups,
    location_method: "rules_candidate",
    tags,
    summary: cleanSummary,
    evidence_notes: null,
    review_state: "candidate",
    run_id: params.runId,
    last_updated: params.collectedAt,
  };
  validateEventCandidate(candidate);
  return candidate;
}

export function mergeEventCandidate(
  existing: EventCandidate,
  incoming: EventCandidate,
): EventCandidate {
  const combinedGroups = new Set<EventLocationGroup>([
    ...existing.location_groups,
    ...incoming.location_groups,
  ]);
  const { location, locationGroups } = normalizeLocationGroups("other", combinedGroups);
  const combinedTags = [
    ...new Set<string>([...existing.tags, ...incoming.tags, ...locationGroups]),
  ].sort();

  const merged: EventCandidate = {
    ...existing,
    location,
    location_groups: locationGroups,
    tags: combinedTags,
    summary: incoming.summary || existing.summary,
  };
  validateEventCandidate(merged);
  return merged;
}

async function loadSeedCandidates(
  source: EventSource,
  collectedAt: string,
  runId: string,
  accessBasis: EventAccessBasis = "curated_primary_listing",
  extraItems: SeedEvent[] = [],
): Promise<EventCandidate[]> {
  const candidates: EventCandidate[] = [];
  const seenUrls = new Set<string>();

  const processList = async (list: SeedEvent[], basis: EventAccessBasis) => {
    for (const item of list) {
      if (!item || typeof item.title !== "string" || typeof item.url !== "string") continue;
      const isoDate = item.date ?? "";
      const rawText = item.date_raw || isoDate || "";
      let pubDate: string | null;
      let pubPrecision: "day" | "month" | "year" | "unknown";
      let pubRaw: string | null;
      if (isoDate) {
        const parsed = parsePublicationDate(isoDate);
        pubDate = parsed.date;
        pubPrecision = parsed.precision;
        pubRaw = rawText ? rawText.slice(0, 80) : null;
      } else {
        const parsed = parsePublicationDate(rawText);
        pubDate = parsed.date;
        pubPrecision = parsed.precision;
        pubRaw = parsed.raw;
      }
      try {
        const candidate = await buildEventCandidate({
          source,
          upstreamId: String(item.id || item.url),
          title: item.title,
          articleUrl: item.url,
          publicationDate: pubDate,
          publicationDatePrecision: pubPrecision,
          publicationDateRaw: pubRaw,
          author: item.author ?? null,
          publisher: item.publisher ?? null,
          collectedAt,
          runId,
          accessBasis: basis,
          summary: item.summary ?? null,
        });
        if (!seenUrls.has(candidate.source_url)) {
          candidates.push(candidate);
          seenUrls.add(candidate.source_url);
        }
      } catch (error) {
        if (error instanceof CollectionError) continue;
        throw error;
      }
    }
  };

  await processList(source.seed_events ?? [], accessBasis);
  if (extraItems.length > 0) {
    await processList(extraItems, "community_submission");
  }
  return candidates;
}

export async function parseEventsRss(
  source: EventSource,
  xml: string,
  collectedAt: string,
  runId: string,
): Promise<EventCandidate[]> {
  const entries = parseFeedXml(xml);
  const filterTerms = (source.filter_terms ?? []).map((t) => t.toLowerCase());
  const candidates: EventCandidate[] = [];

  for (const entry of entries) {
    if (
      filterTerms.length > 0 &&
      !filterTerms.some((term) => entry.title.toLowerCase().includes(term))
    ) {
      continue;
    }
    const parsedDate = parsePublicationDate(entry.rawDate);
    try {
      const candidate = await buildEventCandidate({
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

export function buildOpenAlexWorksUrl(source: EventSource, now: Date = new Date()): string {
  const base = source.feed_url.replace(/\/+$/, "");
  // Avoid double "/works/works" bug present when feed_url already ends with "/works".
  const endpoint = base.endsWith("/works") ? base : `${base}/works`;
  const query = source.query || "quantum computing conference";
  const maxResults = Math.min(Number(source.max_results ?? 20), 50);
  const windowDays = Number(source.date_window_days ?? 365);
  const fromDate = daysAgoIsoDate(now, Math.max(1, Math.min(windowDays, 730)));
  const params = new URLSearchParams({
    search: query,
    filter: `from_publication_date:${fromDate}`,
    "per-page": String(maxResults),
    sort: "publication_date:desc",
    mailto: "quantum-hub@vepner.com",
  });
  return `${endpoint}?${params}`;
}

export async function fetchEventsOpenAlex(
  source: EventSource,
  collectedAt: string,
  runId: string,
  fetchFn?: typeof fetch,
): Promise<EventCandidate[]> {
  const candidates: EventCandidate[] = [];
  const searchUrl = buildOpenAlexWorksUrl(source);

  try {
    const raw = await fetchBoundedText(searchUrl, {
      userAgent: EVENTS_USER_AGENT,
      fetchFn,
    });
    const data = JSON.parse(raw) as {
      results?: Array<{
        id?: string;
        title?: string;
        doi?: string;
        publication_date?: string;
        primary_location?: {
          landing_page_url?: string;
          source?: { display_name?: string };
        };
        authorships?: Array<{ author?: { display_name?: string } }>;
      }>;
    };
    for (const work of data.results ?? []) {
      if (!work.title || typeof work.title !== "string") continue;
      const workUrl = work.doi || work.primary_location?.landing_page_url || work.id;
      if (!workUrl || !workUrl.startsWith("https://")) continue;
      const firstAuthor = work.authorships?.[0]?.author?.display_name ?? null;
      const publisherName =
        work.primary_location?.source?.display_name || source.publisher;
      const parsedDate = parsePublicationDate(work.publication_date ?? "");
      try {
        const candidate = await buildEventCandidate({
          source,
          upstreamId: work.id || workUrl,
          title: work.title,
          articleUrl: workUrl,
          publicationDate: parsedDate.date,
          publicationDatePrecision: parsedDate.precision,
          publicationDateRaw: parsedDate.raw,
          author: firstAuthor,
          publisher: publisherName,
          collectedAt,
          runId,
          accessBasis: "openalex_api",
        });
        candidates.push(candidate);
      } catch (error) {
        if (error instanceof CollectionError) continue;
        throw error;
      }
    }
  } catch (error) {
    // If OpenAlex has curated fallback seeds, preserve them; otherwise propagate failure.
    if (!source.seed_events || source.seed_events.length === 0) {
      throw error instanceof CollectionError
        ? error
        : new CollectionError(`OpenAlex fetch failed: ${String(error)}`);
    }
  }

  const seeds = await loadSeedCandidates(source, collectedAt, runId, "curated_primary_listing");
  const existingUrls = new Set(candidates.map((c) => c.source_url));
  for (const seed of seeds) {
    if (!existingUrls.has(seed.source_url)) {
      candidates.push(seed);
      existingUrls.add(seed.source_url);
    }
  }
  return candidates;
}

export async function fetchCommunityDirectory(
  source: EventSource,
  collectedAt: string,
  runId: string,
  submissions: SeedEvent[] = [],
): Promise<EventCandidate[]> {
  return loadSeedCandidates(
    source,
    collectedAt,
    runId,
    "curated_primary_listing",
    submissions,
  );
}

export function validateEventSources(registry: EventSourceRegistry): EventSource[] {
  if (registry.registry_version !== 1 || !Array.isArray(registry.sources)) {
    throw new CollectionError("event source registry has an unsupported or invalid shape");
  }
  const seen = new Set<string>();
  for (const source of registry.sources) {
    if (!source.source_id || seen.has(source.source_id)) {
      throw new CollectionError("event source IDs must be present and unique");
    }
    seen.add(source.source_id);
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
    throw new CollectionError("event source registry contains no enabled sources");
  }
  return enabled;
}

export function mergeAndPruneEventSourceItems(params: {
  existing: EventCandidate[];
  incoming: EventCandidate[];
  now: Date;
}): { items: EventCandidate[]; newCount: number } {
  const referenceDateIso = isoDateFromUtc(params.now);
  const currentYear = Number.parseInt(referenceDateIso.slice(0, 4), 10);
  const cutoffIso = daysAgoIsoDate(params.now, EVENTS_RETENTION_DAYS);

  const byId = new Map<string, EventCandidate>();
  for (const item of params.existing) {
    if (
      item.collected_at.slice(0, 10) >= cutoffIso &&
      isCurrentOrFutureYearEvent(item, currentYear)
    ) {
      byId.set(item.item_id, item);
    }
  }

  let newCount = 0;
  for (const candidate of params.incoming) {
    if (!isCurrentOrFutureYearEvent(candidate, currentYear)) continue;
    const prev = byId.get(candidate.item_id);
    if (!prev) {
      byId.set(candidate.item_id, candidate);
      newCount += 1;
    } else {
      byId.set(candidate.item_id, mergeEventCandidate(prev, candidate));
    }
  }

  const sorted = [...byId.values()].sort((a, b) =>
    compareEventsDesc(a, b, referenceDateIso),
  );
  return { items: sorted, newCount };
}

export async function collectSingleEventSource(params: {
  source: EventSource;
  existingItems: EventCandidate[];
  runId: string;
  now?: Date;
  submissions?: SeedEvent[];
  fetchFn?: typeof fetch;
}): Promise<{ items: EventCandidate[]; result: SourceRunResult }> {
  const runTime = params.now ?? new Date();
  const collectedAt = isoDatetime(runTime);
  let candidates: EventCandidate[];

  if (params.source.source_type === "community_directory") {
    candidates = await fetchCommunityDirectory(
      params.source,
      collectedAt,
      params.runId,
      params.submissions ?? [],
    );
  } else if (params.source.source_type === "rss") {
    const xml = await fetchBoundedText(params.source.feed_url, {
      userAgent: EVENTS_USER_AGENT,
      fetchFn: params.fetchFn,
    });
    candidates = await parseEventsRss(params.source, xml, collectedAt, params.runId);
  } else if (params.source.source_type === "openalex") {
    candidates = await fetchEventsOpenAlex(
      params.source,
      collectedAt,
      params.runId,
      params.fetchFn,
    );
  } else {
    candidates = await loadSeedCandidates(
      params.source,
      collectedAt,
      params.runId,
      "curated_primary_listing",
    );
  }

  const { items, newCount } = mergeAndPruneEventSourceItems({
    existing: params.existingItems,
    incoming: candidates,
    now: runTime,
  });

  return {
    items,
    result: {
      source_id: params.source.source_id,
      status: "success",
      fetched: candidates.length,
      new: newCount,
    },
  };
}
