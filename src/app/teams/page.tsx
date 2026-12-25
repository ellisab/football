import { TeamsView } from "@/features/football/components/teams-view";
import { getTeamDirectory } from "@/features/teams/server/team-directory";
export const metadata: Metadata = {
  title: "Teams",
  description: "Teams, nächste Spiele und Tabellenkontext.",
};

export default async function TeamsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const query = await searchParams;
  const teams = await getTeamDirectory();

  return <TeamsView teams={teams} query={query.q?.trim() ?? ""} />;
}

import type { Metadata } from "next";
