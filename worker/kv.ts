import type { KvFeedMetadata } from "./shared/types.ts";

export const KV_KEYS = {
  newsFeed: "feed:news",
  eventsFeed: "feed:events",
  newsPreview: "preview:news",
  eventsPreview: "preview:events",
  newsMeta: "meta:news:last_run",
  eventsMeta: "meta:events:last_run",
  newsSourceState: (sourceId: string) => `state:news:${sourceId}`,
  eventsSourceState: (sourceId: string) => `state:events:${sourceId}`,
} as const;

export const KV_READ_CACHE_TTL_SECONDS = 300;

export async function computeWeakEtag(payload: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(payload),
  );
  const bytes = new Uint8Array(digest).subarray(0, 12);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return `W/"${hex}"`;
}

export async function putJsonWithEtag(
  kv: KVNamespace,
  key: string,
  value: unknown,
  updatedAt: string,
): Promise<{ json: string; etag: string }> {
  const json = JSON.stringify(value);
  const etag = await computeWeakEtag(json);
  const metadata: KvFeedMetadata = { etag, updatedAt };
  await kv.put(key, json, { metadata });
  return { json, etag };
}

export async function getRawWithMeta(
  kv: KVNamespace,
  key: string,
): Promise<{ value: string | null; metadata: KvFeedMetadata | null }> {
  return kv.getWithMetadata<KvFeedMetadata>(key, {
    type: "text",
    cacheTtl: KV_READ_CACHE_TTL_SECONDS,
  });
}

export async function getJsonValue<T>(
  kv: KVNamespace,
  key: string,
): Promise<T | null> {
  return kv.get<T>(key, {
    type: "json",
    cacheTtl: KV_READ_CACHE_TTL_SECONDS,
  });
}
