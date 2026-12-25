import { mapSettledWithConcurrency } from "@footballleagues/core/async";
import { createHomeState } from "@footballleagues/core/home";
import {
  buildLeagueEntriesByGroup,
  getCurrentSeasonYear,
  getDataShortcutForLeague,
  LEAGUE_GROUPS,
  pickLeagueEntryForSeason,
  resolveSeasonsFromLeagues,
} from "@footballleagues/core/leagues";
import {
  getMatchKickoffTimestamp,
  isMatchOnBerlinDate,
  parseBerlinDateQuery,
} from "@footballleagues/core/matches";
import {
  type ApiLeague,
  type ApiMatch,
  getAllMatches,
  getAvailableLeagues,
  getMatchdayResults,
  OPENLIGADB_CACHE_SECONDS,
} from "@footballleagues/core/openligadb";
import { getTodayCompetitionMatches } from "@/features/football/view-utils";
import {
  createWebHomeViewModel,
  type WebHomeViewModel,
} from "@/features/home/presenter/home-view-model";
import { isOlderUpdate } from "@/features/live/components/live-polling";

type ScheduleSource = {
  getAvailableLeagues: typeof getAvailableLeagues;
  getAllMatches: typeof getAllMatches;
  getMatchdayResults?: typeof getMatchdayResults;
};

export const getTodayPageData = async (
  dateKey: string,
  source: ScheduleSource = {
    getAvailableLeagues,
    getAllMatches,
    getMatchdayResults,
  },
  now = Date.now(),
) => {
  if (!parseBerlinDateQuery(dateKey))
    throw new RangeError("Invalid schedule date");
  const date = new Date(`${dateKey}T12:00:00Z`);
  const season = getCurrentSeasonYear(date);
  let leagues: ApiLeague[] = [];
  try {
    leagues = await source.getAvailableLeagues();
  } catch {
    // Canonical feeds still work when discovery is temporarily unavailable.
  }
  const entries = buildLeagueEntriesByGroup(leagues);
  const requests = LEAGUE_GROUPS.map(({ key: league }) => {
    const available = entries.get(league) ?? [];
    // Nations League editions span two years; domestic seasons start annually.
    const resolvedSeason =
      league === "nla"
        ? (resolveSeasonsFromLeagues(available).find(
            (year) => year <= season && year >= season - 1,
          ) ?? season)
        : season;
    const shortcut =
      pickLeagueEntryForSeason(available, resolvedSeason)?.leagueShortcut ??
      getDataShortcutForLeague(league);
    return { league, season: resolvedSeason, shortcut };
  });
  const leagueOptions = requests.map(({ league, season }) => ({
    shortcut: league,
    label: LEAGUE_GROUPS.find(({ key }) => key === league)!.label,
    seasons: [season],
  }));
  const results = await mapSettledWithConcurrency(
    requests,
    (request) =>
      source.getAllMatches(request.shortcut, request.season, {
        signal: AbortSignal.timeout(6000),
        next: { revalidate: OPENLIGADB_CACHE_SECONDS.liveSchedule },
      }),
    { concurrency: 3 },
  );
  // Index only the requested Berlin date. Never put this combined view in a second cache.
  const day = results.map((result) =>
    result.status === "fulfilled"
      ? result.value.filter((match) => isMatchOnBerlinDate(match, dateKey))
      : [],
  );
  const groups = day.flatMap((matches, index) => {
    const active = new Set<number>();
    for (const match of matches) {
      const kickoff = getMatchKickoffTimestamp(match);
      const group = match.group?.groupOrderID;
      if (
        !match.matchIsFinished &&
        kickoff !== null &&
        kickoff <= now + 30 * 60_000 &&
        group &&
        Number.isSafeInteger(group) &&
        group > 0
      )
        active.add(group);
    }
    return [...active].map((group) => ({ index, group }));
  });
  const load = source.getMatchdayResults;
  const overlays = load
    ? await mapSettledWithConcurrency(
        groups,
        ({ index, group }) => {
          const { shortcut, season } = requests[index];
          return load(shortcut, season, group, {
            next: { revalidate: OPENLIGADB_CACHE_SECONDS.liveMatchday },
            signal: AbortSignal.timeout(6000),
          });
        },
        { concurrency: 3 },
      )
    : [];
  let delayed = false;
  for (const outcome of overlays) {
    if (outcome.status === "rejected" || !Array.isArray(outcome.value)) {
      delayed = true;
      continue;
    }
    const { index, group } = outcome.input;
    const updated = new Map<number, ApiMatch>();
    for (const match of outcome.value)
      if (match.matchID && (match.group?.groupOrderID ?? group) === group)
        updated.set(match.matchID, match);
    day[index] = day[index]
      .map((match) => {
        if (match.group?.groupOrderID !== group || !match.matchID) return match;
        const fresh = updated.get(match.matchID);
        if (!fresh || isOlderUpdate(match, fresh)) {
          if (!match.matchIsFinished) delayed = true;
          return match;
        }
        return { ...match, ...fresh };
      })
      .filter((match) => isMatchOnBerlinDate(match, dateKey));
  }
  const competitions = results.map((result, index) => {
    const matches = day[index];
    return createWebHomeViewModel(
      createHomeState({
        resolvedLeague: result.input.league,
        resolvedSeason: result.input.season,
        leagueOptions,
        currentRound: { matches },
        nextRound: { matches: [] },
        hasTable: false,
        bracketMatches: [],
        table: [],
        errorKeys: result.status === "rejected" ? ["matchday"] : [],
      }),
    );
  });
  const failed = results.filter((result) => result.status === "rejected");
  const data: WebHomeViewModel = {
    ...competitions[0],
    competitions,
    isOverview: true,
    visibleErrors: failed.length
      ? [
          failed.length === requests.length
            ? "Der Spielplan konnte gerade nicht geladen werden. Bitte versuche es erneut."
            : "Spielpläne einzelner Wettbewerbe sind gerade nicht verfügbar. Die Liste ist möglicherweise unvollständig.",
        ]
      : [],
  };
  if (delayed)
    data.visibleErrors.push(
      "Einige Live-Spielstände sind gerade nicht verfügbar.",
    );
  return { data, matches: getTodayCompetitionMatches({ competitions, date }) };
};
