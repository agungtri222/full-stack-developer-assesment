// Runs the real service against the sample feed: node scripts/smoke.mjs [baseUrl] [morning ...]
import { readFileSync } from "node:fs";
const [base = "http://localhost:3000", ...mornings] = process.argv.slice(2);
const { hotel, events } = JSON.parse(readFileSync("data/events.json", "utf8"));
const proseText = readFileSync("data/night-logs.md", "utf8");
for (const morningDate of mornings.length ? mornings : ["2026-05-29", "2026-05-30"]) {
  const started = Date.now();
  const res = await fetch(`${base}/handover`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hotel, events, proseText, morningDate }) });
  const body = await res.json();
  console.log(`\n=== ${morningDate}: HTTP ${res.status} in ${Date.now() - started} ms`);
  if (!res.ok) { console.log(body); process.exitCode = 1; continue; }
  for (const w of body.warnings) console.log(`WARNING ${w}`);
  for (const i of body.items) {
    console.log(`[${i.priority}] [${i.state}]${i.wording === "verbatim" ? " [verbatim]" : ""} ${i.text}\n    refs: ${i.refs.join(", ")}`);
    for (const f of i.flags) console.log(`    flag: ${f}`);
  }
}
