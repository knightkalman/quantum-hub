import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildNewsCandidate,
  classifyNews,
  fetchNewsPubmed,
  mergeAndPruneNewsSourceItems,
  parseNewsRss,
  validateNewsSources,
} from "../news/collector.ts";
import { buildNewsPreview, buildPublicNewsFeed } from "../news/publisher.ts";
import { parsePublicationDate } from "../shared/dates.ts";
import { sanitizeText } from "../shared/text.ts";
import { CollectionError, type NewsSource, type NewsSourceRegistry } from "../shared/types.ts";
import { canonicalizeUrl } from "../shared/url.ts";

const NATURE_SOURCE: NewsSource = {
  source_id: "nature_physics",
  name: "Nature Physics",
  publisher: "Springer Nature",
  source_type: "rss",
  format: "rss1",
  topic_coverage: ["quantum physics"],
  update_cadence: "daily",
  permitted_collection_method: "public metadata feed",
  terms_notes: "Metadata only.",
  terms_url: "https://www.nature.com",
  trust_tier: "primary_publisher",
  last_checked_date: "2026-12-09",
  allowed_domains: ["nature.com"],
  feed_url: "https://www.nature.com/nphys.rss",
  enabled: true,
};

const RSS_SAMPLE = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:rss="http://purl.org/rss/1.0/"
 xmlns:dc="http://purl.org/dc/elements/1.1/">
  <rss:item rdf:about="https://www.nature.com/articles/example?utm_source=feed">
    <rss:title>Photonic cavity experiment</rss:title>
    <rss:link>https://www.nature.com/articles/example?utm_source=feed</rss:link>
    <dc:date>2026-10-16</dc:date>
    <dc:creator>Example Author</dc:creator>
  </rss:item>
  <rss:item rdf:about="https://outside.example/article">
    <rss:title>Off-domain record</rss:title>
    <rss:link>https://outside.example/article</rss:link>
  </rss:item>
