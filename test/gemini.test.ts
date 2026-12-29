import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { gemini } from "../src/gemini.js";
import { quiet } from "./helpers.js";

const realFetch = globalThis.fetch;
const realKey = process.env.GEMINI_API_KEY;
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = realKey;
});

async function call(status: number, body: object) {
  let calls = 0;
  process.env.GEMINI_API_KEY = "test";
  globalThis.fetch = async () => { calls++; return Response.json(body, { status }); };
  const result: any = await gemini({ purpose: "t", system: "", input: "", schema: {}, deadline: Date.now() + 60_000 }, quiet).catch((e) => e);
  return { result, calls };
}
const output = (text: string) => [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text }] }];

test("reads the JSON from the model_output step", async () => {
  assert.deepEqual((await call(200, { status: "completed", steps: output('{"a":1}') })).result, { a: 1 });
});

test("a spent daily quota fails at once instead of retrying", async () => {
  const { result, calls } = await call(429, { error: { message: "Rate limit exceeded (limit: 20 requests per day on Free Tier)" } });
  assert.equal(result.code, "model_daily_quota");
  assert.equal(calls, 1);
});

test("a cut-off reply is a failure even if its text parses", async () => {
  assert.equal((await call(200, { status: "incomplete", steps: output("{}") })).result.code, "model_incomplete");
});
