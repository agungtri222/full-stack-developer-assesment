# Full Stack Engineer Technical Assessment

Build a reliable night-shift handover service from structured events and free-text hotel logs.
Include a simple browser view to select a morning and inspect the evidence behind each item.

Start with [BRIEF.md](BRIEF.md). Allow about two hours of focused work.

The sample inputs are:

- [data/events.json](data/events.json) — structured front-desk events.
- [data/night-logs.md](data/night-logs.md) — the relief staff's free-text night log.

Send the deliverables listed in the brief to **hr@vouch-technologies.com**.
If you received an invitation, follow any additional instructions in that email.

## Live

- Browser view: https://night-shift-handover-pied.vercel.app
- API: `POST https://night-shift-handover-pied.vercel.app/handover`

It runs on Gemini's free tier, which allows only a few new handovers a day. When the quota is spent, the API returns `502` with code `model_daily_quota`.

## Running it

Needs Node 22 or later and a [Gemini API key](https://aistudio.google.com/apikey).

```sh
npm install
cp .env.example .env.local   # then set GEMINI_API_KEY in .env.local
npm run dev                  # http://localhost:3000
npm test && npm run typecheck
npm run smoke                # 29 and 30 May with the real model
```

Request a handover with `curl` (needs `jq`). It takes one to two minutes:

```sh
jq -n --slurpfile e data/events.json --rawfile p data/night-logs.md \
  '{hotel: $e[0].hotel, events: $e[0].events, proseText: $p, morningDate: "2026-05-30"}' |
  curl -sS -X POST https://night-shift-handover-pied.vercel.app/handover -H 'Content-Type: application/json' --data-binary @-
```

To deploy, import the repo in Vercel (or run `npx vercel --prod`) and set `GEMINI_API_KEY` in the project's environment variables.

Design notes are in [DECISIONS.md](DECISIONS.md); the guide for contributors and AI agents is [AGENTS.md](AGENTS.md).
