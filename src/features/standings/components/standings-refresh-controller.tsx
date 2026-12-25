"use client";

import type { LeagueKey } from "@footballleagues/core/leagues";
import type { ApiTableRow } from "@footballleagues/core/openligadb";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshStatus } from "@/features/football/refresh/refresh-status";
import { retryDeadline } from "@/features/football/refresh/retry-after";
import { useVisibleRefresh } from "@/features/football/refresh/use-visible-refresh";
import { REFRESH_INTERVAL_MS } from "@/features/football/refresh/visible-refresh";

import type { StandingsPlan } from "../server/standings-plan";
import { StandingsCard } from "./standings-card";

type TablePayload = {
  plan?: StandingsPlan;
  checkedAt: number;
  resolvedLeague: LeagueKey;
  resolvedSeason: number;
  table: ApiTableRow[];
};

const isTablePayload = (
  value: unknown,
  league: LeagueKey,
  season: number,
): value is TablePayload => {
  if (!value || typeof value !== "object") return false;
  const payload = value as Partial<TablePayload>;
  return (
    typeof payload.checkedAt === "number" &&
    payload.resolvedLeague === league &&
    payload.resolvedSeason === season &&
    Array.isArray(payload.table) &&
    payload.table.length > 0
  );
};

export function StandingsRefreshController({
  initialTable,
  initialPlan,
  league,
  season,
}: {
  initialTable: ApiTableRow[];
  initialPlan?: StandingsPlan;
  league: LeagueKey;
  season: number;
}) {
  const [table, setTable] = useState(initialTable);
  const [isPending, setIsPending] = useState(false);
  const [isDelayed, setIsDelayed] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const retryAt = useRef(0);
  const plan = useRef(initialPlan);
  const due = useRef(initialPlan ? initialPlan.nextCheck : 0);
  const nextAt = useCallback(() => due.current, []);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    setTable(initialTable);
  }, [initialTable]);

  const refresh = useCallback(async () => {
    if (activeRequest.current) return;

    const now = Date.now();
    if (now < retryAt.current) return;
    const needsSchedule =
      plan.current?.mode !== "active" ||
      now - plan.current.checkedAt >= 600_000;
    const archive = plan.current?.mode === "archive";
    due.current = archive ? null : now + REFRESH_INTERVAL_MS;
    const controller = new AbortController();
    activeRequest.current = controller;
    setIsPending(true);

    try {
      const query = new URLSearchParams({
        league,
        season: String(season),
      });
      if (needsSchedule) query.set("schedule", "1");
      const response = await fetch(`/api/table?${query}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });

      if (!response.ok) {
        retryAt.current =
          retryDeadline(response.headers.get("retry-after")) ?? 0;
        if (due.current !== null)
          due.current = Math.max(due.current, retryAt.current);
        throw new Error(`Table refresh failed (${response.status})`);
      }

      const payload: unknown = await response.json();
      if (!isTablePayload(payload, league, season)) {
        throw new Error("Unexpected table response");
      }

      if (controller.signal.aborted) return;
      if (needsSchedule) {
        plan.current = payload.plan;
        // Interpret the server interval on the browser clock, even with clock skew.
        if (payload.plan)
          due.current =
            payload.plan.nextCheck === null
              ? null
              : now +
                Math.max(1000, payload.plan.nextCheck - payload.plan.checkedAt);
      }
      setTable(payload.table);
      setLastChecked(new Date(payload.checkedAt));
      setIsDelayed(false);
    } catch {
      if (!controller.signal.aborted) setIsDelayed(true);
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setIsPending(false);
      }
    }
  }, [league, season]);

  const start = useCallback(() => {
    if (
      due.current !== null &&
      (due.current <= Date.now() || (initialPlan?.checkedAt ?? 0) > Date.now())
    )
      return refresh();
  }, [initialPlan, refresh]);
  useVisibleRefresh({
    activeRequest,
    onRefresh: refresh,
    onStart: start,
    nextAt,
  });

  return (
    <>
      <RefreshStatus
        automaticMessage={
          initialPlan?.mode === "archive"
            ? "Abgeschlossene Saison · manuell aktualisieren"
            : initialPlan?.mode === "idle"
              ? "Automatische Aktualisierung spätestens in 10 Minuten."
              : undefined
        }
        isDelayed={isDelayed}
        isPending={isPending}
        lastChecked={lastChecked}
        onRefresh={refresh}
        pendingMessage="Tabelle wird aktualisiert."
      />

      <StandingsCard table={table} emptyText="Keine Tabelle verfügbar." />
    </>
  );
}
