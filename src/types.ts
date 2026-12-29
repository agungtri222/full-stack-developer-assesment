export interface Hotel { id: string; name: string; timezone: string }

export interface EventInput {
  id: string;
  timestamp: string;
  type: string;
  room?: string | null;
  guest?: string | null;
  description: string;
  status: string;
}

export interface HandoverRequest {
  hotel: Hotel;
  events: EventInput[];
  proseText: string;
  morningDate: string;
}

/** One normalized log entry, whichever format it came from. */
export interface LogRecord {
  id: string;
  kind: "event" | "prose";
  /** Original description or verbatim prose excerpt. Never edited. */
  text: string;
  /** Morning (YYYY-MM-DD) whose handover first covers this entry; null if a prose log has no usable date. */
  shiftMorning: string | null;
  /** Hotel-local "YYYY-MM-DD HH:MM"; null for prose, which carries no per-entry time. */
  localTime: string | null;
  sortKey: number;
  type: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
}

export type Priority = "act" | "pending" | "fyi";
export type State = "still_open" | "newly_resolved" | "new_tonight" | "resolved_earlier";
export type Outcome = "open" | "resolved" | "info";

export interface Evidence { sourceId: string; quote: string }

export interface DraftItem {
  summary: string;
  action: string;
  priority: Priority;
  outcome: Outcome;
  resolvedBy: string;
  evidence: Evidence[];
  flags: string[];
}

export interface Draft { items: DraftItem[]; ignored: { sourceId: string; reason: string }[] }

export interface HandoverItem {
  text: string;
  summary: string;
  action: string | null;
  priority: Priority;
  state: State;
  refs: string[];
  evidence: Evidence[];
  flags: string[];
  /** "model": worded by the model and verified. "verbatim": original log text, used when wording failed a check. */
  wording: "model" | "verbatim";
}

export interface HandoverSource {
  text: string;
  kind: "event" | "prose";
  loggedAt: string | null;
  shiftMorning: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
}

export interface Handover {
  morningDate: string;
  hotel: { id: string; name: string };
  shift: { from: string; to: string };
  items: HandoverItem[];
  sources: Record<string, HandoverSource>;
  warnings: string[];
  /** Prose passages left out on purpose, so nothing disappears silently. */
  omitted: { text: string; reason: string }[];
  requestId?: string;
}
