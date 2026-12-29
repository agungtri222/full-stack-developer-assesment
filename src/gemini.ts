import { GenerationError } from "./errors.js";
import type { Log } from "./log.js";

export interface ModelRequest { purpose: string; system: string; input: string; schema: object; deadline: number }
export type Model = (req: ModelRequest, log: Log) => Promise<unknown>;

const URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const CALL_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3;

export const modelName = () => process.env.GEMINI_MODEL || "gemini-helium";
const thinking = () => process.env.GEMINI_THINKING || "minimal";

export const gemini: Model = async (req, log) => {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GenerationError("model_not_configured", "The handover generator is not configured.", 503);

  for (let attempt = 1; ; attempt++) {
    const started = Date.now();
    try {
      const { data, usage } = await callOnce(key, req);
      log("info", "model_call", { purpose: req.purpose, attempt, ms: Date.now() - started, model: modelName(), usage });
      return data;
    } catch (err) {
      const e = err instanceof CallError ? err : new CallError("network", String((err as Error)?.name ?? err), true);
      log("warn", "model_call_failed", { purpose: req.purpose, attempt, ms: Date.now() - started, model: modelName(), reason: e.reason, detail: e.message });
      if (!e.retryable || attempt >= MAX_ATTEMPTS || Date.now() + 2000 * attempt >= req.deadline) {
        throw new GenerationError(`model_${e.reason}`, "The handover could not be generated. Please try again.", e.reason === "timeout" ? 504 : 502);
      }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
};

class CallError extends Error {
  constructor(readonly reason: string, detail: string, readonly retryable: boolean) { super(detail); }
}

async function callOnce(key: string, req: ModelRequest) {
  // Never outlast the request: the caller must get an error, not a cut connection.
  const timeout = Math.max(1, Math.min(CALL_TIMEOUT_MS, req.deadline - Date.now()));
  let res: Response;
  try {
    res = await fetch(URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key, "Api-Revision": "2026-05-20" },
      body: JSON.stringify({
        model: modelName(),
        system_instruction: req.system,
        input: req.input,
        store: false,
        response_format: { type: "text", mime_type: "application/json", schema: req.schema },
        generation_config: { seed: 7, thinking_level: thinking(), max_output_tokens: 40_000 },
      }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    // A timeout is not retried: a second full wait would leave no time for the audit.
    if ((err as Error).name === "TimeoutError") throw new CallError("timeout", `no reply in ${timeout} ms`, false);
    throw err;
  }
  const raw = await res.text();
  // A spent daily quota will not come back within this request, so do not retry it.
  if (res.status === 429 && /per day/i.test(raw)) throw new CallError("daily_quota", raw.slice(0, 500), false);
  if (!res.ok) throw new CallError(`http_${res.status}`, raw.slice(0, 500), res.status === 429 || res.status >= 500);

  let body: any;
  try { body = JSON.parse(raw); } catch { throw new CallError("bad_response", "response was not JSON", true); }
  if (body.status !== "completed") {
    throw new CallError("incomplete", `status=${body.status} errors=${JSON.stringify(body.errors ?? []).slice(0, 300)}`, false);
  }
  const text = (Array.isArray(body.steps) ? body.steps : [])
    .filter((s: any) => s?.type === "model_output")
    .flatMap((s: any) => s.content ?? [])
    .filter((c: any) => c?.type === "text")
    .map((c: any) => c.text)
    .join("");
  try { return { data: JSON.parse(text) as unknown, usage: body.usage }; }
  catch { throw new CallError("bad_output", `output was not JSON (${text.length} chars)`, true); }
}
