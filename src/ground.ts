import { GenerationError } from "./errors.js";
import { ambiguousDateFlag } from "./ingest.js";
import { MONTHS } from "./time.js";
import type { Draft, DraftItem, HandoverItem, LogRecord, Outcome, Priority, State } from "./types.js";

export type RecordMap = Map<string, LogRecord>;

const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The API promises this shape, but an unattended service should not rely on the promise. */
export function parseDraft(raw: unknown): Draft {
  const bad = () => new GenerationError("model_bad_shape", "The handover could not be generated. Please try again.");
  if (!isObject(raw) || !Array.isArray(raw.items) || !Array.isArray(raw.ignored)) throw bad();
  for (const it of raw.items) {
    const ok = isObject(it) && typeof it.summary === "string" && typeof it.action === "string" && typeof it.resolvedBy === "string"
      && ["act", "pending", "fyi"].includes(it.priority) && ["open", "resolved", "info"].includes(it.outcome)
      && Array.isArray(it.flags) && it.flags.every((f: unknown) => typeof f === "string")
      && Array.isArray(it.evidence) && it.evidence.every((e: unknown) => isObject(e) && typeof e.sourceId === "string" && typeof e.quote === "string");
    if (!ok) throw bad();
  }
  if (!raw.ignored.every((g: unknown) => isObject(g) && typeof g.sourceId === "string" && typeof g.reason === "string")) throw bad();
  return raw as unknown as Draft;
}

// ---------- Checks on the model's wording ----------

export interface CheckResult { itemIssues: string[][]; missing: string[] }

export function checkDraft(draft: Draft, records: RecordMap, morning: string): CheckResult {
  const itemIssues = draft.items.map((it) => checkItem(it, records, morning));
  const covered = new Set(draft.items.flatMap((it) => it.evidence.map((e) => e.sourceId)));
  for (const g of draft.ignored) if (records.get(g.sourceId)?.kind === "prose") covered.add(g.sourceId);
  return { itemIssues, missing: [...records.keys()].filter((id) => !covered.has(id)) };
}

export function checkItem(it: DraftItem, records: RecordMap, morning: string): string[] {
  const issues: string[] = [];
  if (!it.evidence.length) issues.push("cites no evidence");
  if (!it.summary.trim()) issues.push("has an empty summary");
  const cited: LogRecord[] = [];
  for (const e of it.evidence) {
    const r = records.get(e.sourceId);
    if (!r) issues.push(`cites unknown source "${e.sourceId}"`);
    else {
      cited.push(r);
      if (r.text.trim() && (!e.quote.trim() || !squash(r.text).includes(squash(e.quote)))) {
        issues.push(`quote for ${e.sourceId} is not an exact copy of the entry`);
      }
    }
  }
  const text = [it.summary, it.action, ...it.flags].join("\n");
  for (const n of unsupportedNumbers(text, cited, morning)) issues.push(`the number "${n}" is not in the cited entries`);
  for (const w of unsupportedNames(text, cited)) issues.push(`the name or term "${w}" is not in the cited entries`);
  // Relative days are only true on the day they were written.
  const relative = /\b(?:tomorrow|tonight|yesterday|last night)\b/i.exec(text.replace(/"[^"]*"|“[^”]*”/g, ""));
  if (relative) issues.push(`uses the relative day "${relative[0]}", which the reader would misread`);
  for (const r of cited) {
    if (r.room && isOpenStatus(r) && !text.includes(r.room)) issues.push(`does not name room ${r.room} from open entry ${r.id}`);
  }
  return [...new Set(issues)];
}

const squash = (s: string) => s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-―]/g, "-").replace(/\s+/g, " ").trim();

