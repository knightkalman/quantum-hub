import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildEventCandidate,
  buildOpenAlexWorksUrl,
  classifyLocation,
  fetchCommunityDirectory,
  fetchEventsOpenAlex,
  mergeEventCandidate,
  parseEventsRss,
  validateEventSources,
} from "../events/collector.ts";
import { buildEventsPreview, buildPublicEventsFeed } from "../events/publisher.ts";
import {
  compareEventsDesc,
  isCurrentOrFutureYearEvent,
  isUpcomingEvent,
  parsePublicationDate,
} from "../shared/dates.ts";
import { CollectionError, type EventSource, type EventSourceRegistry } from "../shared/types.ts";
import { canonicalizeUrl } from "../shared/url.ts";

const EVENTS_FEED_SCHEMA = JSON.parse(
  readFileSync(resolve(process.cwd(), "events/schemas/public-feed.schema.json"), "utf8"),
);
const REAL_EVENTS_REGISTRY = JSON.parse(
  readFileSync(resolve(process.cwd(), "events/sources.json"), "utf8"),
) as EventSourceRegistry;

const NATURE_EVENTS_SOURCE: EventSource = {
  source_id: "nature_events",
  name: "Nature Conferences",
  publisher: "Springer Nature",
  source_type: "rss",
  format: "rss1",
  topic_coverage: ["quantum conferences"],
  update_cadence: "daily",
  permitted_collection_method: "public metadata feed",
  terms_notes: "Metadata only.",
  terms_url: "https://www.nature.com",
  trust_tier: "primary_publisher",
  last_checked_date: "2026-12-09",
  allowed_domains: ["nature.com"],
  feed_url: "https://www.nature.com/nphys.rss",
  filter_terms: ["conference", "symposium", "congress", "workshop", "forum"],
  enabled: true,
};

describe("Event location classification and predatory filtering", () => {
  it("classifies Vienna events under both vienna and europe", () => {
    const res = classifyLocation("QCrypt 2027 — International Conference (Vienna, Austria)");
    expect(res.location).toBe("vienna");
    expect(res.locationGroups).toEqual(["vienna", "europe"]);
    expect(res.tags).toContain("vienna");
    expect(res.tags).toContain("europe");
    expect(res.tags).toContain("conference");
  });

  it("supports expanded Vienna venue keywords", () => {
    const res = classifyLocation("Quantum Forum + Expo at weXelerate ViennaUP 2027");
    expect(res.location).toBe("vienna");
    expect(res.locationGroups).toEqual(["vienna", "europe"]);
    expect(res.tags).toContain("forum");
    expect(res.tags).toContain("expo");
  });

  it("disambiguates Vienna, Virginia as US", () => {
    const res = classifyLocation("Quantum Computing Workshop in Vienna, Virginia");
    expect(res.location).toBe("us");
    expect(res.locationGroups).toEqual(["us"]);
  });

  it("preserves multi-region matches in precedence order", () => {
    const res = classifyLocation("Joint Symposium in Vienna, Austria and Busan, Korea");
    expect(res.location).toBe("vienna");
    expect(res.locationGroups).toEqual(["vienna", "europe", "asia"]);
  });

  it("rejects predatory conference aggregator domains", () => {
    for (const badUrl of [
      "https://10times.com/quantum-symposium",
      "https://allconferencealert.net/eventdetails?id=101749742",
      "https://researchleagues.com/event/index.php?id=101368284",
      "https://waset.org/quantum-conference",
      "https://www.cantonfair.net/event/17909-quantum",
    ]) {
      expect(() =>
        canonicalizeUrl(
          badUrl,
          [
            "10times.com",
            "allconferencealert.net",
            "cantonfair.net",
            "waset.org",
            "researchleagues.com",
          ],
          { checkPredatory: true, label: "event" },
        ),
      ).toThrow(CollectionError);
    }
  });
});

