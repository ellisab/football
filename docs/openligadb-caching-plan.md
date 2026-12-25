# OpenLigaDB caching and refresh

## Live scores

- A visible live page checks each eligible league, season and matchday group every 45 seconds. Eligibility starts 30 minutes before kickoff. A completed match leaves the polling set. A started match already tracked by the client survives discovery omissions until the provider confirms the result.
- The initial render supplies successful check times by group. The browser skips a duplicate request only for a complete group checked less than five seconds ago. A check time describes snapshot assembly, not the age of the provider feed.
- The client sends sorted, distinct scope keys to GET `/api/live-scores`. Each request accepts one to three repeated `scope` parameters such as `scope=bl1:2026:10`. More groups use additional batches. Each result contains compact score fields or an independent error with an optional retry delay in seconds. A failed group leaves its last good score on screen.
- The batch and the existing single-group `/api/matchday` endpoint use `no-store`. Matchday, single-match and table provider fetches revalidate after 30 seconds. Next.js can return a cached result while revalidating. There is no additional CDN window on live scores.
- Hidden tabs make no scheduled requests. A pending fetch may complete. Returning to the tab resumes checks, respecting cooldowns. Manual refresh also respects provider cooldowns.

## Fixtures and tables

- `/api/live-scopes` shares successful discovery for five minutes at the CDN with 60 seconds of stale revalidation. Partial discovery retries sooner. The schedule covers the last six hours on a new visit, the next five fixtures and every game starting within 30 minutes. Only five upcoming games are shown.
- Live discovery and `/today` request 15-minute season schedules. The date view groups unfinished, imminent or started fixtures by Berlin date and competition and overlays just those matchdays. Season fetches otherwise default to 12 hours. League and group metadata use one day, current groups five minutes.
- The standings view checks every 45 seconds while a match is imminent, unresolved or recently completed, and when schedule data is missing. Quiet tables check at most ten minutes later or at the next pre-match window. A full nonempty schedule of finished fixtures from a past season switches to manual refresh. Nations League editions allow an extra year.
- The table endpoint includes timing metadata when requested with `schedule=1`. Only canonical, successful, nonempty archive responses in league, season, schedule order allow an hour of CDN caching. Live tables and errors remain uncached. Both single-resource APIs forward valid provider retry delays as `Retry-After`.
- The team directory caches a compact public list for 60 seconds across search terms. Match histories, scores, partial responses and personal favorites stay out of this projection. Team details still use the full data model.

## Verification

Run `pnpm test` and `pnpm run build`. The tests use simulated provider responses. For three simultaneous groups, expect 80 batch requests per continuously visible viewer-hour instead of 240 individual requests, excluding discovery, startup and manual refreshes. Provider lookups still occur per group.

Compare equivalent kickoff windows before and after release. Track CDN requests, function invocations, CPU time, memory, origin transfer, cache units, provider errors and p95 time from a provider update to the visible score. Check the first goal after revalidation, late kickoffs, simultaneous games, extra time, final scores and recovery after throttling. Roll back if score freshness or recovery worsens.
