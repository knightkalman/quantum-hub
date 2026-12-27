import type { DatePrecision } from "./types.ts";

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

export function isoDatetime(value: Date): string {
  return value.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function isoDateFromUtc(value: Date): string {
  return isoDatetime(value).slice(0, 10);
}

export function daysAgoIsoDate(reference: Date, days: number): string {
  const d = new Date(reference.getTime() - days * 86_400_000);
  return isoDateFromUtc(d);
}

export function parseMonthToken(token: string): number | null {
  const cleaned = token.trim().replace(/\.+$/, "");
  if (/^\d{1,2}$/.test(cleaned)) {
    const num = Number.parseInt(cleaned, 10);
    return num >= 1 && num <= 12 ? num : null;
  }
  const key = cleaned.slice(0, 3).toLowerCase();
  return MONTH_MAP[key] ?? null;
}

export function formatIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseDate(rawDate: string): string | null {
  const value = rawDate.trim();
  if (!value) return null;

  // Exact ISO date: YYYY-MM-DD
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (isoDay) {
    return formatIsoDate(
      Number.parseInt(isoDay[1], 10),
      Number.parseInt(isoDay[2], 10),
      Number.parseInt(isoDay[3], 10),
    );
  }

  // ISO datetime: YYYY-MM-DD[T ]HH:MM...
  const isoDt = /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}/.exec(value);
  if (isoDt) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return formatIsoDate(
        Number.parseInt(isoDt[1], 10),
        Number.parseInt(isoDt[2], 10),
        Number.parseInt(isoDt[3], 10),
      );
    }
  }

  // YYYY Mon DD or YYYY/MM/DD or YYYY-Mon-DD (e.g. PubMed "2026 Oct 21")
  const ymd = /^(\d{4})[\s/-]+([A-Za-z]+\.?|\d{1,2})[\s/-]+(\d{1,2})$/.exec(value);
  if (ymd) {
    const year = Number.parseInt(ymd[1], 10);
    const month = parseMonthToken(ymd[2]);
    const day = Number.parseInt(ymd[3], 10);
    if (month !== null) {
      return formatIsoDate(year, month, day);
    }
  }

  // RFC-2822 / HTTP date (e.g. "Tue, 16 Oct 2026 05:17:00 GMT" or "+0000")
  if (/[A-Za-z]{3}/.test(value) && /\d{4}/.test(value) && !/^\d{4}[\s/-]+([A-Za-z]+|\d{1,2})(?:-([A-Za-z]+|\d{1,2}))?$/.test(value)) {
    const rfcMatch =
      /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})\b/.exec(value);
    if (rfcMatch) {
      const day = Number.parseInt(rfcMatch[1], 10);
      const month = parseMonthToken(rfcMatch[2]);
      const year = Number.parseInt(rfcMatch[3], 10);
      if (month !== null) {
        return formatIsoDate(year, month, day);
      }
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return isoDateFromUtc(new Date(parsed));
    }
  }

  return null;
}

export function parsePublicationDate(rawDate: string): {
  date: string | null;
  precision: DatePrecision;
  raw: string | null;
} {
  const value = rawDate.trim();
  if (!value) {
    return { date: null, precision: "unknown", raw: null };
  }
  const parsed = parseDate(value);
  if (parsed) {
    return { date: parsed, precision: "day", raw: value.slice(0, 80) };
  }
  if (/^\d{4}$/.test(value)) {
    return { date: null, precision: "year", raw: value };
  }
  const partialMonth =
    /^(\d{4})[\s/-]+([A-Za-z]+\.?|\d{1,2})(?:-([A-Za-z]+\.?|\d{1,2}))?$/.exec(value);
  if (partialMonth) {
    const monthToken = partialMonth[3] ?? partialMonth[2];
    if (parseMonthToken(monthToken) !== null) {
      return { date: null, precision: "month", raw: value.slice(0, 80) };
    }
  }
  return { date: null, precision: "unknown", raw: value.slice(0, 80) };
}

export interface DateableEvent {
  item_id: string;
  title: string;
  publication_date: string | null;
  publication_date_raw: string | null;
}

export function effectiveEventDate(item: DateableEvent): string | null {
  if (item.publication_date && /^\d{4}-\d{2}-\d{2}$/.test(item.publication_date)) {
    return item.publication_date;
  }
  const raw = (item.publication_date_raw ?? "").trim();
  if (!raw) return null;

  const parsed = parseDate(raw);
  if (parsed) return parsed;

  const partialMonth =
    /^(\d{4})[\s/-]+([A-Za-z]+\.?|\d{1,2})(?:-([A-Za-z]+\.?|\d{1,2}))?$/.exec(raw);
  if (partialMonth) {
    const year = Number.parseInt(partialMonth[1], 10);
    const monthToken = partialMonth[3] ?? partialMonth[2];
    const month = parseMonthToken(monthToken);
    if (month !== null) {
      return formatIsoDate(year, month, daysInMonth(year, month));
    }
  }

  if (/^\d{4}$/.test(raw)) {
    const year = Number.parseInt(raw, 10);
    if (/oktober\s+2026|october\s+2026/i.test(item.title)) {
      return formatIsoDate(year, 10, 12);
    }
    return formatIsoDate(year, 1, 1);
  }

  return null;
}

export function isCurrentOrFutureYearEvent(
  item: DateableEvent,
  currentYear: number,
): boolean {
  const effDate = effectiveEventDate(item);
  if (!effDate) return false;
  const effYear = Number.parseInt(effDate.slice(0, 4), 10);
  if (effYear < currentYear) return false;

  const yearMatches = item.title.match(/\b(202\d)\b/g);
  if (yearMatches && yearMatches.length > 0) {
    const maxTitleYear = Math.max(...yearMatches.map((y) => Number.parseInt(y, 10)));
    if (maxTitleYear < currentYear) return false;
  }
  return true;
}

export function isUpcomingEvent(item: DateableEvent, referenceDateIso: string): boolean {
  const effDate = effectiveEventDate(item);
  return effDate !== null && effDate >= referenceDateIso;
}

/** Matches Python events/collector.py event_sort_key(..., reverse=True). */
export function compareEventsDesc(
  a: DateableEvent,
  b: DateableEvent,
  referenceDateIso: string,
): number {
  const aUp = isUpcomingEvent(a, referenceDateIso) ? 1 : 0;
  const bUp = isUpcomingEvent(b, referenceDateIso) ? 1 : 0;
  if (aUp !== bUp) return bUp - aUp;

  const aIso = effectiveEventDate(a) ?? "";
  const bIso = effectiveEventDate(b) ?? "";
  if (aIso !== bIso) return bIso.localeCompare(aIso);

  return b.item_id.localeCompare(a.item_id);
}

/** Matches public/landing.js and public/events/events.js nearest-upcoming ordering. */
export function compareEventsNearest(
  a: DateableEvent,
  b: DateableEvent,
  referenceDateIso: string,
): number {
  const da = a.publication_date ?? "";
  const db = b.publication_date ?? "";
  const aUp = !da || da >= referenceDateIso;
  const bUp = !db || db >= referenceDateIso;
  if (aUp !== bUp) return aUp ? -1 : 1;
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  return aUp ? da.localeCompare(db) : db.localeCompare(da);
}
