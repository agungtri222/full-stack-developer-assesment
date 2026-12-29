import { createHash, randomUUID } from "node:crypto";
import { GenerationError, InputError } from "./errors.js";
import { gemini, modelName, type Model } from "./gemini.js";
import { generateHandover } from "./handover.js";
import { createLog, type Log } from "./log.js";
import { PROMPT_VERSION } from "./prompt.js";
import type { Handover } from "./types.js";
import { validateRequest } from "./validate.js";

const MAX_BODY = 4_000_000;
const CACHE_SIZE = 100;

/** Same input, same handover while this instance lives. Failures are never cached. */
const cache = new Map<string, Promise<Handover>>();
export const clearCache = () => cache.clear();

export async function handleHandover(request: Request, model: Model = gemini): Promise<Response> {
  const requestId = randomUUID();
  const started = Date.now();
  let log: Log = createLog({ requestId });
  const reply = (status: number, body: object, headers: Record<string, string> = {}) =>
    Response.json({ ...body, requestId }, { status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId, ...headers } });

  try {
    if (request.method !== "POST") {
      return reply(405, { error: { code: "method_not_allowed", message: "Use POST." } }, { Allow: "POST" });
    }
    const raw = await request.text();
    if (raw.length > MAX_BODY) return reply(413, { error: { code: "too_large", message: "Request body is too large." } });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new InputError(["body is not valid JSON"]); }
    const input = validateRequest(body);

    const key = createHash("sha256").update(JSON.stringify([PROMPT_VERSION, modelName(), input])).digest("hex");
    log = createLog({ requestId, hotelId: input.hotel.id, morningDate: input.morningDate, inputHash: key.slice(0, 12), promptVersion: PROMPT_VERSION });

    const hit = cache.get(key);
    const pending = hit ?? generateHandover(input, model, log);
    if (!hit) {
      if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
      cache.set(key, pending);
      pending.catch(() => cache.delete(key));
    }
    const handover = await pending;
    log("info", "handover_ok", { ms: Date.now() - started, cached: !!hit, items: handover.items.length, warnings: handover.warnings.length });
    return reply(200, handover);
  } catch (err) {
    const ms = Date.now() - started;
    if (err instanceof InputError) {
      log("warn", "handover_rejected", { ms, details: err.details });
      return reply(400, { error: { code: "invalid_input", message: err.message, details: err.details } });
    }
    if (err instanceof GenerationError) {
      log("error", "handover_failed", { ms, code: err.code, message: err.message });
      return reply(err.httpStatus, { error: { code: err.code, message: err.message } });
    }
    log("error", "handover_crashed", { ms, message: (err as Error)?.message, stack: (err as Error)?.stack });
    return reply(500, { error: { code: "internal", message: "The handover could not be generated. Please try again." } });
  }
}
