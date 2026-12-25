import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import {
  errorHeaders,
  retryDeadline,
} from "@/features/football/refresh/retry-after";
import { mergeMatchdayPayload } from "@/features/live/components/live-polling";
import {
  fetchScores,
  scoreBatches,
} from "@/features/live/components/score-batch";
import { GET } from "./route";

const request = (query: string) =>
  new NextRequest(`https://example.test/api/live-scores?${query}`);
const scope = { league: "bl1" as const, season: 2026, group: 1 };

test("batch size, syntax and supported leagues are enforced before I/O", async () => {
  for (const query of [
    "",
    "scope=xx:2026:1",
    "scope=bl1:2026:0",
    "scope=bl1:2026:01",
    "scope=bl1:2026:1:2",
    "scope=bl1:2026:1&foo=abc",
    Array(4).fill("scope=bl1:2026:1").join("&"),
  ]) {
    const response = await GET(request(query));
    assert.equal(response.status, 400);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  }
  assert.deepEqual(
    scoreBatches([4, 1, 1, 3, 2].map((group) => ({ ...scope, group }))).map(
      (batch) => batch.map((x) => x.group),
    ),
    [[1, 2, 3], [4]],
  );
});

test("one request shares three scopes, preserves teams, drops unused metadata and isolates cooldowns", async (t) => {
  let requests = 0;
  const source = {
    matchID: 17,
    matchDateTimeUTC: "2026-10-01T18:45:00Z",
    matchIsFinished: false,
    goals: [{ scoreTeam1: 1, scoreTeam2: 0, goalGetterName: "Omitted" }],
    location: { locationStadium: "Omitted" },
  };
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = String(input);
    if (url.startsWith("/api/live-scores?")) {
      requests++;
      return GET(new NextRequest(`https://example.test${url}`));
    }
    const path = new URL(url).pathname;
    if (path === "/getavailableleagues")
      return Response.json([
        {
          leagueShortcut: "bl1",
          leagueName: "Bundesliga",
          leagueSeason: 2026,
          sport: { sportName: "Fußball" },
        },
      ]);
    if (path === "/getavailablegroups/bl1/2026")
      return Response.json([1, 2, 3].map((groupOrderID) => ({ groupOrderID })));
    if (path === "/getmatchdata/bl1/2026/2")
      return Response.json(
        {},
        { status: 429, headers: { "retry-after": "90" } },
      );
    if (path === "/getmatchdata/bl1/2026/1") return Response.json([source]);
    if (path === "/getmatchdata/bl1/2026/3")
      return Response.json([{ matchID: 22 }]);
    throw new Error(path);
  });
  const now = Date.now();
  const [first, second, third] = await fetchScores(
    [1, 2, 3].map((group) => ({ ...scope, group })),
    new AbortController().signal,
  );
  assert.equal(requests, 1);
  assert.ok(first.payload);
  assert.ok(second.retryAt && second.retryAt >= now + 90000);
  assert.ok(!second.payload);
  assert.equal(third.payload?.matches[0]?.matchID, 22);
  assert.doesNotMatch(JSON.stringify(first.payload), /Omitted/);
  const [updated] = mergeMatchdayPayload(
    [
      {
        competitionId: "bl1",
        competitionLabel: "Bundesliga",
        roundLabel: "1",
        scope,
        match: { matchID: 17, team1: { teamName: "Home" } },
      },
    ],
    first.payload,
  );
  assert.equal(updated.match.team1?.teamName, "Home");
  assert.equal(updated.match.goals?.[0]?.scoreTeam1, 1);
});
test("retry seconds round up and invalid delays never suppress polling", () => {
  assert.equal(errorHeaders({ retryAfterMs: 1501 }).get("retry-after"), "2");
  assert.equal(retryDeadline("2", 100), 2100);
  for (const delay of [null, NaN, -1, "5x", Infinity])
    assert.equal(retryDeadline(delay), undefined);
});

test("a goal just after the cache interval and the final arrive on the same ticks as unbatched polling", async (t) => {
  const fixtures = [4, 5, 6].map((group) => ({ ...scope, group }));
  const client = new AbortController();
  let tick = 0;
  let batchRequests = 0;
  let singles = 0;
  const { GET: single } = await import("../matchday/route");
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, options?: { next?: { revalidate?: number } }) => {
      const url = String(input);
      if (url.startsWith("/api/live-scores?")) {
        batchRequests++;
        const response = await GET(
          new NextRequest(`https://example.test${url}`),
        );
        assert.match(response.headers.get("cache-control") ?? "", /no-store/);
        return response;
      }
      const path = new URL(url).pathname;
      if (path === "/getavailableleagues")
        return Response.json([
          {
            leagueShortcut: "bl1",
            leagueName: "Bundesliga",
            leagueSeason: 2026,
            sport: { sportName: "Fußball" },
          },
        ]);
      if (path === "/getavailablegroups/bl1/2026")
        return Response.json(fixtures.map((x) => ({ groupOrderID: x.group })));
      const group = Number(path.split("/").at(-1));
      assert.equal(options?.next?.revalidate, 30);
      return Response.json([
        {
          matchID: group,
          matchIsFinished: tick >= 135,
          matchResults: [
            {
              pointsTeam1: tick >= 31 ? 1 : 0,
              pointsTeam2: 0,
              resultOrderID: 1,
            },
          ],
          goals:
            tick >= 31
              ? [{ scoreTeam1: 1, scoreTeam2: 0, matchMinute: 1 }]
              : [],
        },
      ]);
    },
  );
  for (const viewers of [1, 12]) {
    for (tick of [0, 45, 90, 135]) {
      await Promise.all(
        Array.from({ length: viewers }, async () => {
          const batch = await fetchScores(fixtures, client.signal);
          for (const result of batch) {
            singles++;
            const response = await single(
              new NextRequest(
                `https://example.test/api/matchday?league=bl1&season=2026&group=${result.scope.group}`,
              ),
            );
            const reference = await response.json();
            const update = result.payload?.matches[0];
            assert.ok(update);
            assert.equal(
              update.matchResults?.[0]?.pointsTeam1,
              tick === 0 ? 0 : 1,
            );
            assert.deepEqual(
              update.matchResults,
              reference.matches[0].matchResults,
            );
            assert.equal(
              update.matchIsFinished,
              reference.matches[0].matchIsFinished,
            );
          }
        }),
      );
    }
  }
  assert.equal(singles, 156);
  assert.equal(batchRequests, 52);
});
