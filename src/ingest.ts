import {
  addDays, dateToDay, isRealDate, localTime, MONTHS, morningFor, parseOffset, parseTimestamp, shiftEnd, shortDate, WEEKDAYS,
} from "./time.js";
import type { HandoverRequest, LogRecord } from "./types.js";

export interface Ingested {
  /** Entries visible to this handover, oldest first. Later entries are already removed. */
  records: LogRecord[];
  warnings: string[];
  omitted: { text: string; reason: string }[];
  excludedLater: number;
}

export function ingest(req: HandoverRequest): Ingested {
  const offset = parseOffset(req.hotel.timezone)!;
  const warnings: string[] = [];
  const events = ingestEvents(req, offset, warnings);
  const prose = ingestProse(req, offset, warnings);

  const all = [...events, ...prose.records];
  const visible = all
    .filter((r) => r.shiftMorning === null || r.shiftMorning <= req.morningDate)
    .sort((a, b) => a.sortKey - b.sortKey);

  if (!req.events.length && !req.proseText.trim()) {
    warnings.push("No input received; verify the feed.");
  } else if (!visible.length) {
    warnings.push(`No entries are dated on or before the morning of ${req.morningDate}; verify the feed and the date.`);
  } else {
    warnings.push(...gapWarnings(visible, req.morningDate));
  }
  return { records: visible, warnings, omitted: prose.omitted, excludedLater: all.length - visible.length };
}

function ingestEvents(req: HandoverRequest, offset: number, warnings: string[]): LogRecord[] {
  const seen = new Map<string, string>();
  const out: LogRecord[] = [];
  for (const e of req.events) {
    const t = parseTimestamp(e.timestamp)!;
    const fingerprint = JSON.stringify([t, e.type, e.room ?? null, e.guest ?? null, e.description, e.status]);
    let id = e.id;
    if (seen.has(id)) {
      if (seen.get(id) === fingerprint) continue; // exact duplicate delivery
      let n = 2;
      while (seen.has(`${e.id}#${n}`)) n++;
      id = `${e.id}#${n}`;
      warnings.push(`Two different entries share the ID ${e.id}; the second is shown as ${id}.`);
    }
    seen.set(id, fingerprint);
    out.push({
      id, kind: "event", text: e.description, shiftMorning: morningFor(t, offset), localTime: localTime(t, offset),
      sortKey: t, type: e.type, room: e.room ?? null, guest: e.guest ?? null, status: e.status,
    });
  }
  return out;
}

function gapWarnings(records: LogRecord[], morning: string): string[] {
  const covered = new Set(records.map((r) => r.shiftMorning).filter((d): d is string => d !== null));
  if (!covered.size) return [];
  const out: string[] = [];
  if (!covered.has(morning)) {
    out.push(`No entries were logged for the latest shift (ending ${morning} 07:00); verify the feed. Only earlier items are shown.`);
  }
  const missing: string[] = [];
  const first = dateToDay([...covered].sort()[0]!);
  for (let day = Math.max(first + 1, dateToDay(morning) - 31); day < dateToDay(morning); day++) {
    const d = addDays("1970-01-01", day);
    if (!covered.has(d)) missing.push(d);
  }
  if (missing.length) out.push(`No log was received for the shift(s) ending: ${missing.join(", ")}. Carry-over may be incomplete.`);
  return out;
}

// ---------- Free-text log ----------

interface Heading { morning: string; level: number; warning?: string }

function ingestProse(req: HandoverRequest, offset: number, warnings: string[]) {
  const records: LogRecord[] = [];
  const omitted: { text: string; reason: string }[] = [];
  const lines = req.proseText.replace(/\r\n?/g, "\n").split("\n");
  const hasDatedHeading = lines.some((l) => parseNightHeading(l, req.morningDate));

  let morning: string | null = null;
  let level = 0;
  let buffer: string[] = [];
  let undated = 0;
  const counters = new Map<string, number>();

  const flush = () => {
    const text = buffer.join("\n").trim();
    buffer = [];
    if (!text) return;
    if (morning === null && hasDatedHeading && text.split("\n").every((l) => l.startsWith(">"))) {
      omitted.push({ text, reason: "File introduction above the first dated night" });
      return;
    }
    const key = morning ?? "undated";
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    if (morning === null) undated++;
    records.push({
      id: `prose_${key}_${String(n).padStart(2, "0")}`, kind: "prose", text, shiftMorning: morning, localTime: null,
      // Prose has no entry times: keep written order, placed at the end of its shift.
      sortKey: (morning ? shiftEnd(morning, offset) - 60_000 : 0) + n,
      type: null, room: null, guest: null, status: null,
    });
  };

  for (const line of lines) {
    const heading = parseNightHeading(line, req.morningDate);
    if (heading) {
      flush();
      morning = heading.morning;
      level = heading.level;
      if (heading.warning) warnings.push(heading.warning);
      continue;
    }
    const md = /^(#{1,6})\s/.exec(line);
    if (md) {
      flush();
      // A sibling heading with no date starts a section we cannot place in time.
      if (morning !== null && level > 0 && md[1]!.length <= level) morning = null;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line) || !line.trim()) { flush(); continue; }
    const bullet = /^\s*(?:[-*•–]|\d{1,2}[.)])\s+(?=\S)/.exec(line);
    if (bullet || /^\s*\d{1,2}[:.]\d{2}\b/.test(line)) flush();
    buffer.push(bullet ? line.slice(bullet[0].length) : line);
  }
  flush();

  if (undated) {
    warnings.push(`${undated} free-text passage(s) have no usable night date, so they may belong to a different shift; check them against the log.`);
  }
  return { records, omitted };
}

