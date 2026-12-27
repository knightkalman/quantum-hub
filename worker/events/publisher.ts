import {
  compareEventsDesc,
  compareEventsNearest,
  isCurrentOrFutureYearEvent,
  isoDatetime,
} from "../shared/dates.ts";
import {
  CollectionError,
  type EventCandidate,
  type EventSource,
  type EventsPreviewSlice,
  type PublicEventItem,
  type PublicEventsFeed,
  type PublicSourceResult,
  type SourceRunResult,
} from "../shared/types.ts";
import { hostMatchesDomains } from "../shared/url.ts";
import { mergeEventCandidate, validateEventCandidate } from "./collector.ts";

export function projectEventCandidate(
  candidate: EventCandidate,
  enabledSources: Map<string, EventSource>,
): PublicEventItem {
  validateEventCandidate(candidate);
  const source = enabledSources.get(candidate.source_id);
  if (!source) {
    throw new CollectionError("candidate source is not currently enabled");
  }
  const host = new URL(candidate.source_url).hostname.toLowerCase();
  if (!hostMatchesDomains(host, source.allowed_domains)) {
    throw new CollectionError("candidate event URL is outside its source allowlist");
  }
  if (candidate.evidence_notes !== null) {
    throw new CollectionError("metadata-only publication cannot include unreviewed evidence notes");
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
    location: candidate.location,
    location_groups: candidate.location_groups,
    tags: candidate.tags,
    summary: candidate.summary,
    evidence_notes: null,
    review_state: candidate.review_state,
  };
}

export function buildPublicEventsFeed(params: {
  candidates: EventCandidate[];
  sources: EventSource[];
  sourceResults: SourceRunResult[];
  startedAt: string;
  generatedAt?: Date;
}): PublicEventsFeed {
  const succeeded = params.sourceResults.filter((r) => r.status === "success").length;
  const total = params.sources.length;
  if (succeeded < 1) {
    throw new CollectionError("collector run has no successful sources");
  }
  if (params.sourceResults.length !== total) {
    throw new CollectionError("collector source result count is inconsistent");
  }

  const referenceDateIso = params.startedAt.slice(0, 10);
  const currentYear = Number.parseInt(referenceDateIso.slice(0, 4), 10);
  const enabledSources = new Map(params.sources.map((s) => [s.source_id, s]));

  // Merge duplicates across sources before projecting.
  const mergedById = new Map<string, EventCandidate>();
  for (const candidate of params.candidates) {
    if (!enabledSources.has(candidate.source_id)) continue;
    const prev = mergedById.get(candidate.item_id);
    mergedById.set(
      candidate.item_id,
      prev ? mergeEventCandidate(prev, candidate) : candidate,
    );
  }

  const projected: PublicEventItem[] = [];
  for (const candidate of mergedById.values()) {
    const item = projectEventCandidate(candidate, enabledSources);
    if (!isCurrentOrFutureYearEvent(item, currentYear)) continue;
    projected.push(item);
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

  const sortedItems = projected.sort((a, b) =>
    compareEventsDesc(a, b, referenceDateIso),
  );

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

export function buildEventsPreview(
  feed: PublicEventsFeed,
  referenceDateIso: string,
  limit = 5,
): EventsPreviewSlice {
  const nearest = [...feed.items]
    .sort((a, b) => compareEventsNearest(a, b, referenceDateIso))
    .slice(0, limit);
  return {
    total: feed.items.length,
    generated_at: feed.generated_at,
    last_successful_collection: feed.last_successful_collection,
    collection_status: feed.collection_status,
    items: nearest,
  };
}
