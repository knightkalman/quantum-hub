import { timingSafeEqual } from "node:crypto";
import { buildEventsPreview } from "./events/publisher.ts";
import {
  KV_KEYS,
  computeWeakEtag,
  getJsonValue,
  getRawWithMeta,
} from "./kv.ts";
import { buildNewsPreview } from "./news/publisher.ts";
import { isoDateFromUtc } from "./shared/dates.ts";
import type {
  EventsPreviewSlice,
  NewsPreviewSlice,
  PreviewResponse,
  PublicEventsFeed,
  PublicNewsFeed,
  RunMetadata,
} from "./shared/types.ts";
import {
  RefreshFeedsWorkflow,
  resolveRefreshTarget,
  type RefreshTarget,
} from "./workflows/refresh.ts";

export { RefreshFeedsWorkflow };

const FEED_CACHE_CONTROL = "public, max-age=300, s-maxage=900, stale-while-revalidate=3600";

function jsonHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return headers;
}

function etagMatches(request: Request, etag: string | undefined): boolean {
  if (!etag) return false;
  const ifNoneMatch = request.headers.get("if-none-match");
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((part) => part.trim())
    .some((candidate) => candidate === "*" || candidate === etag);
}

async function constantTimeSecretMatch(
  provided: string,
  expected: string,
): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(provided)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
}

async function serveKvFeed(
  request: Request,
  env: Env,
  kvKey: string,
  fallbackAssetPath: string,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: jsonHeaders({ Allow: "GET, HEAD" }),
    });
  }

  const { value, metadata } = await getRawWithMeta(env.QUANTUM_DATA, kvKey);
  if (value !== null) {
    const etag = metadata?.etag;
    const headers = jsonHeaders({
      "Cache-Control": FEED_CACHE_CONTROL,
      "X-Feed-Source": "kv",
      ...(etag ? { ETag: etag } : {}),
    });
    if (etagMatches(request, etag)) {
      return new Response(null, { status: 304, headers });
    }
    return new Response(request.method === "HEAD" ? null : value, {
      status: 200,
      headers,
    });
  }

  // Fallback to static seed asset before the first scheduled refresh populates KV.
  const assetUrl = new URL(fallbackAssetPath, request.url);
  const assetRes = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method }));
  const headers = new Headers(assetRes.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", FEED_CACHE_CONTROL);
  headers.set("X-Feed-Source", "static-seed");
  return new Response(request.method === "HEAD" ? null : assetRes.body, {
    status: assetRes.status,
    headers,
  });
}

async function buildFallbackPreview(
  request: Request,
  env: Env,
  needNews: boolean,
  needEvents: boolean,
): Promise<{ news: NewsPreviewSlice | null; events: EventsPreviewSlice | null }> {
  const [newsRes, eventsRes] = await Promise.all([
    needNews
      ? env.ASSETS.fetch(new Request(new URL("/news/news.json", request.url)))
      : Promise.resolve(null),
    needEvents
      ? env.ASSETS.fetch(new Request(new URL("/events/events.json", request.url)))
      : Promise.resolve(null),
  ]);

  let news: NewsPreviewSlice | null = null;
  if (newsRes && newsRes.ok) {
    const feed = (await newsRes.json()) as PublicNewsFeed;
    if (Array.isArray(feed.items)) {
      news = buildNewsPreview(feed, 5);
    }
  }

  let events: EventsPreviewSlice | null = null;
  if (eventsRes && eventsRes.ok) {
    const feed = (await eventsRes.json()) as PublicEventsFeed;
    if (Array.isArray(feed.items)) {
      events = buildEventsPreview(feed, isoDateFromUtc(new Date()), 5);
    }
  }

  return { news, events };
}

async function servePreview(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: jsonHeaders({ Allow: "GET, HEAD" }),
    });
  }

  const [newsEntry, eventsEntry] = await Promise.all([
    getRawWithMeta(env.QUANTUM_DATA, KV_KEYS.newsPreview),
    getRawWithMeta(env.QUANTUM_DATA, KV_KEYS.eventsPreview),
  ]);

  let newsSlice: NewsPreviewSlice | null = newsEntry.value
    ? (JSON.parse(newsEntry.value) as NewsPreviewSlice)
    : null;
  let eventsSlice: EventsPreviewSlice | null = eventsEntry.value
    ? (JSON.parse(eventsEntry.value) as EventsPreviewSlice)
    : null;
  let sourceHeader = "kv";

  if (!newsSlice || !eventsSlice) {
    sourceHeader = !newsSlice && !eventsSlice ? "static-seed" : "mixed";
    const fallback = await buildFallbackPreview(request, env, !newsSlice, !eventsSlice);
    newsSlice = newsSlice ?? fallback.news;
    eventsSlice = eventsSlice ?? fallback.events;
  }

  const bodyObj: PreviewResponse = {
    schema_version: 1,
    news: newsSlice,
    events: eventsSlice,
  };
  const body = JSON.stringify(bodyObj);
  const etag =
    newsEntry.metadata?.etag && eventsEntry.metadata?.etag
      ? `W/"${newsEntry.metadata.etag.slice(3, 15)}-${eventsEntry.metadata.etag.slice(3, 15)}"`
      : await computeWeakEtag(body);

  const headers = jsonHeaders({
    "Cache-Control": FEED_CACHE_CONTROL,
    "X-Feed-Source": sourceHeader,
    ETag: etag,
  });

  if (etagMatches(request, etag)) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(request.method === "HEAD" ? null : body, {
    status: 200,
    headers,
  });
}

