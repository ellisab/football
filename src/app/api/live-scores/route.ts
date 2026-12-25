import { mapSettledWithConcurrency } from "@footballleagues/core/async";
import { getMatchdaySnapshot } from "@footballleagues/core/home";
import type { ApiMatch } from "@footballleagues/core/openligadb";
import { type NextRequest, NextResponse } from "next/server";
import { retrySeconds } from "@/features/football/refresh/retry-after";
import { getScopeKey } from "@/features/live/components/live-polling";
import { parseScopeKeys } from "@/features/live/components/score-batch";

const headers = { "Cache-Control": "no-store, max-age=0" };
function scoreUpdate(match: ApiMatch) {
  const {
    matchID,
    matchDateTime,
    matchDateTimeUTC,
    lastUpdateDateTime,
    matchIsFinished,
  } = match;
  return {
    matchID,
    matchDateTime,
    matchDateTimeUTC,
    lastUpdateDateTime,
    matchIsFinished,
    matchResults: (match.matchResults ?? []).map(
      ({ pointsTeam1, pointsTeam2, resultOrderID, resultTypeID }) => ({
        pointsTeam1,
        pointsTeam2,
        resultOrderID,
        resultTypeID,
      }),
    ),
    goals: (match.goals ?? []).map(({ scoreTeam1, scoreTeam2 }) => ({
      scoreTeam1,
      scoreTeam2,
    })),
  };
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const scopes = parseScopeKeys(query.getAll("scope"));
  if (!scopes || [...query.keys()].some((key) => key !== "scope"))
    return NextResponse.json(
      { error: "Invalid matchdays." },
      { status: 400, headers },
    );
  const results = await mapSettledWithConcurrency(
    scopes,
    async (scope) => {
      const snapshot = await getMatchdaySnapshot({
        ...scope,
        season: String(scope.season),
      });
      if (
        snapshot.resolvedSeason !== scope.season ||
        snapshot.resolvedLeague !== scope.league ||
        snapshot.group.groupOrderID !== scope.group
      )
        throw new Error("Unresolved matchday");
      return {
        compact: true,
        checkedAt: snapshot.checkedAt,
        resolvedLeague: scope.league,
        resolvedSeason: scope.season,
        group: { groupOrderID: scope.group },
        matches: snapshot.matches.map(scoreUpdate),
      };
    },
    { concurrency: 3 },
  );
  // One failed league must never invalidate another league's response or cooldown.
  const entries = results.map((result) => [
    getScopeKey(result.input),
    result.status === "fulfilled"
      ? result.value
      : { error: true, retryAfter: retrySeconds(result.reason) },
  ]);
  return NextResponse.json(Object.fromEntries(entries), { headers });
}
