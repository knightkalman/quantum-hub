import newsRegistryJson from "../news/sources.json";
import eventsRegistryJson from "../events/sources.json";
import type {
  EventSourceRegistry,
  NewsSourceRegistry,
  SeedEvent,
} from "./shared/types.ts";

export const NEWS_SOURCE_REGISTRY = newsRegistryJson as unknown as NewsSourceRegistry;
export const EVENTS_SOURCE_REGISTRY = eventsRegistryJson as unknown as EventSourceRegistry;

// Bundle community submissions from events/submissions/*.json at build time.
// Supports PR-based conference submissions with zero runtime filesystem access.
type GlobModule = { default?: unknown } | unknown;
const rawSubmissionModules: Record<string, GlobModule> =
  typeof import.meta.glob === "function"
    ? import.meta.glob("../events/submissions/*.json", { eager: true })
    : {};

export function loadBundledEventSubmissions(): SeedEvent[] {
  const submissions: SeedEvent[] = [];
  for (const [path, mod] of Object.entries(rawSubmissionModules).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const filename = path.split("/").pop() ?? "";
    if (filename === "template.json" || filename === "schema.json") {
      continue;
    }
    const payload =
      mod && typeof mod === "object" && "default" in mod
        ? (mod as { default: unknown }).default
        : mod;
    const list = Array.isArray(payload) ? payload : [payload];
    for (const entry of list) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof (entry as SeedEvent).title === "string" &&
        typeof (entry as SeedEvent).url === "string"
      ) {
        submissions.push(entry as SeedEvent);
      }
    }
  }
  return submissions;
}
