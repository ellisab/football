import assert from "node:assert/strict";
import test from "node:test";
import type { ApiMatch } from "@footballleagues/core/openligadb";
import {
  getPollingScopes,
  hasMissingScore,
  isRecentCheck,
  type LiveMatchItem,
  type LiveMatchScope,
  mergeLiveDiscovery,
  mergeMatchdayPayload,
  parseLiveDiscoveryPayload,
  parseMatchdayPollingPayload,
} from "./live-polling";

const scope: LiveMatchScope = { group: 10, league: "bl1", season: 2025 };

const item = (
  match: ApiMatch,
  itemScope: LiveMatchScope | null = scope,
): LiveMatchItem => ({
  competitionId: itemScope?.league ?? "bl1",
  competitionLabel: "Bundesliga",
  match,
  roundLabel: "10. Spieltag",
  scope: itemScope ?? undefined,
});

test("polling scopes deduplicate an active matchday", () => {
  const now = new Date("2026-07-22T18:00:00Z");
  const scopes = getPollingScopes(
    [
      item({
        matchDateTimeUTC: "2026-07-22T17:30:00Z",
        matchID: 1,
        matchIsFinished: false,
      }),
      item({
        matchDateTimeUTC: "2026-07-22T18:30:00Z",
        matchID: 2,
        matchIsFinished: false,
      }),
    ],
    now,
  );

  assert.deepEqual(scopes, [scope]);
});

test("polling keeps overdue unfinished matches until the provider settles them", () => {
  const now = new Date("2026-07-22T18:00:00Z");
  const scopes = getPollingScopes(
    [
      item({
        matchDateTimeUTC: "2026-07-22T17:30:00Z",
        matchID: 1,
        matchIsFinished: true,
      }),
      item({
        matchDateTimeUTC: "2026-07-22T18:31:00Z",
        matchID: 2,
        matchIsFinished: false,
      }),
      item({
        matchDateTimeUTC: "2026-07-22T11:59:59Z",
        matchID: 3,
        matchIsFinished: false,
      }),
      item({ matchID: 4, matchIsFinished: false }),
      item(
        {
          matchDateTimeUTC: "2026-07-22T17:30:00Z",
          matchID: 5,
          matchIsFinished: false,
        },
        null,
      ),
    ],
    now,
  );

  assert.deepEqual(scopes, [scope]);
});

test("payload validation rejects data for a different scope", () => {
  const payload = {
    checkedAt: Date.now(),
    group: { groupOrderID: 10 },
    matches: [],
    resolvedLeague: "bl2",
    resolvedSeason: 2025,
  };

  assert.equal(parseMatchdayPollingPayload(payload, scope), undefined);
  assert.ok(
    parseMatchdayPollingPayload({ ...payload, resolvedLeague: "bl1" }, scope),
  );
});

test("payload merging updates only the exact competition and matchday", () => {
  const original = item({
    matchDateTimeUTC: "2026-07-22T18:00:00Z",
    matchID: 100,
    matchIsFinished: false,
    matchResults: [],
  });
  const other = item(
    {
      matchDateTimeUTC: "2026-07-22T18:00:00Z",
      matchID: 100,
      matchIsFinished: false,
      matchResults: [],
    },
    { group: 10, league: "bl2", season: 2025 },
  );
  const updated: ApiMatch = {
    ...original.match,
    matchResults: [{ pointsTeam1: 1, pointsTeam2: 0, resultOrderID: 1 }],
  };

  const merged = mergeMatchdayPayload([original, other], {
    checkedAt: Date.now(),
    group: { groupOrderID: 10 },
    matches: [updated],
    resolvedLeague: "bl1",
    resolvedSeason: 2025,
  });

  assert.equal(merged[0]?.match, updated);
  assert.equal(merged[1], other);
});

test("live discovery replaces candidates while preserving fresher local scores", () => {
  const current = item({
    matchDateTimeUTC: "2026-07-22T18:00:00Z",
    matchID: 100,
    matchIsFinished: false,
    matchResults: [{ pointsTeam1: 2, pointsTeam2: 1, resultOrderID: 1 }],
  });
  const removed = item({
    matchDateTimeUTC: "2026-07-22T19:00:00Z",
    matchID: 200,
    matchIsFinished: false,
  });
  const rediscovered = item({
    matchDateTimeUTC: "2026-07-22T18:00:00Z",
    matchID: 100,
    matchIsFinished: false,
    matchResults: [],
  });
  const added = item({
    matchDateTimeUTC: "2026-07-22T20:00:00Z",
    matchID: 300,
    matchIsFinished: false,
  });

  const merged = mergeLiveDiscovery(
    [current, removed],
    [rediscovered, added],
    [],
    Date.parse("2026-07-22T18:15:00Z"),
  );

  assert.deepEqual(
    merged.map((entry) => entry.match.matchID),
    [100, 300],
  );
  assert.equal(merged[0]?.match, current.match);
  assert.equal(merged[1], added);
});

test("live discovery identity includes the competition", () => {
  const bundesliga = item({
    matchID: 100,
    matchIsFinished: false,
    matchResults: [{ pointsTeam1: 1, pointsTeam2: 0, resultOrderID: 1 }],
  });
  const secondLeague = item(
    {
      matchID: 100,
      matchIsFinished: false,
      matchResults: [],
    },
    { group: 10, league: "bl2", season: 2025 },
  );

  const merged = mergeLiveDiscovery([bundesliga], [secondLeague]);

  assert.equal(merged[0], secondLeague);
});

