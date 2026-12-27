import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import {
  collectSingleEventSource,
  validateEventSources,
} from "../events/collector.ts";
import {
  buildEventsPreview,
  buildPublicEventsFeed,
} from "../events/publisher.ts";
import { KV_KEYS, putJsonWithEtag } from "../kv.ts";
import {
  collectSingleNewsSource,
  validateNewsSources,
} from "../news/collector.ts";
import { buildNewsPreview, buildPublicNewsFeed } from "../news/publisher.ts";
import { isoDateFromUtc, isoDatetime } from "../shared/dates.ts";
import type {
  EventCandidate,
  NewsCandidate,
  RunMetadata,
  SourceRunResult,
} from "../shared/types.ts";
import {
  EVENTS_SOURCE_REGISTRY,
  NEWS_SOURCE_REGISTRY,
  loadBundledEventSubmissions,
} from "../sources.ts";

export type RefreshTarget = "news" | "events" | "all";

export interface RefreshParams {
  target?: RefreshTarget;
}

const SOURCE_STEP_CONFIG = {
  retries: {
    limit: 2,
    delay: "10 seconds" as const,
    backoff: "exponential" as const,
  },
  timeout: "1 minute" as const,
};

const PUBLISH_STEP_CONFIG = {
  retries: {
    limit: 2,
    delay: "5 seconds" as const,
    backoff: "exponential" as const,
  },
  timeout: "1 minute" as const,
};

