import { isLeagueKey } from "@footballleagues/core/leagues";
import { retryDeadline } from "@/features/football/refresh/retry-after";
import {
  getScopeKey,
  type LiveMatchScope,
  type MatchdayPollingPayload,
  parseMatchdayPollingPayload,
} from "./live-polling";

export const MAX_SCOPES = 3;
export const parseScopeKeys = (keys: string[]) => {
  if (!keys.length || keys.length > MAX_SCOPES) return;
  const scopes = new Map<string, LiveMatchScope>();
  for (const key of keys) {
    const [league, year, group] = key.split(":");
    if (
      !isLeagueKey(league) ||
      !/^\d{4}$/.test(year) ||
      !/^([1-9]\d{0,3})$/.test(group)
    )
      return;
    const scope = { league, season: Number(year), group: Number(group) };
    if (getScopeKey(scope) !== key) return;
    scopes.set(key, scope);
  }
  return [...scopes.values()];
};
export function scoreBatches(scopes: LiveMatchScope[]) {
  const byKey = new Map(scopes.map((scope) => [getScopeKey(scope), scope]));
  const keys = [...byKey.keys()].sort();
  const batches: LiveMatchScope[][] = [];
  for (let i = 0; i < keys.length; i += MAX_SCOPES)
    batches.push(keys.slice(i, i + MAX_SCOPES).map((key) => byKey.get(key)!));
  return batches;
}

type ScoreResult = {
  scope: LiveMatchScope;
  payload?: MatchdayPollingPayload;
  retryAt?: number;
};
export async function fetchScores(
  scopes: LiveMatchScope[],
  signal: AbortSignal,
): Promise<ScoreResult[]> {
  const batches = scoreBatches(scopes);
  return (
    await Promise.all(
      batches.map(async (batch) => {
        const query = new URLSearchParams();
        for (const scope of batch) query.append("scope", getScopeKey(scope));
        try {
          const response = await fetch(`/api/live-scores?${query}`, {
            headers: { Accept: "application/json" },
            signal,
          });
          if (!response.ok) {
            const retryAt = retryDeadline(response.headers.get("retry-after"));
            return batch.map((scope) => ({ scope, retryAt }));
          }
          const results = await response.json();
          return batch.map((scope) => {
            const entry = results?.[getScopeKey(scope)];
            const payload = parseMatchdayPollingPayload(entry, scope);
            return {
              scope,
              payload,
              retryAt: payload ? undefined : retryDeadline(entry?.retryAfter),
            };
          });
        } catch {
          return batch.map((scope) => ({ scope }));
        }
      }),
    )
  ).flat();
}