/** Recognizes a line that names the night a log covers, e.g. "## Night of Wed 27 May → morning Thu 28 May". */
export function parseNightHeading(line: string, reference: string): Heading | null {
  if (line.length > 120 || /^\s*(?:[-*•–]\s|>)/.test(line)) return null;
  const dates = findDates(line, reference);
  if (!dates.length) return null;
  const level = /^(#{1,6})\s/.exec(line)?.[1]!.length ?? 0;
  const rest = dates.reduce((s, d) => s.replace(d.raw, ""), line);
  const isLabel = /^\W*(?:(?:night|shift|morning|date|log|of|the|to|handover|malam|tanggal|夜班|晚上|早上|日期)\W*)*$/i.test(rest.replace(WEEKDAY_RE, ""));
  if (!level && !isLabel) return null;

  const first = dates[0]!;
  const last = dates.at(-1)!;
  let warning = dates.some((d) => d.weekdayMismatch)
    ? `The weekday and date disagree in the log heading "${line.trim()}"; the date was used.` : undefined;
  let morning: string;
  if (last.iso !== first.iso) {
    morning = last.iso;
    if (addDays(first.iso, 1) !== last.iso) warning = `The log heading "${line.trim()}" does not describe one night; it was filed under ${morning}.`;
  } else {
    const morningOnly = /morning|早上|pagi/i.test(line) && !/night|晚|夜|malam/i.test(line);
    morning = morningOnly ? first.iso : addDays(first.iso, 1);
  }
  return { morning, level, warning };
}

const WEEKDAY_RE = /\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/gi;
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const DOW = "(?:\\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\\.?,?\\s+)?";

interface FoundDate { iso: string; raw: string; index: number; weekdayMismatch: boolean }

function findDates(line: string, reference: string): FoundDate[] {
  const found: FoundDate[] = [];
  const add = (m: RegExpMatchArray, y: string | undefined, mo: number, d: number, dow?: string) => {
    if (found.some((f) => m.index! < f.index + f.raw.length && f.index < m.index! + m[0].length)) return;
    const r = resolveYear(y, mo, d, dow, reference);
    if (r) found.push({ ...r, raw: m[0], index: m.index! });
  };
  for (const m of line.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) add(m, m[1], +m[2]!, +m[3]!);
  for (const m of line.matchAll(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]/g)) add(m, m[1], +m[2]!, +m[3]!);
  for (const m of line.matchAll(new RegExp(`${DOW}\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\b(?:,?\\s+(\\d{4}))?`, "gi"))) {
    add(m, m[4], MONTHS.indexOf(m[3]!.toLowerCase()) + 1, +m[2]!, m[1]);
  }
  for (const m of line.matchAll(new RegExp(`${DOW}\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, "gi"))) {
    add(m, m[4], MONTHS.indexOf(m[2]!.toLowerCase()) + 1, +m[3]!, m[1]);
  }
  for (const m of line.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g)) add(m, m[3], +m[2]!, +m[1]!);
  return found.sort((a, b) => a.index - b.index);
}

/** Headings often omit the year: take the one nearest the requested morning, preferring a weekday match. */
function resolveYear(y: string | undefined, mo: number, d: number, dow: string | undefined, reference: string) {
  const ref = +reference.slice(0, 4);
  const options = (y ? [+y] : [ref - 1, ref, ref + 1])
    .filter((year) => isRealDate(year, mo, d))
    .map((year) => `${year}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`)
    .sort((a, b) => Math.abs(dateToDay(a) - dateToDay(reference)) - Math.abs(dateToDay(b) - dateToDay(reference)));
  const iso = options[0];
  if (!iso) return null;
  const weekdayMismatch = !!dow && WEEKDAYS[new Date(iso + "T00:00:00Z").getUTCDay()] !== dow.toLowerCase().slice(0, 3);
  return { iso, weekdayMismatch };
}

const TOMORROW = /\b(?:tomorrow|tmrw?|besok|esok|ngày mai|mañana)\b|明天|明早|明日/iu;

/** "Tomorrow" written after midnight can mean two different dates. State both; never pick one. */
export function ambiguousDateFlag(r: LogRecord): string | null {
  const word = TOMORROW.exec(r.text)?.[0];
  if (!word) return null;
  let base: string;
  let when: string;
  if (r.localTime) {
    if (r.localTime.slice(11) > "07:00") return null;
    base = r.localTime.slice(0, 10);
    when = `at ${r.localTime.slice(11)} on ${shortDate(base)}`;
  } else {
    if (!r.shiftMorning) return `Date unclear: the log says "${word}" but the entry itself has no date.`;
    base = r.shiftMorning;
    when = `during the night of ${shortDate(addDays(base, -1))}–${shortDate(base)}`;
  }
  return `Date unclear: "${word}" was written ${when}, so it could mean ${shortDate(base)} or ${shortDate(addDays(base, 1))}. Confirm which.`;
}
