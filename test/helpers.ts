import { readFileSync } from "node:fs";
import type { Model } from "../src/gemini.js";
import type { Draft, DraftItem, HandoverRequest } from "../src/types.js";

const feed = JSON.parse(readFileSync("data/events.json", "utf8"));
const proseText = readFileSync("data/night-logs.md", "utf8");

export const sample = (morningDate: string): HandoverRequest => structuredClone({ hotel: feed.hotel, events: feed.events, proseText, morningDate });
export const quiet = () => {};

export const item = (over: Partial<DraftItem> & Pick<DraftItem, "evidence" | "summary">): DraftItem =>
  ({ action: "", outcome: "open", resolvedBy: "", priority: "pending", flags: [], ...over });

/** Hand-written stand-in for Gemini. It tests our handling of model output, not the model's quality. */
export function fakeModel(draft: Draft | ((input: any) => Draft), reject: (statements: string[]) => boolean = () => false) {
  const calls: string[] = [];
  const model: Model = async (req) => {
    calls.push(req.purpose);
    const input = JSON.parse(req.input);
    if (req.purpose !== "audit") return structuredClone(typeof draft === "function" ? draft(input) : draft);
    return { verdicts: input.items.map((i: any) => ({ index: i.index, supported: !reject(i.statements), reason: "" })) };
  };
  return { model, calls };
}
