export type Log = (level: "info" | "warn" | "error", event: string, fields?: Record<string, unknown>) => void;

/** One JSON object per line. Never pass guest names or log text here; IDs are enough to find them. */
export function createLog(base: Record<string, unknown>): Log {
  return (level, event, fields = {}) => {
    const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...base, ...fields });
    if (level === "error") console.error(line);
    else console.log(line);
  };
}
