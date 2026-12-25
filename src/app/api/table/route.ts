import {
  getTableSnapshot,
  TableSnapshotError,
} from "@footballleagues/core/home";
import { type NextRequest, NextResponse } from "next/server";
import { errorHeaders } from "@/features/football/refresh/retry-after";
import { loadStandingsPlan } from "@/features/standings/server/standings-plan";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
};

export async function GET(request: NextRequest) {
  const params = {
    league: request.nextUrl.searchParams.get("league") ?? undefined,
    season: request.nextUrl.searchParams.get("season") ?? undefined,
  };

  try {
    const snapshot = await getTableSnapshot(params);

    const plan =
      request.nextUrl.searchParams.get("schedule") === "1"
        ? await loadStandingsPlan(
            snapshot.resolvedLeague,
            snapshot.resolvedSeason,
            snapshot.checkedAt,
            snapshot.effectiveShortcut,
          )
        : undefined;
    return NextResponse.json(
      { ...snapshot, plan },
      {
        headers:
          plan?.mode === "archive" &&
          snapshot.table.length > 0 &&
          request.nextUrl.search ===
            `?league=${snapshot.resolvedLeague}&season=${snapshot.resolvedSeason}&schedule=1`
            ? { "Cache-Control": "public, max-age=0, s-maxage=3600" }
            : NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    const status =
      error instanceof TableSnapshotError
        ? error.status
        : ((error as { status?: number } | undefined)?.status ?? 500);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Table data could not be loaded.",
      },
      { status, headers: errorHeaders(error) },
    );
  }
}
