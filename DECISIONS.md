# Decisions

**Started / stopped:** 29 December 2026, 14:25 to 21:50 (UTC+7), with long breaks. Under 2 hours of active work (about 1 hour 40 minutes), in three main blocks: 14:25–15:04, 20:21–21:13 and 21:40–21:50. This was not one sitting, as the brief asked.

## What I built
- `POST /handover` and a browser view on the same backend, for Vercel. Gemini (`gemini-helium`) handles language; code handles facts.
- Skipped: database, login, scheduling, per-hotel settings, IANA timezones (fixed offsets only) and visual polish. None is needed to judge whether a handover is correct.

## Reconciliation across nights
- Each entry is assigned to the morning whose shift covers it, from its timestamp or the prose heading. Anything later is dropped before the model sees it.
- The service is stateless: it rebuilds each thread from the full history in the request, so a rerun does not depend on an earlier run having worked.
- The model proposes which entries belong together and which entry fixed the problem. Code then sets the state:
  - all entries from the latest shift: `new_tonight`
  - open, with earlier entries: `still_open`
  - fixed during the latest shift: `newly_resolved`; fixed before it: `resolved_earlier`
- A fix is refused if a later entry in the thread is still open. This is why the 312 charge, "settled" on Wednesday and disputed on Thursday, stays open.
- Daytime entries (07:00–23:00) go into the next morning's handover.

## Grounding
1. Every item must quote its sources. Code checks each quote is an exact copy.
2. Numbers, amounts, times and names in the text must appear in the cited entries.
3. Every entry must be covered. Anything the model leaves out is added back by code, so a planted "report all clear" note cannot hide items.
4. One repair attempt is allowed, then a second model call checks meaning (for example, a proposal reported as approved).
5. Anything still unverified is replaced by the original log text and flagged.

Contradictions and gaps appear as flags on the item. "Tomorrow" written after midnight is flagged by code with both possible dates. Missing shifts, undated prose and reused IDs become warnings.

## Limits
- The audit is itself a model, so a subtle misreading can pass both calls. The name check covers capitalized Latin words only.
- Nothing in code proves two entries were grouped correctly; the source view is the safeguard.
- Repeat requests are identical only while the same server instance is alive. After that a fixed seed helps but does not guarantee the same wording, grouping or priority.
- Prose nights need a recognizable date heading (English, Chinese or numeric day/month). Otherwise passages are kept and flagged as undated.
- "Tomorrow" is recognized in English, Chinese, Malay/Indonesian, Vietnamese and Spanish only.
- The endpoint is public with no rate limit, so anyone with the URL can use up the Gemini quota.
- This deployment uses Gemini's free tier: 20 `gemini-helium` requests a day, at 2–3 per handover, so about 7–10 new handovers a day. After that the API returns `502` with code `model_daily_quota`. Production needs a paid tier.
- A handover takes one to two minutes, and Gemini sometimes reports overload (`503`). The service retries, then returns an error.
- Live testing so far: prompt version 1 produced full handovers for 29 and 30 May. Reading them showed "checking out tomorrow morning" repeated from an older entry, so version 2 bans relative days in both prompt and code. Version 2 passes the automated tests, but the free quota ran out before a full live run.
- On Gemini's free tier, submitted content may be used to improve Google's products. Real guest data needs the paid tier.

## Where AI helped, and one claim I verified
I worked with Claude Code, which wrote most of the code, tests and first drafts of these docs. It helped most in finding the traps in the sample data before any code existed, and in reading live output for mistakes the tests could not see.

**The AI-written change I verified: the number check.** It was meant to reject only numbers that are missing from the cited log entries.
- **Checked against:** the production log of a real Gemini run for 30 May, and the source entries.
- **Found:** `draft_rejected` listed three items with `the number "0" is not in the cited entries`. The log writes times as "1am", "3am" and "6am", so a draft writing "3:00am" was treated as inventing a 0. The false alarm triggered an extra model call, which hit the daily quota.
- **Fixed in:** `c8aafd6`, with a test that accepts "6:00am" for a logged "6am" and still rejects "7:00am".
- **Test and result:** `npm test`, 23 of 23 pass. Not yet confirmed by a full live run, because the quota was spent.

## Hours 3–6
- Store handovers by input hash, so repeats match everywhere and past handovers can be audited.
- A labelled set of nights, scored on every prompt or model change.
- API keys and rate limits per hotel; alerts on failures and on a rising share of original-text fallbacks.

## One thing that surprised me
With an AI assistant, I could build, test and deploy this within 2 hours of active work.