export function resolveRefreshTarget(
  params?: RefreshParams,
  cron?: string,
): RefreshTarget {
  if (params?.target === "news" || params?.target === "events" || params?.target === "all") {
    return params.target;
  }
  if (cron === "17 5 * * *") return "news";
  if (cron === "47 5 * * *") return "events";
  return "all";
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`.slice(0, 240);
  }
  return String(error).slice(0, 240);
}

/**
 * Durable multi-step content refresh workflow.
 * Runs 1 step per upstream source so each source gets an isolated 10 ms CPU slice
 * on Workers Free, automatic exponential retries, and partial-failure resilience.
 */
export class RefreshFeedsWorkflow extends WorkflowEntrypoint<Env, RefreshParams> {
  async run(
    event: Readonly<WorkflowEvent<RefreshParams>>,
    step: WorkflowStep,
  ): Promise<{ target: RefreshTarget; news?: RunMetadata; events?: RunMetadata }> {
    const target = resolveRefreshTarget(event.payload, event.schedule?.cron);
    const runTime = new Date(event.timestamp);
    const startedAt = isoDatetime(runTime);
    const runId = event.instanceId;

    console.log(
      JSON.stringify({
        message: "refresh_workflow_started",
        runId,
        target,
        cron: event.schedule?.cron ?? null,
        startedAt,
      }),
    );

    const summary: { target: RefreshTarget; news?: RunMetadata; events?: RunMetadata } = {
      target,
    };

    if (target === "news" || target === "all") {
      summary.news = await this.refreshNews(step, runId, runTime, startedAt);
    }

    if (target === "events" || target === "all") {
      summary.events = await this.refreshEvents(step, runId, runTime, startedAt);
    }

    console.log(
      JSON.stringify({
        message: "refresh_workflow_completed",
        runId,
        target,
        newsStatus: summary.news?.status ?? null,
        eventsStatus: summary.events?.status ?? null,
      }),
    );

    return summary;
  }

  private async refreshNews(
    step: WorkflowStep,
    runId: string,
    runTime: Date,
    startedAt: string,
  ): Promise<RunMetadata> {
    const sources = validateNewsSources(NEWS_SOURCE_REGISTRY);
    const sourceResults: SourceRunResult[] = [];

    for (const source of sources) {
      try {
        const result = await step.do(
          `news:source:${source.source_id}`,
          SOURCE_STEP_CONFIG,
          async () => {
            const stateKey = KV_KEYS.newsSourceState(source.source_id);
            const existing =
              (await this.env.QUANTUM_DATA.get<NewsCandidate[]>(stateKey, "json")) ?? [];
            const collected = await collectSingleNewsSource({
              source,
              existingItems: existing,
              runId,
              now: runTime,
            });
            await this.env.QUANTUM_DATA.put(stateKey, JSON.stringify(collected.items));
            return collected.result;
          },
        );
        sourceResults.push(result);
      } catch (error) {
        const message = safeErrorMessage(error);
        console.error(
          JSON.stringify({
            message: "news_source_failed",
            runId,
            sourceId: source.source_id,
            error: message,
          }),
        );
        sourceResults.push({
          source_id: source.source_id,
          status: "failed",
          error: message,
        });
      }
    }

    return step.do("news:publish", PUBLISH_STEP_CONFIG, async () => {
      const succeeded = sourceResults.filter((r) => r.status === "success").length;
      const newCount = sourceResults.reduce((acc, r) => acc + (r.new ?? 0), 0);
      const finishedAt = isoDatetime(new Date());

      if (succeeded < 1) {
        const meta: RunMetadata = {
          run_id: runId,
          started_at: startedAt,
          finished_at: finishedAt,
          status: "failed",
          sources_succeeded: 0,
          sources_total: sources.length,
          new_candidates: 0,
          published_items: 0,
          source_results: sourceResults,
        };
        await this.env.QUANTUM_DATA.put(KV_KEYS.newsMeta, JSON.stringify(meta));
        return meta;
      }

      const buckets = await Promise.all(
        sources.map((s) =>
          this.env.QUANTUM_DATA.get<NewsCandidate[]>(
            KV_KEYS.newsSourceState(s.source_id),
            "json",
          ),
        ),
      );
      const allCandidates = buckets.flatMap((bucket) => bucket ?? []);
      const feed = buildPublicNewsFeed({
        candidates: allCandidates,
        sources,
        sourceResults,
        startedAt,
      });
      const preview = buildNewsPreview(feed, 5);
      const meta: RunMetadata = {
        run_id: runId,
        started_at: startedAt,
        finished_at: finishedAt,
        status: feed.collection_status,
        sources_succeeded: succeeded,
        sources_total: sources.length,
        new_candidates: newCount,
        published_items: feed.items.length,
        source_results: sourceResults,
      };

      await Promise.all([
        putJsonWithEtag(this.env.QUANTUM_DATA, KV_KEYS.newsFeed, feed, feed.generated_at),
        putJsonWithEtag(
          this.env.QUANTUM_DATA,
          KV_KEYS.newsPreview,
          preview,
          feed.generated_at,
        ),
        this.env.QUANTUM_DATA.put(KV_KEYS.newsMeta, JSON.stringify(meta)),
      ]);

      return meta;
    });
  }

  private async refreshEvents(
    step: WorkflowStep,
    runId: string,
    runTime: Date,
    startedAt: string,
  ): Promise<RunMetadata> {
    const sources = validateEventSources(EVENTS_SOURCE_REGISTRY);
    const submissions = loadBundledEventSubmissions();
    const sourceResults: SourceRunResult[] = [];

    for (const source of sources) {
      try {
        const result = await step.do(
          `events:source:${source.source_id}`,
          SOURCE_STEP_CONFIG,
          async () => {
            const stateKey = KV_KEYS.eventsSourceState(source.source_id);
            const existing =
              (await this.env.QUANTUM_DATA.get<EventCandidate[]>(stateKey, "json")) ?? [];
            const collected = await collectSingleEventSource({
              source,
              existingItems: existing,
              runId,
              now: runTime,
              submissions:
                source.source_type === "community_directory" ? submissions : [],
            });
            await this.env.QUANTUM_DATA.put(stateKey, JSON.stringify(collected.items));
            return collected.result;
          },
        );
        sourceResults.push(result);
      } catch (error) {
        const message = safeErrorMessage(error);
        console.error(
          JSON.stringify({
            message: "events_source_failed",
            runId,
            sourceId: source.source_id,
            error: message,
          }),
        );
        sourceResults.push({
          source_id: source.source_id,
          status: "failed",
          error: message,
        });
      }
    }

    return step.do("events:publish", PUBLISH_STEP_CONFIG, async () => {
      const succeeded = sourceResults.filter((r) => r.status === "success").length;
      const newCount = sourceResults.reduce((acc, r) => acc + (r.new ?? 0), 0);
      const finishedAt = isoDatetime(new Date());

      if (succeeded < 1) {
        const meta: RunMetadata = {
          run_id: runId,
          started_at: startedAt,
          finished_at: finishedAt,
          status: "failed",
          sources_succeeded: 0,
          sources_total: sources.length,
          new_candidates: 0,
          published_items: 0,
          source_results: sourceResults,
        };
        await this.env.QUANTUM_DATA.put(KV_KEYS.eventsMeta, JSON.stringify(meta));
        return meta;
      }

      const buckets = await Promise.all(
        sources.map((s) =>
          this.env.QUANTUM_DATA.get<EventCandidate[]>(
            KV_KEYS.eventsSourceState(s.source_id),
            "json",
          ),
        ),
      );
      const allCandidates = buckets.flatMap((bucket) => bucket ?? []);
      const feed = buildPublicEventsFeed({
        candidates: allCandidates,
        sources,
        sourceResults,
        startedAt,
      });
      const preview = buildEventsPreview(feed, isoDateFromUtc(runTime), 5);
      const meta: RunMetadata = {
        run_id: runId,
        started_at: startedAt,
        finished_at: finishedAt,
        status: feed.collection_status,
        sources_succeeded: succeeded,
        sources_total: sources.length,
        new_candidates: newCount,
        published_items: feed.items.length,
        source_results: sourceResults,
      };

      await Promise.all([
        putJsonWithEtag(
          this.env.QUANTUM_DATA,
          KV_KEYS.eventsFeed,
          feed,
          feed.generated_at,
        ),
        putJsonWithEtag(
          this.env.QUANTUM_DATA,
          KV_KEYS.eventsPreview,
          preview,
          feed.generated_at,
        ),
        this.env.QUANTUM_DATA.put(KV_KEYS.eventsMeta, JSON.stringify(meta)),
      ]);

      return meta;
    });
  }
}
