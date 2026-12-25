import { unstable_cache } from "next/cache";
import {
  collectTeams,
  getVisibleCompetitions,
  type TeamSummary,
} from "@/features/football/view-utils";
import { getHomePageData } from "@/features/home/server/get-home-page-data";

export function directoryEntry({
  id,
  name,
  iconUrl,
  competitions,
  tablePosition,
  nextMatch,
}: TeamSummary) {
  return {
    id,
    name,
    iconUrl,
    competitions,
    tablePosition,
    hasNextMatch: Boolean(nextMatch),
  };
}
export type DirectoryEntry = ReturnType<typeof directoryEntry>;

class PartialDirectory extends Error {
  readonly entries: DirectoryEntry[];
  constructor(entries: DirectoryEntry[]) {
    super("Incomplete team directory");
    this.entries = entries;
  }
}

// One shared projection for all search terms. No score payloads or favorites.
const cachedDirectory = unstable_cache(
  async () => {
    const data = await getHomePageData({});
    const entries = collectTeams(getVisibleCompetitions(data)).map(
      directoryEntry,
    );
    if (data.visibleErrors.length || !entries.length)
      throw new PartialDirectory(entries);
    return entries;
  },
  ["team-directory-v1"],
  { revalidate: 60 },
);

export async function getTeamDirectory() {
  try {
    return await cachedDirectory();
  } catch (error) {
    if (error instanceof PartialDirectory) return error.entries;
    throw error;
  }
}
