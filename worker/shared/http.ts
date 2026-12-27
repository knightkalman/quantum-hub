import { CollectionError, FETCH_TIMEOUT_MS, MAX_RESPONSE_BYTES } from "./types.ts";

export interface FetchBoundedOptions {
  userAgent: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchFn?: typeof fetch;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export async function fetchBoundedText(
  rawUrl: string,
  options: FetchBoundedOptions,
): Promise<string> {
  const fetchImpl = options.fetchFn ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? 5;

  let currentUrl: URL;
  try {
    currentUrl = new URL(rawUrl);
  } catch {
    throw new CollectionError(`invalid fetch URL: ${rawUrl}`);
  }
  if (currentUrl.protocol !== "https:") {
    throw new CollectionError("fetch URL must use HTTPS");
  }
  const originalHost = currentUrl.hostname.toLowerCase();

  let response: Response | null = null;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    try {
      response = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept:
            "application/rss+xml, application/atom+xml, application/json, application/xml, text/xml",
          "User-Agent": options.userAgent,
        },
      });
    } catch (error) {
      throw new CollectionError(
        `request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      // Release body stream cleanly before following redirect.
      await response.body?.cancel();
      if (!location) {
        throw new CollectionError(`redirect ${response.status} missing Location header`);
      }
      if (hop === maxRedirects) {
        throw new CollectionError("too many redirects");
      }
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol !== "https:") {
        throw new CollectionError("response redirected to non-HTTPS URL");
      }
      if (nextUrl.hostname.toLowerCase() !== originalHost) {
        throw new CollectionError("response redirected to a different host");
      }
      currentUrl = nextUrl;
      continue;
    }

    // Handle mocked fetch responses that followed redirects internally.
    if (response.url) {
      try {
        const finalHost = new URL(response.url).hostname.toLowerCase();
        if (finalHost && finalHost !== originalHost) {
          await response.body?.cancel();
          throw new CollectionError("response redirected to a different host");
        }
      } catch (error) {
        if (error instanceof CollectionError) throw error;
      }
    }

    break;
  }

  if (!response) {
    throw new CollectionError("no response received");
  }

  if (!response.ok) {
    await response.body?.cancel();
    throw new CollectionError(`upstream HTTP ${response.status}`);
  }

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel();
      throw new CollectionError("response exceeded the 5 MB size limit");
    }
  }

  if (!response.body) {
    return "";
  }

  // Stream response body with an explicit byte cap (avoids unbounded response.text()).
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new CollectionError("response exceeded the 5 MB size limit");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return text;
}
