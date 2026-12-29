const DAY = 86_400_000;
const HOUR = 3_600_000;
export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const pad = (n: number) => String(n).padStart(2, "0");

export function isRealDate(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return !!m && isRealDate(+m[1]!, +m[2]!, +m[3]!);
}

/** "+08:00" -> 480. Returns null when it is not a fixed offset. */
export function parseOffset(tz: string): number | null {
  if (tz === "Z") return 0;
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(tz);
  if (!m || +m[2]! > 14 || +m[3]! > 59) return null;
  return (m[1] === "-" ? -1 : 1) * (+m[2]! * 60 + +m[3]!);
}

/** Strict ISO timestamp with an explicit offset -> epoch ms, or null. */
export function parseTimestamp(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(s);
  if (!m) return null;
  const offset = parseOffset(m[7]!);
  if (offset === null || !isRealDate(+m[1]!, +m[2]!, +m[3]!)) return null;
  if (+m[4]! > 23 || +m[5]! > 59 || +(m[6] ?? 0) > 59) return null;
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0)) - offset * 60_000;
}

export const dateToDay = (iso: string) => Date.parse(iso + "T00:00:00Z") / DAY;
export const dayToDate = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => dayToDate(dateToDay(iso) + n);

/** 07:00 hotel-local on the given morning, as epoch ms. */
export const shiftEnd = (morning: string, offset: number) => dateToDay(morning) * DAY + 7 * HOUR - offset * 60_000;

/**
 * The morning whose handover covers this instant: (previous 07:00, this 07:00].
 * Daytime entries therefore land in the next morning's handover instead of being lost.
 */
export const morningFor = (t: number, offset: number) =>
  dayToDate(Math.ceil((t + offset * 60_000 - 7 * HOUR) / DAY));

export function localTime(t: number, offset: number): string {
  const d = new Date(t + offset * 60_000);
  return `${d.toISOString().slice(0, 10)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "2026-05-30" -> "30 May" */
export function shortDate(iso: string): string {
  const m = MONTHS[+iso.slice(5, 7) - 1]!;
  return `${+iso.slice(8, 10)} ${m[0]!.toUpperCase()}${m.slice(1)}`;
}
