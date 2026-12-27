import { isoDatetime } from "../shared/dates.ts";
import {
  CollectionError,
  type NewsCandidate,
  type NewsPreviewSlice,
  type NewsSource,
  type PublicNewsFeed,
  type PublicNewsItem,
  type PublicSourceResult,
  type SourceRunResult,
} from "../shared/types.ts";
import { hostMatchesDomains } from "../shared/url.ts";
import { validateNewsCandidate } from "./collector.ts";

export function projectNewsCandidate(
  candidate: NewsCandidate,
  enabledSources: Map<string, NewsSource>,
): PublicNewsItem {
  validateNewsCandidate(candidate);
  const source = enabledSources.get(candidate.source_id);
  if (!source) {
    throw new CollectionError("candidate source is not currently enabled");
  }
  const host = new URL(candidate.source_url).hostname.toLowerCase();
  if (!hostMatchesDomains(host, source.allowed_domains)) {
    throw new CollectionError("candidate article URL is outside its source allowlist");
  }
  if (candidate.summary !== null || candidate.evidence_notes !== null) {
    throw new CollectionError("metadata-only publication cannot include generated summaries");
  }

  return {
    item_id: candidate.item_id,
    title: candidate.title,
    publisher: candidate.publisher,
    author: candidate.author,
    source_url: candidate.source_url,
    publication_date: candidate.publication_date,
    publication_date_precision: candidate.publication_date_precision,
    publication_date_raw: candidate.publication_date_raw,
    category: candidate.category,
    tags: candidate.tags,
    summary: null,
    evidence_notes: null,
    review_state: "candidate",
  };
}

export function buildPublicNewsFeed(params: {
  candidates: NewsCandidate[];
  sources: NewsSource[];
  sourceResults: SourceRunResult[];
  startedAt: string;
  generatedAt?: Date;
}): PublicNewsFeed {
  const succeeded = params.sourceResults.filter((r) => r.status === "success").length;
  const total = params.sources.length;
  if (succeeded < 1) {
    throw new CollectionError("collector run has no successful sources");
  }
  if (params.sourceResults.length !== total) {
    throw new CollectionError("collector source result count is inconsistent");
  }

  const enabledSources = new Map(params.sources.map((s) => [s.source_id, s]));
  const itemsById = new Map<string, PublicNewsItem>();

  for (const candidate of params.candidates) {
    if (!enabledSources.has(candidate.source_id)) continue;
    const item = projectNewsCandidate(candidate, enabledSources);
    if (!itemsById.has(item.item_id)) {
      itemsById.set(item.item_id, item);
    }
  }

  const publicSourceResults: PublicSourceResult[] = params.sourceResults.map((result) => {
    if (!enabledSources.has(result.source_id)) {
      throw new CollectionError("collector result contains an unknown source");
    }
    const out: PublicSourceResult = {
      source_id: result.source_id,
      status: result.status,
    };
    if (typeof result.fetched === "number" && result.fetched >= 0) {
      out.fetched = result.fetched;
    }
    if (typeof result.new === "number" && result.new >= 0) {
      out.new = result.new;
    }
    return out;
  });

  const sortedItems = [...itemsById.values()].sort((a, b) => {
    const da = a.publication_date ?? "";
    const db = b.publication_date ?? "";
    if (da !== db) return db.localeCompare(da);
    return b.item_id.localeCompare(a.item_id);
  });

  return {
    schema_version: 1,
    publication_status: "metadata_roundup",
    generated_at: isoDatetime(params.generatedAt ?? new Date()),
    last_successful_collection: params.startedAt,
    collection_status: succeeded < total ? "partial" : "success",
    sources_succeeded: succeeded,
    sources_total: total,
    source_results: publicSourceResults,
    items: sortedItems,
  };
}

export function buildNewsPreview(feed: PublicNewsFeed, limit = 5): NewsPreviewSlice {
  return {
    total: feed.items.length,
    generated_at: feed.generated_at,
    last_successful_collection: feed.last_successful_collection,
    collection_status: feed.collection_status,
    items: feed.items.slice(0, limit),
  };
}