test("live discovery payload validation rejects malformed candidates", () => {
  const validPayload = {
    checkedAt: Date.parse("2026-07-22T18:00:00Z"),
    failedLeagues: [],
    matches: [
      item({
        matchID: 100,
        matchIsFinished: false,
      }),
    ],
    visibleErrors: [],
  };

  assert.deepEqual(parseLiveDiscoveryPayload(validPayload), validPayload);
  assert.equal(
    parseLiveDiscoveryPayload({
      ...validPayload,
      matches: [{ competitionId: "bl1" }],
    }),
    undefined,
  );
  assert.equal(
    parseLiveDiscoveryPayload({
      ...validPayload,
      visibleErrors: [503],
    }),
    undefined,
  );
  assert.equal(
    parseLiveDiscoveryPayload({
      ...validPayload,
      failedLeagues: ["unsupported"],
    }),
    undefined,
  );
});

test("partial discovery retains candidates from failed competitions", () => {
  const retained = item(
    {
      matchDateTimeUTC: "2026-07-22T18:30:00Z",
      matchID: 200,
      matchIsFinished: false,
    },
    { group: 10, league: "bl2", season: 2025 },
  );
  const removed = item({
    matchDateTimeUTC: "2026-07-22T19:00:00Z",
    matchID: 100,
    matchIsFinished: false,
  });
  const discovered = item({
    matchDateTimeUTC: "2026-07-22T20:00:00Z",
    matchID: 300,
    matchIsFinished: false,
  });

  const merged = mergeLiveDiscovery(
    [removed, retained],
    [discovered],
    ["bl2"],
    Date.parse("2026-07-22T18:15:00Z"),
  );

  assert.deepEqual(
    merged.map((entry) => entry.match.matchID),
    [200, 300],
  );
  assert.equal(merged[0], retained);
});
test("only just-assembled successful scopes suppress a duplicate start", () => {
  assert.ok(isRecentCheck(9999, 10000));
  for (const time of [undefined, 0, 5000, 10001])
    assert.equal(isRecentCheck(time, 10000), false);
});

test("extra time and overdue games survive discovery until the final is confirmed", () => {
  const now = Date.parse("2026-07-22T18:00:00Z");
  const original = item({
    matchID: 1,
    matchDateTimeUTC: "2026-07-22T10:00:00Z",
    matchIsFinished: false,
  });
  const retained = mergeLiveDiscovery([original], [], [], now);
  assert.deepEqual(getPollingScopes(retained, new Date(now)), [scope]);
  const settled = mergeMatchdayPayload(retained, {
    resolvedLeague: "bl1",
    resolvedSeason: 2025,
    checkedAt: now,
    group: { groupOrderID: 10 },
    matches: [{ matchID: 1, matchIsFinished: true }],
    compact: true,
  });
  assert.equal(getPollingScopes(settled, new Date(now)).length, 0);
  assert.equal(mergeLiveDiscovery(settled, [], [], now).length, 0);
});

test("rescheduled kickoffs change eligibility without overwriting a local score", () => {
  const now = Date.parse("2026-07-22T18:00:00Z");
  const current = item({
    matchID: 1,
    matchDateTimeUTC: "2026-07-22T17:00:00Z",
    goals: [{ scoreTeam1: 1, scoreTeam2: 0 }],
  });
  const delayed = item({
    matchID: 1,
    matchDateTimeUTC: "2026-07-22T19:00:00Z",
  });
  const matches = mergeLiveDiscovery([current], [delayed], [], now);
  assert.equal(matches[0].match.goals?.length, 1);
  assert.equal(getPollingScopes(matches, new Date(now)).length, 0);
  assert.equal(getPollingScopes(matches, new Date(now + 1800000)).length, 1);
});

test("stale updates and missing results cannot erase a goal, newer corrections can", () => {
  const now = Date.parse("2026-07-22T18:00:00Z");
  const current = item({
    matchID: 1,
    matchDateTimeUTC: "2026-07-22T17:00:00Z",
    lastUpdateDateTime: new Date(now).toISOString(),
    goals: [{ scoreTeam1: 1, scoreTeam2: 0 }],
  });
  const payload = {
    resolvedLeague: scope.league,
    resolvedSeason: 2025,
    group: { groupOrderID: 10 },
    checkedAt: now,
    compact: true,
    matches: [
      {
        matchID: 1,
        lastUpdateDateTime: new Date(now - 1).toISOString(),
        goals: [],
      },
    ],
  };
  assert.ok(hasMissingScore([current], { ...payload, matches: [] }, now));
  assert.ok(hasMissingScore([current], payload, now));
  assert.equal(mergeMatchdayPayload([current], payload)[0], current);
  payload.matches[0].lastUpdateDateTime = new Date(now + 1).toISOString();
  assert.equal(
    mergeMatchdayPayload([current], payload)[0].match.goals?.length,
    0,
  );
  assert.equal(
    parseMatchdayPollingPayload({ ...payload, matches: [null] }, scope),
    undefined,
  );
  assert.equal(
    parseMatchdayPollingPayload({ ...payload, resolvedSeason: 2024 }, scope),
    undefined,
  );
});
