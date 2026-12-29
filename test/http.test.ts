import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { GenerationError } from "../src/errors.js";
import type { Model } from "../src/gemini.js";
import { clearCache, handleHandover } from "../src/http.js";
import { fakeModel, sample } from "./helpers.js";

beforeEach(clearCache);
const post = (body: unknown, model: Model = fakeModel({ items: [], ignored: [] }).model) =>
  handleHandover(new Request("http://x/handover", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), model);

test("an empty feed warns and never calls the model", async () => {
  const fake = fakeModel({ items: [], ignored: [] });
  const res = await post({ ...sample("2026-05-30"), events: [], proseText: "" }, fake.model);
  const body: any = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual([body.items, body.sources, body.warnings], [[], {}, ["No input received; verify the feed."]]);
  assert.equal(fake.calls.length, 0);
});

test("bad input gets a 400", async () => {
  const ok = sample("2026-05-30");
  const withEvent = (over: object) => ({ ...ok, events: [{ ...ok.events[0], ...over }] });
  const cases: Record<string, unknown> = {
    malformed: "{", array: [], "impossible date": { ...ok, morningDate: "2026-02-30" }, "events type": { ...ok, events: {} },
    "prose type": { ...ok, proseText: null }, timezone: { ...ok, hotel: { ...ok.hotel, timezone: "Singapore" } },
    "bad timestamp": withEvent({ timestamp: "2026-05-32T00:00:00+08:00" }), "no offset": withEvent({ timestamp: "2026-05-30T00:00:00" }),
    "numeric room": withEvent({ room: 204 }), "missing description": withEvent({ description: undefined }),
  };
  for (const [name, body] of Object.entries(cases)) assert.equal((await post(body)).status, 400, name);
});

test("a generation failure is an error, is not cached, and can be retried", async () => {
  const res = await post(sample("2026-05-30"), async () => { throw new GenerationError("model_http_500", "failed"); });
  const body: any = await res.json();
  assert.equal(res.status, 502);
  assert.equal(body.items, undefined);
  assert.equal((await post(sample("2026-05-30"), async () => ({ nonsense: true }))).status, 502);
  assert.equal((await post(sample("2026-05-30"))).status, 200);
});

test("repeating a request reuses the first result", async () => {
  const fake = fakeModel({ items: [], ignored: [] });
  const strip = async (r: Response) => ({ ...(await r.json() as object), requestId: "" });
  const first = await strip(await post(sample("2026-05-30"), fake.model));
  const count = fake.calls.length;
  assert.deepEqual(await strip(await post(sample("2026-05-30"), fake.model)), first);
  assert.equal(fake.calls.length, count);
});
