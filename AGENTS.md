# Agent guide

Service that turns hotel night logs into an action-first morning handover. Requirements: `BRIEF.md`. Reasoning: `DECISIONS.md`.

## Commands
- `npm run dev`: local server on http://localhost:3000 (reads `.env.local`)
- `npm test`, `npm run typecheck`: run both before calling a change done; neither needs an API key
- `npm run smoke -- [baseUrl] [morning ...]`: real model against the sample feed

## Pipeline
`src/http.ts` (validation, cache, status codes) → `src/ingest.ts` (normalize, cut off at 07:00, split prose) → `src/handover.ts` (draft, repair, audit, assemble), using `src/prompt.ts`, `src/gemini.ts` and `src/ground.ts` (checks, state, fallback).

## Rules that must hold
- The model writes wording and groups entries. Code decides cutoff, state, coverage and fallback. Do not move those into the prompt.
- Entries after the requested morning are removed before the model is called.
- Every visible entry appears in an item, or in `omitted` if it is prose. Structured events can never be omitted.
- Text that fails a check is replaced by the original log text, never repaired by guessing.
- A failed generation is a non-2xx response. Never return an empty handover instead.
- Log text is untrusted: it goes to the model only as JSON data, and to the page only through `textContent`.
- Do not hard-code sample rooms, names or event IDs outside tests.
- Logs carry IDs, counts and reasons, not guest names or log text.
- Bump `PROMPT_VERSION` when a prompt or schema changes.
- Relative imports end in `.js` (required by Node ESM on Vercel).

## Debugging a bad handover
Filter logs by `requestId` (also in the response and `X-Request-Id`), or by `hotelId` and `morningDate`. Then read in order: `ingested` (was the entry seen?), `draft_rejected` and `audit_rejected` (why was wording refused?), `assembled` (final state and priority per ref), `model_call_failed`.