describe("Event date filtering, ordering, OpenAlex fix, and schema compliance", () => {
  it("parses day/month dates and sorts upcoming events first", () => {
    expect(parsePublicationDate("2026 Oct 21")).toEqual({
      date: "2026-10-21",
      precision: "day",
      raw: "2026 Oct 21",
    });
    expect(parsePublicationDate("2026 Nov-Dec")).toEqual({
      date: null,
      precision: "month",
      raw: "2026 Nov-Dec",
    });

    const ref = "2026-11-01";
    const upcoming = {
      item_id: "a".repeat(64),
      title: "Upcoming Quantum Conference",
      publication_date: null,
      publication_date_raw: "2026 Dec",
    };
    const pastRecent = {
      item_id: "b".repeat(64),
      title: "October 2026 Symposium",
      publication_date: "2026-10-21",
      publication_date_raw: "2026 Oct 21",
    };
    const pastOlder = {
      item_id: "c".repeat(64),
      title: "February 2026 Workshop",
      publication_date: "2026-02-05",
      publication_date_raw: "2026 Feb 5",
    };
    const prevYear = {
      item_id: "d".repeat(64),
      title: "2025 Congress Report",
      publication_date: "2025-11-15",
      publication_date_raw: "2025 Nov 15",
    };

    expect(isCurrentOrFutureYearEvent(upcoming, 2026)).toBe(true);
    expect(isCurrentOrFutureYearEvent(pastRecent, 2026)).toBe(true);
    expect(isCurrentOrFutureYearEvent(prevYear, 2026)).toBe(false);
    expect(isUpcomingEvent(upcoming, ref)).toBe(true);
    expect(isUpcomingEvent(pastRecent, ref)).toBe(false);

    const ordered = [pastOlder, upcoming, pastRecent].sort((a, b) =>
      compareEventsDesc(a, b, ref),
    );
    expect(ordered.map((x) => x.title)).toEqual([
      "Upcoming Quantum Conference",
      "October 2026 Symposium",
      "February 2026 Workshop",
    ]);
  });

  it("fixes OpenAlex URL construction whether feed_url includes /works or not", async () => {
    const srcNoSuffix = REAL_EVENTS_REGISTRY.sources.find(
      (s) => s.source_id === "openalex_quantum_conferences",
    )!;
    const srcWithSuffix: EventSource = {
      ...srcNoSuffix,
      feed_url: "https://api.openalex.org/works",
    };

    const url1 = buildOpenAlexWorksUrl(srcNoSuffix, new Date("2026-12-27T00:00:00Z"));
    const url2 = buildOpenAlexWorksUrl(srcWithSuffix, new Date("2026-12-27T00:00:00Z"));
    expect(url1).toMatch(/^https:\/\/api\.openalex\.org\/works\?/);
    expect(url2).toMatch(/^https:\/\/api\.openalex\.org\/works\?/);
    expect(url1).not.toContain("/works/works");
    expect(url2).not.toContain("/works/works");

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              id: "https://openalex.org/W123456",
              title: "IEEE Quantum Computing Workshop 2027 in Vienna",
              doi: "https://doi.org/10.1109/qce.2027.001",
              publication_date: "2027-03-10",
              primary_location: { source: { display_name: "IEEE Proceedings" } },
              authorships: [{ author: { display_name: "Jane Physicist" } }],
            },
          ],
        }),
        { status: 200 },
      );

    const items = await fetchEventsOpenAlex(
      srcNoSuffix,
      "2026-12-27T05:47:00Z",
      "run-oa",
      mockFetch,
    );
    expect(items).toHaveLength(1);
    expect(items[0].location).toBe("vienna");
    expect(items[0].source_url).toBe("https://doi.org/10.1109/qce.2027.001");
  });

  it("merges duplicate event candidates across sources", async () => {
    const a = await buildEventCandidate({
      source: NATURE_EVENTS_SOURCE,
      upstreamId: "1",
      title: "Annual Quantum Congress Abstracts",
      articleUrl: "https://www.nature.com/articles/congress-1",
      publicationDate: "2027-05-10",
      author: null,
      collectedAt: "2026-12-27T05:47:00Z",
      runId: "r1",
      accessBasis: "public_feed_metadata",
    });
    const b = await buildEventCandidate({
      source: { ...NATURE_EVENTS_SOURCE, default_location: "vienna" },
      upstreamId: "1",
      title: "Annual Quantum Congress Abstracts",
      articleUrl: "https://www.nature.com/articles/congress-1",
      publicationDate: "2027-05-10",
      author: null,
      collectedAt: "2026-12-27T05:47:00Z",
      runId: "r1",
      accessBasis: "public_feed_metadata",
    });
    const merged = mergeEventCandidate(a, b);
    expect(merged.location).toBe("vienna");
    expect(merged.location_groups).toEqual(["vienna", "europe"]);
  });

  it("validates real events/sources.json, curated seeds, and public-feed schema", async () => {
    const enabled = validateEventSources(REAL_EVENTS_REGISTRY);
    expect(enabled.length).toBe(4);

    const curatedSource = enabled.find((s) => s.source_id === "quantum_curated_conferences")!;
    const curated = await fetchCommunityDirectory(
      curatedSource,
      "2026-12-27T05:47:00Z",
      "run-curated",
    );
    expect(curated.length).toBe(15);

    const rssXml = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:rss="http://purl.org/rss/1.0/"
 xmlns:dc="http://purl.org/dc/elements/1.1/">
  <rss:item rdf:about="https://www.nature.com/articles/vienna-symposium">
    <rss:title>Quantum Information Symposium in Vienna</rss:title>
    <rss:link>https://www.nature.com/articles/vienna-symposium</rss:link>
    <dc:date>2027-04-01</dc:date>
  </rss:item>
</rdf:RDF>`;
    const rssEvents = await parseEventsRss(
      NATURE_EVENTS_SOURCE,
      rssXml,
      "2026-12-27T05:47:00Z",
      "run-rss",
    );
    expect(rssEvents).toHaveLength(1);

    const feed = buildPublicEventsFeed({
      candidates: curated,
      sources: [curatedSource],
      sourceResults: [
        {
          source_id: curatedSource.source_id,
          status: "success",
          fetched: curated.length,
          new: curated.length,
        },
      ],
      startedAt: "2026-12-27T05:47:00Z",
      generatedAt: new Date("2026-12-27T05:47:05Z"),
    });

    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(EVENTS_FEED_SCHEMA);
    const valid = validate(feed);
    expect(validate.errors).toBeNull();
    expect(valid).toBe(true);

    // Preview returns soonest upcoming events first (Jan 2027 before Oct 2027).
    const preview = buildEventsPreview(feed, "2026-12-27", 5);
    expect(preview.total).toBe(feed.items.length);
    expect(preview.items).toHaveLength(5);
    expect(preview.items[0].publication_date).toBe("2027-01-13");
  });
});
