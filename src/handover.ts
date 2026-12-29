import type { Model } from "./gemini.js";
import {
  buildItem, checkDraft, parseDraft, uniqueRecords, verbatimItem, type RecordMap,
} from "./ground.js";
import { ingest } from "./ingest.js";
import type { Log } from "./log.js";
import { AUDIT_SCHEMA, AUDIT_SYSTEM, auditInput, DRAFT_SCHEMA, DRAFT_SYSTEM, draftInput } from "./prompt.js";
import { addDays } from "./time.js";
import type { Handover, HandoverItem, HandoverRequest } from "./types.js";

/** Below the 300 s limit in vercel.json, leaving time to reply. */
const TIME_BUDGET_MS = 280_000;
const UNVERIFIED = "Automatic wording could not be verified, so the original log text is shown.";
const UNPLACED = "This entry was not summarized automatically, so the original log text is shown.";

export async function generateHandover(req: HandoverRequest, model: Model, log: Log): Promise<Handover> {
  const { records: list, warnings, omitted, excludedLater } = ingest(req);
  const records: RecordMap = new Map(list.map((r) => [r.id, r]));
  const morning = req.morningDate;
  const deadline = Date.now() + TIME_BUDGET_MS;
  log("info", "ingested", {
    visible: list.length, events: list.filter((r) => r.kind === "event").length, prose: list.filter((r) => r.kind === "prose").length,
    latestShift: list.filter((r) => r.shiftMorning === morning).length, excludedLater, warnings,
  });

  const result: Handover = {
    morningDate: morning,
    hotel: { id: req.hotel.id, name: req.hotel.name },
    shift: { from: `${addDays(morning, -1)} 23:00`, to: `${morning} 07:00` },
    items: [], sources: {}, warnings, omitted: [...omitted],
  };
  if (!list.length) return result;

  // 1. Draft, then one repair round if any deterministic check fails.
  let draft = parseDraft(await model({ purpose: "draft", system: DRAFT_SYSTEM, input: draftInput(list, morning), schema: DRAFT_SCHEMA, deadline }, log));
  let check = checkDraft(draft, records, morning);
  const issues = describe(check);
  if (issues.length) {
    log("warn", "draft_rejected", { issues });
    draft = parseDraft(await model({ purpose: "repair", system: DRAFT_SYSTEM, input: draftInput(list, morning, { draft, issues }), schema: DRAFT_SCHEMA, deadline }, log));
    check = checkDraft(draft, records, morning);
    if (describe(check).length) log("warn", "repair_incomplete", { issues: describe(check) });
  }

  // 2. A separate call checks meaning, which string checks cannot.
  const passed = draft.items.flatMap((it, i) => (check.itemIssues[i]!.length ? [] : [i]));
  const rejected = await audit(passed, draft, records, morning, deadline, model, log);

  // 3. Assemble. Anything unverified falls back to the log's own words.
  const items: HandoverItem[] = [];
  draft.items.forEach((it, i) => {
    const cited = uniqueRecords(it, records);
    if (!cited.length) return; // cites nothing real; its entries, if any, are caught as missing below
    items.push(check.itemIssues[i]!.length || rejected.has(i) ? verbatimItem(cited, morning, UNVERIFIED, it) : buildItem(it, records, morning));
  });
  for (const id of check.missing) items.push(verbatimItem([records.get(id)!], morning, UNPLACED));
  const cited = new Set(items.flatMap((i) => i.refs));
  for (const g of draft.ignored) {
    const r = records.get(g.sourceId);
    if (r?.kind === "prose" && !cited.has(r.id)) {
      cited.add(r.id);
      result.omitted.push({ text: r.text, reason: "No operational content" });
    }
  }

  const verbatim = items.filter((i) => i.wording === "verbatim").length;
  if (verbatim) warnings.push(`${verbatim} item(s) show original log text because automatic wording could not be verified.`);

  const rank = { act: 0, pending: 1, fyi: 2 };
  const stateRank = { new_tonight: 0, still_open: 1, newly_resolved: 2, resolved_earlier: 3 };
  result.items = items.sort((a, b) => rank[a.priority] - rank[b.priority] || stateRank[a.state] - stateRank[b.state]);
  for (const id of new Set(items.flatMap((i) => i.refs))) {
    const r = records.get(id)!;
    result.sources[id] = {
      text: r.text, kind: r.kind, loggedAt: r.localTime, shiftMorning: r.shiftMorning, room: r.room, guest: r.guest, status: r.status,
    };
  }
  log("info", "assembled", {
    items: items.map((i) => ({ refs: i.refs, state: i.state, priority: i.priority, wording: i.wording, flags: i.flags.length })),
    omitted: result.omitted.length,
  });
  return result;
}

async function audit(
  indexes: number[], draft: ReturnType<typeof parseDraft>, records: RecordMap, morning: string, deadline: number, model: Model, log: Log,
): Promise<Set<number>> {
  if (!indexes.length) return new Set();
  const subjects = indexes.map((i) => {
    const it = draft.items[i]!;
    return { statements: [it.summary, it.action, ...it.flags].filter((s) => s.trim()), records: uniqueRecords(it, records) };
  });
  const raw = (await model({ purpose: "audit", system: AUDIT_SYSTEM, input: auditInput(subjects, morning), schema: AUDIT_SCHEMA, deadline }, log)) as any;
  const verdicts: any[] = Array.isArray(raw?.verdicts) ? raw.verdicts : [];
  const rejected = new Set<number>();
  indexes.forEach((itemIndex, i) => {
    const own = verdicts.filter((v) => v?.index === i);
    // No verdict, or any negative one, means not verified.
    if (own.length && own.every((v) => v.supported === true)) return;
    rejected.add(itemIndex);
    log("warn", "audit_rejected", { refs: subjects[i]!.records.map((r) => r.id), reason: own.find((v) => !v.supported)?.reason ?? "no verdict returned" });
  });
  return rejected;
}

function describe(c: { itemIssues: string[][]; missing: string[] }): string[] {
  return [
    ...c.itemIssues.flatMap((list, i) => list.map((s) => `items[${i}] ${s}`)),
    ...c.missing.map((id) => `entry ${id} is not cited by any item`),
  ];
}
