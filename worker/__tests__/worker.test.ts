import { describe, expect, it, vi } from "vitest";
import { KV_KEYS, putJsonWithEtag } from "../kv.ts";
import { fetchBoundedText } from "../shared/http.ts";
import { CollectionError } from "../shared/types.ts";

// Mock cloudflare:workers before importing worker/index.ts in Node Vitest.
vi.mock("cloudflare:workers", () => ({
  WorkflowEntrypoint: class {},
}));

const { default: worker } = await import("../index.ts");
const { resolveRefreshTarget } = await import("../workflows/refresh.ts");

function createMemoryKv(): KVNamespace {
  const store = new Map<string, { value: string; metadata: unknown }>();
  return {
    async get(key: string, options?: unknown) {
      const entry = store.get(key);
      if (!entry) return null;
      const type =
        typeof options === "string"
          ? options
          : (options as { type?: string } | undefined)?.type;
      return type === "json" ? JSON.parse(entry.value) : entry.value;
    },
    async getWithMetadata(key: string) {
      const entry = store.get(key);
      if (!entry) return { value: null, metadata: null, cacheStatus: null };
      return { value: entry.value, metadata: entry.metadata ?? null, cacheStatus: null };
    },
    async put(key: string, value: string, options?: { metadata?: unknown }) {
      store.set(key, { value, metadata: options?.metadata ?? null });
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list() {
      return { keys: [], list_complete: true, cacheStatus: null };
    },
  } as unknown as KVNamespace;
}

function createMockAssets(files: Record<string, string>): Fetcher {
  return {
    async fetch(input: RequestInfo | URL) {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const body = files[url.pathname];
      if (body === undefined) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  } as unknown as Fetcher;
}

function createMockCtx(createImpl?: (opts: unknown) => Promise<{ id: string }>): ExecutionContext {
  return {
    waitUntil() {},
    passThroughOnException() {},
    exports: {
      RefreshFeedsWorkflow: {
        create: createImpl ?? (async () => ({ id: "wf-test-123" })),
      },
    },
  } as unknown as ExecutionContext;
}

describe("Bounded HTTP fetcher security guards", () => {
  it("rejects non-HTTPS URLs and cross-host redirects", async () => {
    await expect(
      fetchBoundedText("http://example.com/feed.xml", { userAgent: "test" }),
    ).rejects.toThrow(CollectionError);

    const crossHostFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://attacker.example/feed.xml" },
      });
    await expect(
      fetchBoundedText("https://nature.com/nphys.rss", {
        userAgent: "test",
        fetchFn: crossHostFetch,
      }),
    ).rejects.toThrow(/different host/);
  });

  it("enforces max byte cap while streaming response body", async () => {
    const hugeChunk = new Uint8Array(2048).fill(65);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(hugeChunk);
        controller.enqueue(hugeChunk);
        controller.close();
      },
    });
    const mockFetch: typeof fetch = async () => new Response(stream, { status: 200 });
    await expect(
      fetchBoundedText("https://nature.com/huge.xml", {
        userAgent: "test",
        maxBytes: 1024,
        fetchFn: mockFetch,
      }),
    ).rejects.toThrow(/size limit/);
  });
});

