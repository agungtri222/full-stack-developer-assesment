// All log and model text goes in through textContent, so HTML inside it is shown, never run.
const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

const STATES = {
  new_tonight: "New tonight",
  still_open: "Still open from earlier",
  newly_resolved: "Resolved overnight",
  resolved_earlier: "Resolved earlier",
};
const GROUPS = [
  ["act", "Act on first", "Nothing marked urgent."],
  ["pending", "Pending", "Nothing pending."],
  ["fyi", "For information", "Nothing to note."],
];

let current = null; // the request in flight, so an older reply cannot overwrite a newer one
let retry = null;

function showError(message, onRetry) {
  $("status").textContent = "";
  $("error-text").textContent = message;
  $("error").hidden = false;
  retry = onRetry;
}

async function loadSample() {
  $("submit").disabled = true;
  $("error").hidden = true;
  $("status").textContent = "Loading log data…";
  try {
    const [events, prose] = await Promise.all(["/data/events.json", "/data/night-logs.md"].map(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      return res.text();
    }));
    $("events").value = events;
    $("prose").value = prose;
    $("hotel").textContent = JSON.parse(events).hotel.name;
    $("status").textContent = "";
    $("submit").disabled = false;
  } catch {
    showError("The log data could not be loaded.", loadSample);
  }
}

async function generate() {
  current?.abort();
  const controller = (current = new AbortController());
  const morningDate = $("morning").value;
  $("error").hidden = true;
  $("result").replaceChildren();

  let feed;
  try {
    feed = JSON.parse($("events").value);
  } catch {
    showError("The structured events are not valid JSON. Correct them under “Log data used”.", generate);
    return;
  }

  $("submit").disabled = true;
  $("status").textContent = `Preparing the handover for ${morningDate}. This can take a minute or two…`;
  try {
    const res = await fetch("/handover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hotel: feed?.hotel, events: feed?.events, proseText: $("prose").value, morningDate }),
      signal: controller.signal,
    });
    const body = await res.json().catch(() => null);
    if (controller !== current) return;
    if (!res.ok || !Array.isArray(body?.items)) {
      const details = body?.error?.details?.join("; ");
      const id = body?.requestId ? ` (reference ${body.requestId})` : "";
      showError(`No handover was produced. ${body?.error?.message ?? `The server replied with ${res.status}.`}${details ? ` ${details}.` : ""}${id}`, generate);
      return;
    }
    $("status").textContent = "";
    render(body);
  } catch (err) {
    if (err.name === "AbortError" || controller !== current) return;
    showError("No handover was produced. The server could not be reached.", generate);
  } finally {
    if (controller === current) $("submit").disabled = false;
  }
}

function render(h) {
  const out = $("result");
  $("hotel").textContent = h.hotel.name;
  const title = el("h2", null, `Morning of ${h.morningDate}`);
  title.tabIndex = -1;
  out.append(title, el("p", "muted", `Covers the shift ending ${h.shift.to} and everything still open before it.`));

  if (h.warnings.length) {
    const list = el("ul", "warnings");
    for (const w of h.warnings) list.append(el("li", null, w));
    out.append(list);
  }
  if (h.items.length) {
    const current = h.items.filter((i) => i.state !== "resolved_earlier");
    for (const [priority, label, empty] of GROUPS) {
      const items = current.filter((i) => i.priority === priority);
      const section = el("section", priority);
      section.append(el("h2", null, `${label} (${items.length})`));
      if (!items.length) section.append(el("p", "muted", empty));
      for (const item of items) section.append(renderItem(item, h.sources));
      out.append(section);
    }
    const earlier = h.items.filter((i) => i.state === "resolved_earlier");
    if (earlier.length) {
      const box = el("details");
      box.append(el("summary", null, `Closed on earlier nights (${earlier.length})`));
      for (const item of earlier) box.append(renderItem(item, h.sources));
      out.append(box);
    }
  }
  if (h.omitted?.length) {
    const box = el("details");
    box.append(el("summary", null, `Log text left out (${h.omitted.length})`));
    for (const o of h.omitted) {
      const row = el("div", "source");
      row.append(el("p", "muted", o.reason), el("blockquote", null, o.text));
      box.append(row);
    }
    out.append(box);
  }
  title.focus();
}

function renderItem(item, sources) {
  const card = el("article", "item");
  card.append(el("p", "lead", item.action || item.summary));
  if (item.action) card.append(el("p", null, item.summary));
  card.append(el("p", "state", STATES[item.state] ?? item.state));
  if (item.flags.length) {
    const flags = el("ul", "flags");
    for (const f of item.flags) flags.append(el("li", null, f));
    card.append(flags);
  }
  const details = el("details");
  details.append(el("summary", null, `Show source (${item.refs.length})`));
  for (const ref of item.refs) {
    const s = sources[ref];
    const row = el("div", "source");
    const meta = [ref, s.loggedAt ?? (s.shiftMorning ? `Free-text log, night ending ${s.shiftMorning}` : "Free-text log, no date"),
      s.room && `room ${s.room}`, s.guest, s.status && `logged as ${s.status}`];
    row.append(el("p", "muted", meta.filter(Boolean).join(" · ")));
    const quote = el("blockquote");
    highlight(quote, s.text || "(no description recorded)", item.evidence.find((e) => e.sourceId === ref)?.quote);
    row.append(quote);
    details.append(row);
  }
  card.append(details);
  return card;
}

function highlight(node, text, quote) {
  const at = quote ? text.indexOf(quote) : -1;
  if (at < 0) return void node.append(text);
  node.append(text.slice(0, at), el("mark", null, quote), text.slice(at + quote.length));
}

$("form").addEventListener("submit", (e) => { e.preventDefault(); generate(); });
$("retry").addEventListener("click", () => retry?.());
loadSample();
