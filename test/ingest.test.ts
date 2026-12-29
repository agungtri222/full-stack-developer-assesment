import assert from "node:assert/strict";
import { test } from "node:test";
import { ambiguousDateFlag, ingest, parseNightHeading } from "../src/ingest.js";
import { morningFor, parseTimestamp } from "../src/time.js";
import { sample } from "./helpers.js";

const ids = (morning: string) => ingest(sample(morning)).records.map((r) => r.id);

test("a morning excludes later entries even when they are listed out of order", () => {
  const may29 = ids("2026-05-29");
  assert.ok(!may29.includes("evt_0014"), "evt_0014 is filed among 29 May events but logged on 30 May");
  assert.ok(may29.includes("evt_0024"), "evt_0024 is listed last but happened on 26 May");
  assert.ok(may29.includes("evt_0017"));
  assert.ok(ids("2026-05-30").includes("evt_0014"));
});

test("07:00 belongs to the morning that is ending; 07:01 to the next one", () => {
  const at = (s: string) => morningFor(parseTimestamp(s)!, 480);
  assert.equal(at("2026-05-30T07:00:00+08:00"), "2026-05-30");
  assert.equal(at("2026-05-30T07:01:00+08:00"), "2026-05-31");
  assert.equal(at("2026-05-29T23:00:00+08:00"), "2026-05-30");
  assert.equal(at("2026-05-29T15:30:00Z"), "2026-05-30", "offset is converted to hotel time");
});

test("prose log is split into verbatim passages under the right morning", () => {
  const req = sample("2026-05-30");
  const { records, warnings } = ingest(req);
  const prose = records.filter((r) => r.kind === "prose");
  assert.ok(prose.every((r) => r.shiftMorning === "2026-05-28"));
  assert.ok(prose.every((r) => req.proseText.includes(r.text)));
  for (const needle of ["312 那个", "208 房", "205 had the door", "wifi kept", "Coffee machine", "gentleman in 210"]) {
    assert.equal(prose.filter((r) => r.text.includes(needle)).length, 1, needle);
  }
  assert.deepEqual(warnings, []);
});

test("night headings in other shapes", () => {
  const m = (line: string) => parseNightHeading(line, "2026-06-02")?.morning;
  assert.equal(m("## Night of Wed 27 May → morning Thu 28 May"), "2026-05-28");
  assert.equal(m("Night of 2026-05-31"), "2026-06-01");
  assert.equal(m("## May 31, 2026 (relief)"), "2026-06-01");
  assert.equal(m("5月31日 夜班"), "2026-06-01");
  assert.equal(m("# Morning of 1 June"), "2026-06-01");
  assert.equal(m("Guest in 204 leaves on 1 June and wants a taxi"), undefined);
  assert.equal(m("- 31 May"), undefined);
});

test("undated prose is kept but flagged", () => {
  const { records, warnings } = ingest({ ...sample("2026-05-30"), events: [], proseText: "Lift stuck on 3.\n\nPool pump noisy." });
  assert.deepEqual(records.map((r) => r.shiftMorning), [null, null]);
  assert.match(warnings.join(), /no usable night date/);
});

test("missing shifts and an empty feed are reported", () => {
  assert.match(ingest({ ...sample("2026-05-30"), events: [], proseText: "" }).warnings.join(), /No input received/);
  assert.match(ingest({ ...sample("2026-05-30"), proseText: "" }).warnings.join(), /2026-05-28/);
  assert.match(ingest(sample("2026-05-31")).warnings.join(), /latest shift/);
});

test("reused IDs keep both entries; exact duplicates collapse", () => {
  const req = sample("2026-05-30");
  req.events.push({ ...req.events[0]! }, { ...req.events[0]!, description: "Different" });
  const { records, warnings } = ingest(req);
  assert.equal(records.filter((r) => r.id.startsWith("evt_0001")).length, 2);
  assert.match(warnings.join(), /share the ID evt_0001/);
});

test('"tomorrow" after midnight is flagged with both dates', () => {
  const { records } = ingest(sample("2026-05-30"));
  const flag = (find: (t: string) => boolean) => ambiguousDateFlag(records.find((r) => find(r.text))!);
  assert.match(flag((t) => t.startsWith("Guest checks out tomorrow"))!, /30 May or 31 May/);
  assert.match(flag((t) => t.startsWith("208 房"))!, /28 May or 29 May/);
  assert.equal(flag((t) => t.startsWith("Card declined")), null);
});
