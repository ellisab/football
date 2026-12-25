import {
  getCurrentSeasonYear,
  getDataShortcutForLeague,
  type LeagueKey,
} from "@footballleagues/core/leagues";
import { getMatchKickoffTimestamp } from "@footballleagues/core/matches";
import {
  type ApiMatch,
  getAllMatches,
  OPENLIGADB_CACHE_SECONDS,
} from "@footballleagues/core/openligadb";
import { REFRESH_INTERVAL_MS } from "@/features/football/refresh/visible-refresh";

export type StandingsPlan = {
  checkedAt: number;
  mode: "active" | "idle" | "archive";
  nextCheck: number | null;
};

const IDLE_MS = 10 * 60_000;
export function planStandings(
  matches: ApiMatch[],
  league: LeagueKey,
  season: number,
  checkedAt: number,
): StandingsPlan {
  const active = {
    checkedAt,
    mode: "active" as const,
    nextCheck: checkedAt + REFRESH_INTERVAL_MS,
  };
  if (!matches.length) return active;
  let wakeAt = Number.POSITIVE_INFINITY;
  for (const match of matches) {
    const kickoff = getMatchKickoffTimestamp(match);
    if (kickoff === null) return active;
    if (match.matchIsFinished === true) {
      // Give a just-finished game time to settle in the provider's table.
      if (checkedAt - kickoff < 3 * 60 * 60_000) return active;
      continue;
    }
    wakeAt = Math.min(wakeAt, kickoff - 30 * 60_000);
  }
  if (wakeAt <= checkedAt) return active;
  const lastSeasonYear = season + (league === "nla" ? 1 : 0);
  if (
    !Number.isFinite(wakeAt) &&
    lastSeasonYear < getCurrentSeasonYear(new Date(checkedAt))
  ) {
    return { checkedAt, mode: "archive", nextCheck: null };
  }
  return {
    checkedAt,
    mode: "idle",
    nextCheck: Math.min(checkedAt + IDLE_MS, wakeAt),
  };
}
export async function loadStandingsPlan(
  league: LeagueKey,
  season: number,
  checkedAt: number,
  shortcut = getDataShortcutForLeague(league),
) {
  try {
    const matches = await getAllMatches(shortcut, season, {
      next: { revalidate: OPENLIGADB_CACHE_SECONDS.liveSchedule },
      signal: AbortSignal.timeout(2500),
    });
    return planStandings(matches, league, season, checkedAt);
  } catch {
    return planStandings([], league, season, checkedAt);
  }
}
