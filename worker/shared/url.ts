import { createHash } from "node:crypto";
import { CollectionError } from "./types.ts";

export const PREDATORY_DOMAINS: readonly string[] = [
  "allconferencealert.net",
  "allconferencealert.com",
  "researchleagues.com",
  "waset.org",
  "10times.com",
  "cantonfair.net",
  "conferencealert.com",
  "conferencealerts.in",
];

const BLOCKED_QUERY_KEYS = new Set(["fbclid", "gclid", "mc_cid", "mc_eid", "ref"]);

export function hostMatchesDomains(host: string, domains: readonly string[]): boolean {
  const normalized = host.toLowerCase().replace(/\.+$/, "");
  return domains.some((domain) => {
    const d = domain.toLowerCase().replace(/\.+$/, "");
    return normalized === d || normalized.endsWith("." + d);
  });
}

export function canonicalizeUrl(
  rawUrl: string,
  allowedDomains: readonly string[],
  options?: { checkPredatory?: boolean; label?: string },
): string {
  const label = options?.label ?? "article";
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new CollectionError(`${label} URL is malformed`);
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (parsed.protocol !== "https:" || !host || parsed.username || parsed.password) {
    throw new CollectionError(
      `${label} URL must use HTTPS and have no embedded credentials`,
    );
  }

  if (options?.checkPredatory && hostMatchesDomains(host, PREDATORY_DOMAINS)) {
    throw new CollectionError(
      `${label} URL originates from an unapproved or predatory conference aggregator`,
    );
  }

  if (!hostMatchesDomains(host, allowedDomains)) {
    throw new CollectionError(`${label} URL host is not in the source allowlist`);
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "") || "/";
  if (!parsed.search) {
    return `https://${host}${cleanPath}`;
  }

  const filtered = new URLSearchParams();
  for (const [key, value] of parsed.searchParams.entries()) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || BLOCKED_QUERY_KEYS.has(lower)) {
      continue;
    }
    filtered.append(key, value);
  }

  const queryString = filtered.toString();
  return `https://${host}${cleanPath}${queryString ? `?${queryString}` : ""}`;
}

export function stableIdSync(canonicalUrl: string): string {
  return createHash("sha256").update(canonicalUrl).digest("hex");
}

export async function stableId(canonicalUrl: string): Promise<string> {
  return stableIdSync(canonicalUrl);
}
