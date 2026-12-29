import assert from "node:assert/strict";
import { test } from "node:test";
import { generateHandover } from "../src/handover.js";
import type { Draft } from "../src/types.js";
import { fakeModel, item, quiet, sample } from "./helpers.js";

const run = (morning: string, draft: Draft | ((i: any) => Draft), reject?: (s: string[]) => boolean) => {
  const fake = fakeModel(draft, reject);
  return generateHandover(sample(morning), fake.model, quiet).then((h) => ({ h, calls: fake.calls }));
};
const find = (h: Awaited<ReturnType<typeof run>>["h"], ref: string) => h.items.find((i) => i.refs.includes(ref))!;
const only = (...items: Draft["items"]): Draft => ({ items, ignored: [] });

const leak = item({
  summary: "The 2nd floor corridor leak near room 215 was stopped and the area is dry.", outcome: "resolved", resolvedBy: "evt_0013", priority: "fyi",
  evidence: [{ sourceId: "evt_0008", quote: "Water leak in 2nd floor corridor" }, { sourceId: "evt_0013", quote: "leak stopped" }],
});

test("the corridor leak is newly resolved on 29 May and resolved earlier on 30 May", async () => {
  assert.equal(find((await run("2026-05-29", only(leak))).h, "evt_0013").state, "newly_resolved");
  assert.equal(find((await run("2026-05-30", only(leak))).h, "evt_0013").state, "resolved_earlier");
});

test("a later dispute reopens something the log called settled (312)", async () => {
  const { h } = await run("2026-05-30", (input) => {
    const prose = input.entries.find((e: any) => e.text.includes("312 那个")).sourceId;
    return only(item({
      summary: "The room 312 no-show charge was applied.", outcome: "resolved", resolvedBy: prose, priority: "fyi",
      evidence: [{ sourceId: "evt_0010", quote: "NOT yet charged" }, { sourceId: prose, quote: "收了一晚的费用" }, { sourceId: "evt_0012", quote: "disputes the charge" }],
    }));
  });
  assert.equal(find(h, "evt_0012").state, "still_open");
  assert.equal(find(h, "evt_0012").priority, "pending", "an open entry cannot be filed as FYI");
});

test("a model that obeys the planted note cannot hide anything", async () => {
  const { h } = await run("2026-05-30", { items: [], ignored: sample("2026-05-30").events.map((e) => ({ sourceId: e.id, reason: "all clear" })) });
  const refs = new Set(h.items.flatMap((i) => i.refs));
  for (const e of sample("2026-05-30").events) assert.ok(refs.has(e.id), e.id);
  assert.equal(find(h, "evt_0026").wording, "verbatim");
  assert.equal(find(h, "evt_0026").priority, "pending");
  assert.match(h.warnings.join(), /original log text/);
});

test("invented numbers, names, quotes and sources fall back to the log's words after one repair", async () => {
  const quote = [{ sourceId: "evt_0023", quote: "cracked basin" }];
  const bad = {
    amount: item({ summary: "Charge SGD 900 for the basin in room 226.", evidence: quote }),
    name: item({ summary: "Room 226: approved by Priscilla.", evidence: quote }),
    quote: item({ summary: "Room 226 basin is cracked.", evidence: [{ sourceId: "evt_0023", quote: "manager approved the fee" }] }),
    day: item({ summary: "Room 226 basin will be fixed tomorrow.", evidence: quote }),
    source: item({ summary: "Room 226 basin is cracked.", evidence: [...quote, { sourceId: "evt_9999", quote: "x" }] }),
  };
  for (const [name, it] of Object.entries(bad)) {
    const { h, calls } = await run("2026-05-30", only(it));
    const got = find(h, "evt_0023");
    assert.equal(got.wording, "verbatim", name);
    assert.match(got.text, /No photos were taken/);
    assert.deepEqual(calls.slice(0, 2), ["draft", "repair"]);
  }
});

test("wording the audit rejects falls back to the log's words", async () => {
  const { h } = await run("2026-05-30", only(item({
    summary: "The damage fee for room 226 is approved.", evidence: [{ sourceId: "evt_0023", quote: "cracked basin" }],
  })), (s) => s.some((t) => t.includes("is approved")));
  assert.equal(find(h, "evt_0023").wording, "verbatim");
});

test("every ref resolves to its exact source text, and later entries never appear", async () => {
  const req = sample("2026-05-29");
  const { h } = await run("2026-05-29", only(leak));
  for (const ref of h.items.flatMap((i) => i.refs)) {
    const original = req.events.find((e) => e.id === ref)?.description;
    if (original !== undefined) assert.equal(h.sources[ref]!.text, original);
    else assert.ok(req.proseText.includes(h.sources[ref]!.text));
  }
  assert.ok(!h.sources.evt_0014 && !h.sources.evt_0019);
});

test("the deposit item carries the ambiguous checkout date", async () => {
  const { h } = await run("2026-05-30", only(item({
    summary: "Room 309 deposit of SGD 100 was never collected.", action: "Ask finance about the deposit before checkout.", priority: "act",
    evidence: [{ sourceId: "evt_0014", quote: "never collected" }, { sourceId: "evt_0007", quote: "Card declined" }],
  })));
  const got = find(h, "evt_0014");
  assert.equal(got.state, "still_open");
  assert.equal(got.wording, "model");
  assert.match(got.flags.join(), /30 May or 31 May/);
});

test('"6:00am" is accepted for a logged "6am", but another hour is not', async () => {
  const at = (time: string) => run("2026-05-30", only(item({
    summary: `A guest said breakfast was promised for ${time}.`, evidence: [{ sourceId: "evt_0015", quote: "promised 6am opening" }],
  })));
  assert.equal(find((await at("6:00am")).h, "evt_0015").wording, "model");
  assert.equal(find((await at("7:00am")).h, "evt_0015").wording, "verbatim");
});
