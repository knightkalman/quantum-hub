import { decodeHtmlEntities, sanitizeText } from "./text.ts";
import { CollectionError } from "./types.ts";

export interface RawFeedEntry {
  title: string;
  link: string;
  author: string | null;
  rawDate: string;
}

const SUPPORTED_ROOTS = new Set(["rdf", "rss", "feed"]);

// Precompiled regexes (zero RegExp compilation inside item loops).
const STRIP_HEAD_RE = /^(?:\s*(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[\s\S]*?>))+/i;
const ROOT_OPEN_RE = /^<([a-zA-Z_][\w:.-]*)(?:\s[^>]*)?>/;
const STRIP_TAIL_COMMENTS_RE = /(?:\s*<!--[\s\S]*?-->)+\s*$/;
const CDATA_RE = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
const ATTR_RE = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
// Match paired heavy body tags only (exact tag backreference + skip self-closing tags like <media:content .../>).
const STRIP_HEAVY_BODIES_RE =
  /<((?:[a-zA-Z_][\w.-]*:)?(?:description|summary|encoded|content))(?:\s+(?:[^/>]|\/(?!>))*)?>[\s\S]*?<\/\1\s*>/gi;

const ITEM_BLOCK_RE =
  /<(?:[a-zA-Z_][\w.-]*:)?item(\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?item\s*>/gi;
const ENTRY_BLOCK_RE =
  /<(?:[a-zA-Z_][\w.-]*:)?entry(\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?entry\s*>/gi;

const TAG_REGEXES = {
  title: /<(?:[a-zA-Z_][\w.-]*:)?title(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?title\s*>/i,
  link: /<(?:[a-zA-Z_][\w.-]*:)?link(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?link\s*>/i,
  creator: /<(?:[a-zA-Z_][\w.-]*:)?creator(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?creator\s*>/i,
  author: /<(?:[a-zA-Z_][\w.-]*:)?author(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?author\s*>/i,
  name: /<(?:[a-zA-Z_][\w.-]*:)?name(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?name\s*>/i,
  date: /<(?:[a-zA-Z_][\w.-]*:)?date(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?date\s*>/i,
  pubdate: /<(?:[a-zA-Z_][\w.-]*:)?pubdate(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?pubdate\s*>/i,
  published: /<(?:[a-zA-Z_][\w.-]*:)?published(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?published\s*>/i,
  publicationdate:
    /<(?:[a-zA-Z_][\w.-]*:)?publicationdate(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?publicationdate\s*>/i,
  updated: /<(?:[a-zA-Z_][\w.-]*:)?updated(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z_][\w.-]*:)?updated\s*>/i,
} as const;

const LINK_TAG_RE = /<(?:[a-zA-Z_][\w.-]*:)?link\b([^>]*?)\/?>/gi;

function localName(tag: string): string {
  const idx = tag.lastIndexOf(":");
  return (idx >= 0 ? tag.slice(idx + 1) : tag).toLowerCase();
}

function unwrapCdata(raw: string): string {
  return raw.includes("<![CDATA[") ? raw.replace(CDATA_RE, "$1") : raw;
}

function extractAttr(attrs: string, targetLocalName: string): string {
  if (!attrs) return "";
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(attrs)) !== null) {
    if (localName(match[1]) === targetLocalName) {
      return decodeHtmlEntities(match[2] ?? match[3] ?? "").trim();
    }
  }
  return "";
}

function extractTag(block: string, re: RegExp): string {
  const match = re.exec(block);
  if (!match) return "";
  return sanitizeText(unwrapCdata(match[1]));
}

function extractLink(block: string, entryOpenAttrs: string): string {
  const textLink = extractTag(block, TAG_REGEXES.link);
  if (textLink) return textLink;

  LINK_TAG_RE.lastIndex = 0;
  let fallbackHref = "";
  let match: RegExpExecArray | null;
  while ((match = LINK_TAG_RE.exec(block)) !== null) {
    const attrs = match[1];
    const href = extractAttr(attrs, "href");
    if (!href) continue;
    const rel = extractAttr(attrs, "rel").toLowerCase();
    if (!rel || rel === "alternate") {
      return href;
    }
    if (!fallbackHref && rel !== "self") {
      fallbackHref = href;
    }
  }
  if (fallbackHref) return fallbackHref;

  return extractAttr(entryOpenAttrs, "about");
}

function extractAuthor(block: string): string | null {
  const creator = extractTag(block, TAG_REGEXES.creator);
  if (creator) return creator;

  const match = TAG_REGEXES.author.exec(block);
  if (!match) return null;

  const inner = match[1];
  const atomName = extractTag(inner, TAG_REGEXES.name);
  if (atomName) return atomName;

  const plain = sanitizeText(unwrapCdata(inner));
  return plain || null;
}

/**
 * High-speed metadata-only RSS 1.0 (RDF) / RSS 2.0 / Atom scanner.
 * Strips large <description>/<content>/<summary> bodies before field extraction
 * so 1 MB arXiv feeds parse in single-digit milliseconds under Workers Free CPU limits.
 */
export function parseFeedXml(xml: string): RawFeedEntry[] {
  const trimmed = xml.charCodeAt(0) === 0xfeff ? xml.slice(1).trim() : xml.trim();
  if (!trimmed.startsWith("<")) {
    throw new CollectionError("invalid RSS/XML: missing opening tag");
  }

  const strippedHead = trimmed.replace(STRIP_HEAD_RE, "").trim();
  const rootOpen = ROOT_OPEN_RE.exec(strippedHead);
  if (!rootOpen) {
    throw new CollectionError("invalid RSS/XML: malformed root element");
  }

  const rootTagRaw = rootOpen[1];
  const rootLocal = localName(rootTagRaw);
  if (!SUPPORTED_ROOTS.has(rootLocal)) {
    throw new CollectionError("unsupported feed root element");
  }

  const escapedRoot = rootTagRaw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const closingTagRe = new RegExp(`</${escapedRoot}\\s*>$`, "i");
  const strippedTail = trimmed.replace(STRIP_TAIL_COMMENTS_RE, "");
  if (!closingTagRe.test(strippedTail)) {
    throw new CollectionError("invalid RSS/XML: unclosed root element");
  }

  // Strip bulky abstract/content blocks once across the feed before scanning metadata.
  const leanXml = trimmed.replace(STRIP_HEAVY_BODIES_RE, "");

  const blockRe = rootLocal === "feed" ? ENTRY_BLOCK_RE : ITEM_BLOCK_RE;
  let blocks = extractBlocks(leanXml, blockRe);
  if (blocks.length === 0 && rootLocal === "feed") {
    blocks = extractBlocks(leanXml, ITEM_BLOCK_RE);
  }

  const results: RawFeedEntry[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const { openAttrs, body } = blocks[i];
    const title = extractTag(body, TAG_REGEXES.title);
    let link = extractLink(body, openAttrs);
    if (link.startsWith("http://arxiv.org/")) {
      link = "https://" + link.slice("http://".length);
    }
    if (!title || !link) continue;

    const author = extractAuthor(body);
    const rawDate =
      extractTag(body, TAG_REGEXES.date) ||
      extractTag(body, TAG_REGEXES.pubdate) ||
      extractTag(body, TAG_REGEXES.published) ||
      extractTag(body, TAG_REGEXES.publicationdate) ||
      extractTag(body, TAG_REGEXES.updated);

    results.push({ title, link, author, rawDate });
  }
  return results;
}

function extractBlocks(
  xml: string,
  re: RegExp,
): Array<{ openAttrs: string; body: string }> {
  re.lastIndex = 0;
  const blocks: Array<{ openAttrs: string; body: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    blocks.push({ openAttrs: match[1] ?? "", body: match[2] ?? "" });
  }
  return blocks;
}