async function serveHealth(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: jsonHeaders({ Allow: "GET, HEAD" }),
    });
  }
  const [newsMeta, eventsMeta] = await Promise.all([
    getJsonValue<RunMetadata>(env.QUANTUM_DATA, KV_KEYS.newsMeta),
    getJsonValue<RunMetadata>(env.QUANTUM_DATA, KV_KEYS.eventsMeta),
  ]);

  const payload = JSON.stringify({
    status: "ok",
    news: newsMeta
      ? {
          status: newsMeta.status,
          last_run: newsMeta.started_at,
          sources_succeeded: newsMeta.sources_succeeded,
          sources_total: newsMeta.sources_total,
          published_items: newsMeta.published_items,
        }
      : null,
    events: eventsMeta
      ? {
          status: eventsMeta.status,
          last_run: eventsMeta.started_at,
          sources_succeeded: eventsMeta.sources_succeeded,
          sources_total: eventsMeta.sources_total,
          published_items: eventsMeta.published_items,
        }
      : null,
  });

  return new Response(request.method === "HEAD" ? null : payload, {
    status: 200,
    headers: jsonHeaders({ "Cache-Control": "no-store" }),
  });
}

type RuntimeEnv = Env & { REFRESH_TOKEN?: string };

async function handleManualRefresh(
  request: Request,
  env: RuntimeEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: jsonHeaders({ Allow: "POST" }),
    });
  }

  const expectedToken = env.REFRESH_TOKEN;
  if (!expectedToken) {
    return new Response(
      JSON.stringify({ error: "Manual refresh is disabled (REFRESH_TOKEN not configured)" }),
      { status: 503, headers: jsonHeaders({ "Cache-Control": "no-store" }) },
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const providedToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";
  if (!providedToken || !(await constantTimeSecretMatch(providedToken, expectedToken))) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: jsonHeaders({ "Cache-Control": "no-store" }),
    });
  }

  const url = new URL(request.url);
  const rawTarget = url.searchParams.get("target") ?? "all";
  if (rawTarget !== "news" && rawTarget !== "events" && rawTarget !== "all") {
    return new Response(
      JSON.stringify({ error: "Invalid target; expected news, events, or all" }),
      { status: 400, headers: jsonHeaders({ "Cache-Control": "no-store" }) },
    );
  }
  const target: RefreshTarget = rawTarget;

  const workflow = ctx.exports.RefreshFeedsWorkflow;
  const instance = await workflow.create({ params: { target } });

  console.log(
    JSON.stringify({
      message: "manual_refresh_triggered",
      target,
      instanceId: instance.id,
    }),
  );

  return new Response(
    JSON.stringify({
      status: "accepted",
      target,
      instanceId: instance.id,
    }),
    {
      status: 202,
      headers: jsonHeaders({ "Cache-Control": "no-store" }),
    },
  );
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/news/news.json") {
      return serveKvFeed(request, env, KV_KEYS.newsFeed, "/news/news.json");
    }
    if (pathname === "/events/events.json") {
      return serveKvFeed(request, env, KV_KEYS.eventsFeed, "/events/events.json");
    }
    if (pathname === "/api/preview") {
      return servePreview(request, env);
    }
    if (pathname === "/api/health") {
      return serveHealth(request, env);
    }
    if (pathname === "/api/refresh") {
      return handleManualRefresh(request, env as RuntimeEnv, ctx);
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(
    controller: ScheduledController,
    _env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    const target = resolveRefreshTarget(undefined, controller.cron);
    const instance = await ctx.exports.RefreshFeedsWorkflow.create({
      params: { target },
    });
    console.log(
      JSON.stringify({
        message: "scheduled_refresh_triggered",
        cron: controller.cron,
        scheduledTime: controller.scheduledTime,
        target,
        instanceId: instance.id,
      }),
    );
  },
} satisfies ExportedHandler<Env>;
