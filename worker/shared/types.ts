export class CollectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CollectionError";
  }
}

export const MAX_RESPONSE_BYTES = 5_000_000;
export const FETCH_TIMEOUT_MS = 20_000;
export const NEWS_RETENTION_DAYS = 30;
export const EVENTS_RETENTION_DAYS = 90;
export const MAX_NEWS_ITEMS_PER_SOURCE = 250;
export const MAX_NEWS_ITEMS_PER_FETCH = 150;

export const NEWS_USER_AGENT =
  "QuantumHubNews/1.0 (https://quantum-hub.vepner.com; mailto:quantum-hub@vepner.com)";
export const EVENTS_USER_AGENT =
  "QuantumHubEvents/1.0 (https://quantum-hub.vepner.com; mailto:quantum-hub@vepner.com)";

export type DatePrecision = "day" | "month" | "year" | "unknown";

export type NewsCategory =
  | "quantum_computing"
  | "quantum_physics"
  | "quantum_mechanics"
  | "quantum_ai";

export type EventLocation = "vienna" | "europe" | "us" | "asia" | "other";
export type EventLocationGroup = "vienna" | "europe" | "us" | "asia";

export interface NewsSource {
  source_id: string;
  name: string;
  publisher: string;
  feed_url: string;
  source_type: "rss" | "pubmed_eutils";
  format: "rss1" | "rss2" | "atom" | "json";
  allowed_domains: string[];
  filter_terms?: string[];
  query?: string;
  date_window_days?: number;
  max_results?: number;
  topic_coverage: string[];
  update_cadence: string;
  permitted_collection_method: string;
  terms_notes: string;
  terms_url?: string;
  trust_tier: string;
  enabled: boolean;
  last_checked_date: string;
}

export interface NewsSourceRegistry {
  registry_version: number;
  sources: NewsSource[];
}

export interface NewsCandidate {
  schema_version: 1;
  item_id: string;
  source_id: string;
  source_record_id: string;
  title: string;
  publisher: string;
  author: string | null;
  source_url: string;
  publication_date: string | null;
  publication_date_precision: DatePrecision;
  publication_date_raw: string | null;
  collected_at: string;
  content_access_basis: "public_feed_metadata" | "public_bibliographic_metadata";
  category: NewsCategory;
  category_method: "rules_candidate";
  tags: string[];
  summary: null;
  evidence_notes: null;
  review_state: "candidate";
  run_id: string;
  last_updated: string;
}

export interface PublicNewsItem {
  item_id: string;
  title: string;
  publisher: string;
  author: string | null;
  source_url: string;
  publication_date: string | null;
  publication_date_precision: DatePrecision;
  publication_date_raw: string | null;
  category: NewsCategory;
  tags: string[];
  summary: null;
  evidence_notes: null;
  review_state: "candidate";
}

export interface SourceRunResult {
  source_id: string;
  status: "success" | "failed";
  fetched?: number;
  new?: number;
  error?: string;
}

export interface PublicSourceResult {
  source_id: string;
  status: "success" | "failed";
  fetched?: number;
  new?: number;
}

export interface PublicNewsFeed {
  schema_version: 1;
  publication_status: "metadata_roundup";
  generated_at: string;
  last_successful_collection: string;
  collection_status: "success" | "partial";
  sources_succeeded: number;
  sources_total: number;
  source_results: PublicSourceResult[];
  items: PublicNewsItem[];
}

export interface SeedEvent {
  id?: string;
  title: string;
  url: string;
  date?: string;
  date_raw?: string;
  author?: string | null;
  publisher?: string;
  summary?: string | null;
}

export interface EventSource {
  source_id: string;
  name: string;
  publisher: string;
  feed_url: string;
  source_type:
    | "rss"
    | "pubmed_eutils"
    | "openalex"
    | "crossref"
    | "search_engine"
    | "eventbrite"
    | "community_directory";
  format: "rss1" | "rss2" | "atom" | "json";
  allowed_domains: string[];
  filter_terms?: string[];
  default_location?: EventLocation;
  seed_events?: SeedEvent[];
  query?: string;
  date_window_days?: number;
  max_results?: number;
  topic_coverage: string[];
  update_cadence: string;
  permitted_collection_method: string;
  terms_notes: string;
  terms_url?: string;
  trust_tier: string;
  enabled: boolean;
  last_checked_date: string;
}

export interface EventSourceRegistry {
  registry_version: number;
  sources: EventSource[];
}

export type EventAccessBasis =
  | "public_feed_metadata"
  | "public_bibliographic_metadata"
  | "openalex_api"
  | "crossref_api"
  | "search_engine_api"
  | "event_platform_api"
  | "curated_primary_listing"
  | "community_submission";

export interface EventCandidate {
  schema_version: 1;
  item_id: string;
  source_id: string;
  source_record_id: string;
  title: string;
  publisher: string;
  author: string | null;
  source_url: string;
  publication_date: string | null;
  publication_date_precision: DatePrecision;
  publication_date_raw: string | null;
  collected_at: string;
  content_access_basis: EventAccessBasis;
  location: EventLocation;
  location_groups: EventLocationGroup[];
  location_method: "rules_candidate";
  tags: string[];
  summary: string | null;
  evidence_notes: null;
  review_state: "candidate";
  run_id: string;
  last_updated: string;
}

export interface PublicEventItem {
  item_id: string;
  title: string;
  publisher: string;
  author: string | null;
  source_url: string;
  publication_date: string | null;
  publication_date_precision: DatePrecision;
  publication_date_raw: string | null;
  location: EventLocation;
  location_groups: EventLocationGroup[];
  tags: string[];
  summary: string | null;
  evidence_notes: null;
  review_state: "candidate";
}

export interface PublicEventsFeed {
  schema_version: 1;
  publication_status: "metadata_roundup";
  generated_at: string;
  last_successful_collection: string;
  collection_status: "success" | "partial";
  sources_succeeded: number;
  sources_total: number;
  source_results: PublicSourceResult[];
  items: PublicEventItem[];
}

export interface NewsPreviewSlice {
  total: number;
  generated_at: string;
  last_successful_collection: string;
  collection_status: "success" | "partial";
  items: PublicNewsItem[];
}

export interface EventsPreviewSlice {
  total: number;
  generated_at: string;
  last_successful_collection: string;
  collection_status: "success" | "partial";
  items: PublicEventItem[];
}

export interface PreviewResponse {
  schema_version: 1;
  news: NewsPreviewSlice | null;
  events: EventsPreviewSlice | null;
}

export interface RunMetadata {
  run_id: string;
  started_at: string;
  finished_at: string;
  status: "success" | "partial" | "failed";
  sources_succeeded: number;
  sources_total: number;
  new_candidates: number;
  published_items: number;
  source_results: SourceRunResult[];
}

export interface KvFeedMetadata {
  etag: string;
  updatedAt: string;
}
