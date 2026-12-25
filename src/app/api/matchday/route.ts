import {
  getMatchdaySnapshot,
  MatchdaySnapshotError,
} from "@footballleagues/core/home";
import { OPENLIGADB_CACHE_SECONDS } from "@footballleagues/core/openligadb";
import { type NextRequest, NextResponse } from "next/server";

import { errorHeaders } from "@/features/football/refresh/retry-after";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

export async function GET(request: NextRequest) {
  const params = {
    group: request.nextUrl.searchParams.get("group") ?? undefined,
    league: request.nextUrl.searchParams.get("league") ?? undefined,
    season: request.nextUrl.searchParams.get("season") ?? undefined,
  };

  try {
    const snapshot = await getMatchdaySnapshot(params, {
      requestOptions: {
        next: { revalidate: OPENLIGADB_CACHE_SECONDS.liveMatchday },
      },
    });

    return NextResponse.json(snapshot, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const status =
      error instanceof MatchdaySnapshotError
        ? error.status
        : ((error as { status?: number } | undefined)?.status ?? 500);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Matchday data could not be loaded.",
      },
      { status, headers: errorHeaders(error) },
    );
  }
}