const NUMBER_WORDS: Record<string, string> = {
  two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  二: "2", 两: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 十: "10",
};
const numbersIn = (s: string): string[] => {
  s = s.replace(/\b(\d{1,2}):00(?!\d)/g, "$1"); // "3:00am" says no more than "3am"
  const digits = [...s.replace(/(\d),(?=\d{3})/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((m) => String(Number(m[0])));
  const words = [...s.toLowerCase().matchAll(/\b(?:two|three|four|five|six|seven|eight|nine|ten)\b|[二两三四五六七八九十]/g)].map((m) => NUMBER_WORDS[m[0]]!);
  return [...digits, ...words];
};

function unsupportedNumbers(text: string, cited: LogRecord[], morning: string): string[] {
  // Dates and times an entry was logged at are facts too, but only in full, so their digits cannot vouch for other numbers.
  let rest = text;
  const dates = new Set([morning, ...cited.flatMap((r) => [r.shiftMorning, r.localTime?.slice(0, 10)])]);
  for (const d of dates) {
    if (!d) continue;
    const [day, mon] = [+d.slice(8, 10), MONTHS[+d.slice(5, 7) - 1]!];
    rest = rest.replaceAll(d, " ")
      .replace(new RegExp(`\\b${day}(?:st|nd|rd|th)?\\s+${mon}[a-z]*(?:\\s+${d.slice(0, 4)})?`, "gi"), " ")
      .replace(new RegExp(`\\b${mon}[a-z]*\\s+${day}(?:st|nd|rd|th)?\\b`, "gi"), " ");
  }
  for (const r of cited) if (r.localTime) rest = rest.replaceAll(r.localTime.slice(11), " ");
  const allowed = new Set(cited.flatMap((r) => numbersIn(`${r.text} ${r.room ?? ""} ${r.guest ?? ""}`)));
  return [...new Set(numbersIn(rest))].filter((n) => !allowed.has(n));
}

// Words that are capitalized by convention and assert nothing about this hotel.
const COMMON_CAPS = new Set([
  ...MONTHS, "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december",
  "sun", "mon", "tue", "wed", "thu", "fri", "sat", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
  "room", "rooms", "guest", "guests", "wi-fi", "wifi", "id", "chinese", "english", "mr", "ms", "mrs", "i", "not", "no", "do",
]);

function unsupportedNames(text: string, cited: LogRecord[]): string[] {
  const known = cited.map((r) => `${r.text} ${r.guest ?? ""} ${r.type ?? ""}`).join(" ").toLowerCase();
  const out = new Set<string>();
  for (const m of text.matchAll(/\p{Lu}[\p{L}'’-]*/gu)) {
    const before = text.slice(0, m.index).trimEnd();
    if (/[\p{L}\p{N}'’-]$/u.test(text.slice(0, m.index))) continue; // inside a word
    if (!before || /[.!?:;"“(\-–—]$/.test(before) || text[m.index! - 1] === "\n") continue; // sentence start
    const word = m[0].toLowerCase().replace(/['’]s$/, "");
    if (!COMMON_CAPS.has(word) && !known.includes(word)) out.add(m[0]);
  }
  return [...out];
}

// ---------- Reconciliation: decided by code, not by the model ----------

const RESOLVED = new Set(["resolved", "closed", "done", "completed"]);
/** Unknown statuses count as open: showing too much is safer than hiding an issue. */
const isOpenStatus = (r: LogRecord) => r.kind === "event" && !RESOLVED.has((r.status ?? "").toLowerCase());

export function settle(claimed: Outcome, resolvedBy: string, cited: LogRecord[]): { outcome: Outcome; resolver: LogRecord | null } {
  const ordered = [...cited].sort((a, b) => a.sortKey - b.sortKey);
  const lastOpen = ordered.filter(isOpenStatus).at(-1);
  if (claimed === "resolved") {
    const resolver = ordered.find((r) => r.id === resolvedBy);
    // A fix only counts if nothing logged later is still open (312: "settled", then disputed).
    if (resolver && !isOpenStatus(resolver) && (!lastOpen || lastOpen.sortKey < resolver.sortKey)) return { outcome: "resolved", resolver };
    return { outcome: "open", resolver: null };
  }
  if (claimed === "info" && lastOpen) return { outcome: "open", resolver: null };
  return { outcome: claimed, resolver: null };
}

export function stateOf(outcome: Outcome, resolver: LogRecord | null, cited: LogRecord[], morning: string): State {
  if (cited.every((r) => r.shiftMorning === morning)) return "new_tonight";
  if (outcome === "open") return "still_open";
  const closing = resolver ?? [...cited].sort((a, b) => a.sortKey - b.sortKey).at(-1)!;
  return closing.shiftMorning === morning ? "newly_resolved" : "resolved_earlier";
}

function priorityOf(claimed: Priority, outcome: Outcome, cited: LogRecord[]): Priority {
  if (outcome === "resolved") return "fyi";
  if (outcome === "open" && claimed === "fyi" && cited.some(isOpenStatus)) return "pending";
  return claimed;
}

export function buildItem(it: DraftItem, records: RecordMap, morning: string): HandoverItem {
  const cited = uniqueRecords(it, records);
  const { outcome, resolver } = settle(it.outcome, it.resolvedBy, cited);
  const summary = it.summary.trim();
  const action = it.action.trim() || null;
  return {
    text: action ? `${/[.!?]$/.test(action) ? action : action + "."} ${summary}` : summary,
    summary, action,
    priority: priorityOf(it.priority, outcome, cited),
    state: stateOf(outcome, resolver, cited, morning),
    refs: cited.map((r) => r.id),
    evidence: it.evidence.filter((e) => records.has(e.sourceId) && e.quote.trim()),
    flags: [...it.flags.map((f) => f.trim()).filter(Boolean), ...codeFlags(cited, outcome)],
    wording: "model",
  };
}

/** Safe replacement when wording cannot be verified: the log's own words, with nothing added. */
export function verbatimItem(cited: LogRecord[], morning: string, reason: string, claimed?: DraftItem): HandoverItem {
  const fallback: Outcome = cited.some((r) => r.kind === "prose" || isOpenStatus(r)) ? "open" : "info";
  const { outcome, resolver } = settle(claimed?.outcome ?? fallback, claimed?.resolvedBy ?? "", cited);
  const summary = cited.map((r) => {
    const where = [r.room && `Room ${r.room}`, r.guest].filter(Boolean).join(", ");
    return `${where ? where + ": " : ""}${r.text.trim() || "(no description recorded)"}`;
  }).join("\n");
  return {
    text: summary, summary, action: null,
    priority: priorityOf(claimed?.priority ?? (outcome === "open" ? "pending" : "fyi"), outcome, cited),
    state: stateOf(outcome, resolver, cited, morning),
    refs: cited.map((r) => r.id),
    evidence: [],
    flags: [reason, ...codeFlags(cited, outcome)],
    wording: "verbatim",
  };
}

export function uniqueRecords(it: DraftItem, records: RecordMap): LogRecord[] {
  return [...new Set(it.evidence.map((e) => e.sourceId))].map((id) => records.get(id)).filter((r): r is LogRecord => !!r);
}

function codeFlags(cited: LogRecord[], outcome: Outcome): string[] {
  const flags: string[] = [];
  for (const r of cited) {
    const date = outcome === "resolved" ? null : ambiguousDateFlag(r);
    if (date) flags.push(date);
    if (!r.text.trim()) flags.push("Incomplete entry: no description was recorded.");
    if (r.shiftMorning === null) flags.push("The log gives no date for this entry.");
  }
  return [...new Set(flags)];
}