describe("Worker HTTP routes & Workflow target resolution", () => {
  it("resolves cron expressions and explicit targets cleanly", () => {
    expect(resolveRefreshTarget(undefined, "17 5 * * *")).toBe("news");
    expect(resolveRefreshTarget(undefined, "47 5 * * *")).toBe("events");
    expect(resolveRefreshTarget({ target: "events" }, "17 5 * * *")).toBe("events");
    expect(resolveRefreshTarget(undefined, undefined)).toBe("all");
  });

  it("serves feeds from KV with ETag/304 and falls back to static seed when KV is empty", async () => {
    const kv = createMemoryKv();
    const seedNews = JSON.stringify({
      schema_version: 1,
      publication_status: "metadata_roundup",
      generated_at: "2026-12-27T05:17:00Z",
      last_successful_collection: "2026-12-27T05:17:00Z",
      collection_status: "success",
      items: [{ item_id: "1", title: "Seed Headline", publisher: "Nature", source_url: "https://nature.com/1", category: "quantum_physics" }],
    });
    const seedEvents = JSON.stringify({
      schema_version: 1,
      publication_status: "metadata_roundup",
      generated_at: "2026-12-27T05:47:00Z",
      last_successful_collection: "2026-12-27T05:47:00Z",
      collection_status: "success",
      items: [{ item_id: "e1", title: "QCrypt Vienna", publisher: "VCQ", source_url: "https://qcrypt.net/", location: "vienna", publication_date: "2027-08-23" }],
    });
    const env = {
      ASSETS: createMockAssets({
        "/news/news.json": seedNews,
        "/events/events.json": seedEvents,
      }),
      QUANTUM_DATA: kv,
    } as unknown as Env;
    const ctx = createMockCtx();

    // 1. Empty KV falls back to static seed
    const seedRes = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/news/news.json"),
      env,
      ctx,
    );
    expect(seedRes.status).toBe(200);
    expect(seedRes.headers.get("X-Feed-Source")).toBe("static-seed");
    expect(await seedRes.text()).toBe(seedNews);

    // 2. Empty KV /api/preview still builds preview from static seeds
    const seedPreviewRes = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/api/preview"),
      env,
      ctx,
    );
    expect(seedPreviewRes.status).toBe(200);
    expect(seedPreviewRes.headers.get("X-Feed-Source")).toBe("static-seed");
    const seedPreview = (await seedPreviewRes.json()) as {
      news: { total: number; items: unknown[] };
      events: { total: number; items: unknown[] };
    };
    expect(seedPreview.news.total).toBe(1);
    expect(seedPreview.events.total).toBe(1);

    // 3. Populated KV serves directly with ETag + 304 support
    const liveFeed = { schema_version: 1, items: [{ title: "Live KV Story" }] };
    const { etag } = await putJsonWithEtag(kv, KV_KEYS.newsFeed, liveFeed, "2026-12-27T06:00:00Z");

    const kvRes = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/news/news.json"),
      env,
      ctx,
    );
    expect(kvRes.status).toBe(200);
    expect(kvRes.headers.get("X-Feed-Source")).toBe("kv");
    expect(kvRes.headers.get("ETag")).toBe(etag);

    const notModified = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/news/news.json", {
        headers: { "If-None-Match": etag },
      }),
      env,
      ctx,
    );
    expect(notModified.status).toBe(304);
  });

  it("protects POST /api/refresh with constant-time Bearer token and triggers workflow", async () => {
    const kv = createMemoryKv();
    const baseEnv = {
      ASSETS: createMockAssets({}),
      QUANTUM_DATA: kv,
    } as unknown as Env;
    const createSpy = vi.fn(async () => ({ id: "wf-abc" }));
    const ctx = createMockCtx(createSpy);

    // Fail-closed when REFRESH_TOKEN is unset
    const disabled = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/api/refresh", { method: "POST" }),
      baseEnv,
      ctx,
    );
    expect(disabled.status).toBe(503);

    const authEnv = { ...baseEnv, REFRESH_TOKEN: "super-secret-token" } as unknown as Env;

    // Missing/wrong token rejected with 401
    const unauth = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/api/refresh", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
      }),
      authEnv,
      ctx,
    );
    expect(unauth.status).toBe(401);

    // Valid token triggers Workflow and returns 202
    const ok = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/api/refresh?target=news", {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-token" },
      }),
      authEnv,
      ctx,
    );
    expect(ok.status).toBe(202);
    expect(await ok.json()).toEqual({
      status: "accepted",
      target: "news",
      instanceId: "wf-abc",
    });
    expect(createSpy).toHaveBeenCalledWith({ params: { target: "news" } });
  });

  it("returns health metadata without caching", async () => {
    const kv = createMemoryKv();
    const env = { ASSETS: createMockAssets({}), QUANTUM_DATA: kv } as unknown as Env;
    const res = await worker.fetch!(
      new Request("https://quantum-hub.vepner.com/api/health"),
      env,
      createMockCtx(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok", news: null, events: null });
  });

  it("dispatches RefreshFeedsWorkflow from Free-plan Cron Triggers", async () => {
    const kv = createMemoryKv();
    const env = { ASSETS: createMockAssets({}), QUANTUM_DATA: kv } as unknown as Env;
    const createSpy = vi.fn(async () => ({ id: "wf-cron-1" }));
    const ctx = createMockCtx(createSpy);

    await worker.scheduled!(
      { cron: "17 5 * * *", scheduledTime: Date.now(), noRetry() {} } as ScheduledController,
      env,
      ctx,
    );
    expect(createSpy).toHaveBeenCalledWith({ params: { target: "news" } });

    await worker.scheduled!(
      { cron: "47 5 * * *", scheduledTime: Date.now(), noRetry() {} } as ScheduledController,
      env,
      ctx,
    );
    expect(createSpy).toHaveBeenCalledWith({ params: { target: "events" } });
  });
});