</rdf:RDF>`;

const newsFeedSchema = JSON.parse(
  readFileSync(resolve(process.cwd(), "news/schemas/public-feed.schema.json"), "utf8"),
);
const realNewsRegistry = JSON.parse(
  readFileSync(resolve(process.cwd(), "news/sources.json"), "utf8"),
) as NewsSourceRegistry;

describe("News URL canonicalization", () => {
  it("removes tracking parameters and fragments", () => {
    expect(
      canonicalizeUrl(
        "https://www.nature.com/articles/a/?utm_source=rss&x=1#abstract",
        ["nature.com"],
      ),
    ).toBe("https://www.nature.com/articles/a?x=1");
  });

  it("rejects non-HTTPS, embedded credentials, and unapproved hosts", () => {
    for (const bad of [
      "http://www.nature.com/article",
      "https://user:pass@www.nature.com/article",
      "https://nature.com.attacker.example/article",
    ]) {
      expect(() => canonicalizeUrl(bad, ["nature.com"])).toThrow(CollectionError);
    }
  });
});

describe("News parsing, sanitization, and classification", () => {
  it("preserves partial publication date precision", () => {
    expect(parsePublicationDate("2026 Oct")).toEqual({
      date: null,
      precision: "month",
      raw: "2026 Oct",
    });
    expect(parsePublicationDate("2026")).toEqual({
      date: null,
      precision: "year",
      raw: "2026",
    });
    expect(parsePublicationDate("2026-10-16")).toEqual({
      date: "2026-10-16",
      precision: "day",
      raw: "2026-10-16",
    });
  });

  it("strips HTML tags and decodes entities in titles", () => {
    expect(sanitizeText("NAD<sup>+</sup> precursor fails in Parkinson’s disease")).toBe(
      "NAD+ precursor fails in Parkinson’s disease",
    );
    expect(
      sanitizeText("Brain DNA methylation, <i>APOE</i> genotype &amp; longevity"),
    ).toBe("Brain DNA methylation, APOE genotype & longevity");
  });

  it("parses RSS 1.0 as unsummarized candidates and strips encoded HTML tags", async () => {
    const rssWithTags = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
 xmlns:rss="http://purl.org/rss/1.0/"
 xmlns:dc="http://purl.org/dc/elements/1.1/">
  <rss:item rdf:about="https://www.nature.com/articles/nad-study">
    <rss:title>Qubit&lt;sup&gt;+&lt;/sup&gt; coherence milestone</rss:title>
    <rss:link>https://www.nature.com/articles/nad-study</rss:link>
    <dc:date>2026-11-06</dc:date>
    <dc:creator>Michael Attwaters</dc:creator>
  </rss:item>
</rdf:RDF>`;

    const candidates = await parseNewsRss(
      NATURE_SOURCE,
      rssWithTags,
      "2026-11-06T10:00:00Z",
      "test-run",
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].title).toBe("Qubit+ coherence milestone");
    expect(candidates[0].category).toBe("quantum_computing");
    expect(candidates[0].summary).toBeNull();
    expect(candidates[0].evidence_notes).toBeNull();
    expect(candidates[0].review_state).toBe("candidate");
  });

  it("applies title filter_terms and upgrades http://arxiv.org Atom links", async () => {
    const filtered = await parseNewsRss(
      { ...NATURE_SOURCE, filter_terms: ["topological"] },
      RSS_SAMPLE,
      "2026-10-17T05:17:00Z",
      "test-run",
    );
    expect(filtered).toEqual([]);

    const arxivSource: NewsSource = {
      ...NATURE_SOURCE,
      source_id: "arxiv_quantum_ai",
      publisher: "Cornell University arXiv",
      format: "atom",
      allowed_domains: ["arxiv.org"],
      feed_url: "https://export.arxiv.org/api/query",
    };
    const atomSample = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Neural quantum states for AI decoders</title>
    <link href="http://arxiv.org/abs/2612.12345v1" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2612.12345v1" rel="related" type="application/pdf"/>
    <published>2026-12-20T18:00:00Z</published>
    <author><name>Ada Lovelace</name></author>
  </entry>
</feed>`;
    const atomItems = await parseNewsRss(
      arxivSource,
      atomSample,
      "2026-12-21T05:17:00Z",
      "run-atom",
    );
    expect(atomItems).toHaveLength(1);
    expect(atomItems[0].source_url).toBe("https://arxiv.org/abs/2612.12345v1");
    expect(atomItems[0].category).toBe("quantum_ai");
    expect(atomItems[0].author).toBe("Ada Lovelace");
    expect(atomItems[0].publication_date).toBe("2026-12-20");
  });

  it("does not swallow items when feeds include self-closing media:content and content:encoded tags", async () => {
    const wpSource: NewsSource = {
      ...NATURE_SOURCE,
      source_id: "the_quantum_insider",
      publisher: "Resonance",
      format: "rss2",
      allowed_domains: ["thequantuminsider.com"],
      feed_url: "https://thequantuminsider.com/feed/",
    };
    const wpXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <item>
      <title>First quantum chip milestone</title>
      <link>https://thequantuminsider.com/2026/12/26/first/</link>
      <pubDate>Sat, 26 Dec 2026 12:00:00 +0000</pubDate>
      <description><![CDATA[Short excerpt 1]]></description>
      <media:content url="https://thequantuminsider.com/img1.jpg" medium="image" />
      <content:encoded><![CDATA[<p>Full body 1</p>]]></content:encoded>
    </item>
    <item>
      <title>Second quantum AI decoder breakthrough</title>
      <link>https://thequantuminsider.com/2026/12/27/second/</link>
      <pubDate>Sun, 27 Dec 2026 12:00:00 +0000</pubDate>
      <description><![CDATA[Short excerpt 2]]></description>
      <media:content url="https://thequantuminsider.com/img2.jpg" medium="image" />
      <content:encoded><![CDATA[<p>Full body 2</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;
    const items = await parseNewsRss(wpSource, wpXml, "2026-12-27T15:00:00Z", "wp-run");
    expect(items).toHaveLength(2);
    expect(items[0].title).toBe("First quantum chip milestone");
    expect(items[1].title).toBe("Second quantum AI decoder breakthrough");
  });

  it("rejects malformed/truncated XML explicitly", async () => {
    await expect(
      parseNewsRss(NATURE_SOURCE, "<broken", "2026-10-17T00:00:00Z", "r1"),
    ).rejects.toThrow(CollectionError);
  });

  it("follows category precedence rules", () => {
    expect(classifyNews("Quantum machine learning for AI decoders").category).toBe("quantum_ai");
    expect(classifyNews("Fault-tolerant logical qubit processor").category).toBe("quantum_computing");
    expect(classifyNews("Bell inequality test and wavefunction decoherence").category).toBe(
      "quantum_mechanics",
    );
    expect(classifyNews("Photonic cavity experiment").category).toBe("quantum_physics");
  });

  it("parses PubMed JSON using journal name as publisher", async () => {
    const pubmedSource: NewsSource = {
      ...NATURE_SOURCE,
      source_id: "pubmed_quantum",
      source_type: "pubmed_eutils",
      format: "json",
      feed_url: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/",
      query: "quantum",
      date_window_days: 30,
      max_results: 50,
      allowed_domains: ["pubmed.ncbi.nlm.nih.gov"],
    };
    let call = 0;
    const mockFetch: typeof fetch = async () => {
      call += 1;
      const body =
        call === 1
          ? JSON.stringify({ esearchresult: { idlist: ["12345"] } })
          : JSON.stringify({
              result: {
                uids: ["12345"],
                "12345": {
                  title: "Quantum sensor study",
                  fulljournalname: "Journal of Quantum Sensing",
                  pubdate: "2026-10-16",
                  authors: [{ name: "Example Researcher" }],
                },
              },
            });
      return new Response(body, { status: 200 });
    };
    const candidates = await fetchNewsPubmed(
      pubmedSource,
      "2026-10-17T05:17:00Z",
      "run-pm",
      mockFetch,
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].publisher).toBe("Journal of Quantum Sensing");
    expect(candidates[0].source_url).toBe("https://pubmed.ncbi.nlm.nih.gov/12345");
  });
});

describe("News state merging, schema compliance, and CPU budget", () => {
  it("prunes items older than 30 days, deduplicates, and caps per-source volume", async () => {
    const oldItem = await buildNewsCandidate({
      source: NATURE_SOURCE,
      upstreamId: "old",
      title: "Old quantum study",
      articleUrl: "https://www.nature.com/articles/old",
      publicationDate: "2026-08-30",
      author: null,
      collectedAt: "2026-09-01T00:00:00Z",
      runId: "old-run",
      accessBasis: "public_feed_metadata",
    });
    const freshItem = await buildNewsCandidate({
      source: NATURE_SOURCE,
      upstreamId: "fresh",
      title: "Fresh qubit breakthrough",
      articleUrl: "https://www.nature.com/articles/fresh",
      publicationDate: "2026-10-16",
      author: null,
      collectedAt: "2026-10-17T05:17:00Z",
      runId: "new-run",
      accessBasis: "public_feed_metadata",
    });

    const merged = mergeAndPruneNewsSourceItems({
      existing: [oldItem, freshItem],
      incoming: [freshItem],
      now: new Date("2026-10-17T05:17:00Z"),
    });
    expect(merged.items).toHaveLength(1);
    expect(merged.items[0].item_id).toBe(freshItem.item_id);
    expect(merged.newCount).toBe(0);
  });

  it("validates real news/sources.json and emits public-feed schema-compliant JSON", async () => {
    const enabledSources = validateNewsSources(realNewsRegistry);
    expect(enabledSources.length).toBe(8);

    const parsed = await parseNewsRss(
      NATURE_SOURCE,
      RSS_SAMPLE,
      "2026-12-27T05:17:00Z",
      "run-1",
    );
    const feed = buildPublicNewsFeed({
      candidates: parsed,
      sources: [NATURE_SOURCE],
      sourceResults: [
        { source_id: NATURE_SOURCE.source_id, status: "success", fetched: 1, new: 1 },
      ],
      startedAt: "2026-12-27T05:17:00Z",
      generatedAt: new Date("2026-12-27T05:17:05Z"),
    });

    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(newsFeedSchema);
    const valid = validate(feed);
    expect(validate.errors).toBeNull();
    expect(valid).toBe(true);

    const preview = buildNewsPreview(feed, 5);
    expect(preview.total).toBe(1);
    expect(preview.items).toHaveLength(1);
  });

  it("caps oversized 1 MB / 350-item arXiv RSS feeds to stay within Workers Free CPU budget", async () => {
    const arxivSource = realNewsRegistry.sources.find((s) => s.source_id === "arxiv_quant_ph")!;
    const bigAbstract = "Quantum entanglement and fault-tolerant error correction ".repeat(40);
    const itemsXml = Array.from({ length: 350 }, (_, i) => `
      <item>
        <title>Fault-tolerant surface code threshold paper #${i}</title>
        <link>https://arxiv.org/abs/2612.${String(10000 + i)}</link>
        <description><![CDATA[${bigAbstract}]]></description>
        <dc:creator>Researcher ${i}</dc:creator>
        <pubDate>Sun, 27 Dec 2026 00:00:00 GMT</pubDate>
      </item>
    `).join("");
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>${itemsXml}</channel></rss>`;
    expect(xml.length).toBeGreaterThan(800_000);

    const candidates = await parseNewsRss(arxivSource, xml, "2026-12-27T05:17:00Z", "perf-run");

    expect(candidates).toHaveLength(150);
    expect(candidates[0].category).toBe("quantum_computing");
    expect(candidates[0].source_url).toBe("https://arxiv.org/abs/2612.10000");
  });
});
