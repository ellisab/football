import assert from "node:assert/strict";
import test from "node:test";
import { OPENLIGADB_CACHE_SECONDS } from "@footballleagues/core/openligadb";
import { NextRequest } from "next/server";
import { GET } from "./route";

const jsonResponse = (body: unknown, status: number = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

test("/api/table returns a fresh table without response caching", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ init?: RequestInit; path: string }> = [];

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    requests.push({ init, path });

    switch (path) {
      case "/getavailableleagues":
        return jsonResponse([
          {
            leagueName: "2. Bundesliga 2026/2027",
            leagueSeason: 2026,
            leagueShortcut: "bl2",
            sport: { sportName: "Fußball" },
          },
        ]);
      case "/getbltable/bl2/2026":
        return jsonResponse([
          {
            teamInfoId: 79,
            teamName: "1. FC Nürnberg",
            matches: 2,
            points: 6,
            goalDiff: 5,
          },
        ]);
      default:
        return jsonResponse({ path }, 404);
    }
  };

  try {
    const response = await GET(
      new NextRequest("http://localhost/api/table?league=bl2&season=2026"),
    );
    const payload = await response.json();
    const tableRequest = requests.find(({ path }) =>
      path.startsWith("/getbltable/"),
    );

    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(payload.table[0]?.teamName, "1. FC Nürnberg");
    assert.equal(typeof payload.checkedAt, "number");
    assert.equal(
      tableRequest?.init?.next?.revalidate,
      OPENLIGADB_CACHE_SECONDS.liveMatchday,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("/api/table rejects invalid leagues without loading data", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return jsonResponse({});
  };

  try {
    const response = await GET(
      new NextRequest("http://localhost/api/table?league=unknown&season=2026"),
    );

    assert.equal(response.status, 400);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test("only canonical confirmed archived tables are eligible for CDN reuse", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/getavailableleagues")
      return jsonResponse([
        {
          leagueName: "Bundesliga",
          leagueSeason: 2020,
          leagueShortcut: "bl1",
          sport: { sportName: "Fußball" },
        },
      ]);
    if (path === "/getbltable/bl1/2020")
      return jsonResponse([{ teamName: "Club" }]);
    if (path === "/getmatchdata/bl1/2020")
      return jsonResponse([
        { matchDateTimeUTC: "2020-11-01T17:00:00Z", matchIsFinished: true },
      ]);
    return jsonResponse({}, 404);
  });
  const base = "http://localhost/api/table?league=bl1&season=2020&schedule=1";
  const response = await GET(new NextRequest(base));
  assert.equal((await response.json()).plan.mode, "archive");
  assert.match(response.headers.get("cache-control") ?? "", /s-maxage=3600/);
  const other = await GET(new NextRequest(`${base}&extra=1`));
  assert.match(other.headers.get("cache-control") ?? "", /no-store/);
});
