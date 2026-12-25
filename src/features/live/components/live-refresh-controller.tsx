"use client";

import { Satellite } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { MatchCardList } from "@/features/football/components/match-card-list";
import {
  EmptyState,
  SectionHeading,
} from "@/features/football/components/product-ui";
import { RefreshStatus } from "@/features/football/refresh/refresh-status";
import { retryDeadline } from "@/features/football/refresh/retry-after";
import { useVisibleRefresh } from "@/features/football/refresh/use-visible-refresh";
import { getMatchStatus } from "@/features/football/view-utils";
import {
  getPollingScopes,
  getScopeKey,
  hasMissingScore,
  isRecentCheck,
  type LiveMatchItem,
  mergeLiveDiscovery,
  mergeMatchdayPayload,
  parseLiveDiscoveryPayload,
} from "./live-polling";
import { fetchScores } from "./score-batch";

const DISCOVERY_INTERVAL_MS = 5 * 60_000;
const DISCOVERY_RETRY_MS = 60_000;

export function LiveRefreshController({
  initialMatches,
  initialChecks,
  initialRetryAt,
  initialCheckedAt,
  initialDiscoveryDelayed,
}: {
  initialMatches: LiveMatchItem[];
  initialChecks?: Record<string, number>;
  initialRetryAt?: Record<string, number>;
  initialCheckedAt: number;
  initialDiscoveryDelayed: boolean;
}) {
  const [items, setItems] = useState(initialMatches);
  const [pendingKind, setPendingKind] = useState<"discovery" | "scores" | null>(
    null,
  );
  const [isDiscoveryDelayed, setIsDiscoveryDelayed] = useState(
    initialDiscoveryDelayed,
  );
  const [isScoreDelayed, setIsScoreDelayed] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const itemsRef = useRef(items);
  const activeRequest = useRef<AbortController | null>(null);
  const nextDiscoveryAt = useRef(Number.POSITIVE_INFINITY);
  const retryAtByScope = useRef(
    new Map<string, number>(Object.entries(initialRetryAt ?? {})),
  );

  const refreshScores = useCallback(async (checks?: Record<string, number>) => {
    if (activeRequest.current) return;

    const now = new Date();
    const active = getPollingScopes(itemsRef.current, now);
    const cooling = active.some(
      (scope) =>
        (retryAtByScope.current.get(getScopeKey(scope)) ?? 0) > now.getTime(),
    );
    const scopes = active.filter(
      (scope) =>
        !isRecentCheck(checks?.[getScopeKey(scope)], now.getTime()) &&
        (retryAtByScope.current.get(getScopeKey(scope)) ?? 0) <= now.getTime(),
    );

    if (scopes.length === 0) {
      setIsScoreDelayed(cooling);
      return;
    }

    const controller = new AbortController();
    activeRequest.current = controller;
    setPendingKind("scores");

    try {
      const results = await fetchScores(scopes, controller.signal);
      if (controller.signal.aborted) return;
      for (const { scope, retryAt } of results) {
        const key = getScopeKey(scope);
        if (retryAt) retryAtByScope.current.set(key, retryAt);
        else retryAtByScope.current.delete(key);
      }
      const payloads = results.flatMap(({ payload }) =>
        payload ? [payload] : [],
      );
      const failed =
        cooling ||
        payloads.length !== scopes.length ||
        payloads.some((payload) =>
          hasMissingScore(itemsRef.current, payload, now.getTime()),
        );

      if (payloads.length > 0) {
        itemsRef.current = payloads.reduce(
          (merged, payload) => mergeMatchdayPayload(merged, payload),
          itemsRef.current,
        );
        setItems(itemsRef.current);

        const checkedAt = Math.max(
          ...payloads.map((payload) => payload.checkedAt),
        );
        setLastChecked((current) =>
          current && current.getTime() > checkedAt
            ? current
            : new Date(checkedAt),
        );
      }

      setIsScoreDelayed(failed);
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setPendingKind(null);
      }
    }
  }, []);

  const refreshDiscovery = useCallback(async () => {
    if (activeRequest.current) return;

    const controller = new AbortController();
    activeRequest.current = controller;
    setPendingKind("discovery");

    try {
      const response = await fetch("/api/live-scopes", {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });

      if (!response.ok) {
        nextDiscoveryAt.current =
          retryDeadline(response.headers.get("retry-after")) ??
          Date.now() + DISCOVERY_RETRY_MS;
        throw new Error(`Live discovery failed (${response.status})`);
      }

      const payload = parseLiveDiscoveryPayload(await response.json());
      if (controller.signal.aborted) return;
      if (!payload) throw new Error("Unexpected live discovery response");

      const mergedItems = mergeLiveDiscovery(
        itemsRef.current,
        payload.matches,
        payload.failedLeagues,
      );
      itemsRef.current = mergedItems;
      setItems(mergedItems);

      setIsDiscoveryDelayed(payload.visibleErrors.length > 0);
      nextDiscoveryAt.current =
        Date.now() +
        (payload.visibleErrors.length > 0
          ? DISCOVERY_RETRY_MS
          : DISCOVERY_INTERVAL_MS);
    } catch {
      if (!controller.signal.aborted) {
        setIsDiscoveryDelayed(true);
        nextDiscoveryAt.current = Math.max(
          nextDiscoveryAt.current,
          Date.now() + DISCOVERY_RETRY_MS,
        );
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setPendingKind(null);
      }
    }
    return !controller.signal.aborted;
  }, []);

  const runScheduledRefresh = useCallback(async () => {
    if (Date.now() >= nextDiscoveryAt.current) {
      const continued = await refreshDiscovery();
      if (!continued || document.visibilityState !== "visible") return;
    }

    await refreshScores();
  }, [refreshDiscovery, refreshScores]);

  const startRefresh = useCallback(() => {
    nextDiscoveryAt.current =
      Math.min(initialCheckedAt, Date.now()) +
      (initialDiscoveryDelayed ? DISCOVERY_RETRY_MS : DISCOVERY_INTERVAL_MS);
    if (nextDiscoveryAt.current <= Date.now()) return runScheduledRefresh();
    return refreshScores(initialChecks);
  }, [
    refreshScores,
    initialChecks,
    initialDiscoveryDelayed,
    initialCheckedAt,
    runScheduledRefresh,
  ]);

  useVisibleRefresh({
    activeRequest,
    onRefresh: runScheduledRefresh,
    onStart: startRefresh,
  });

  const isDelayed = isDiscoveryDelayed || isScoreDelayed;
  const isPending = pendingKind !== null;
  const now = new Date();
  const live = items.filter(
    (item) => getMatchStatus(item.match, now) === "live",
  );
  const overdue = items.filter(
    (item) =>
      item.scope &&
      getMatchStatus(item.match, now) === "unknown" &&
      getPollingScopes([item], now).length > 0,
  );
  const completed = items.filter((item) => item.match.matchIsFinished);
  const upcoming = items
    .filter((item) => getMatchStatus(item.match, now) === "upcoming")
    .slice(0, 5);

  return (
    <>
      <RefreshStatus
        isDelayed={isDelayed}
        isPending={isPending}
        lastChecked={lastChecked}
        onRefresh={refreshScores}
        pendingMessage={
          pendingKind === "discovery"
            ? "Spielplan wird aktualisiert."
            : "Spielstände werden aktualisiert."
        }
      />

      <p className="sr-only" aria-live="polite">
        {live.length} möglicherweise laufende Spiele gefunden.
      </p>

      {live.length > 0 ? (
        <section className="content-section">
          <SectionHeading
            title="Läuft möglicherweise"
            count={live.length}
            description="Partien innerhalb des dreistündigen Live-Schätzfensters."
          />
          <MatchCardList matches={live} />
        </section>
      ) : overdue.length || completed.length ? null : (
        <EmptyState
          title="Gerade kein Live-Hinweis"
          description="Im geladenen Ausschnitt liegt keine unbeendete Partie im Live-Schätzfenster. Die nächsten geplanten Spiele stehen direkt darunter."
          actionHref="/today"
          actionLabel="Zum heutigen Spielplan"
          icon={<Satellite aria-hidden="true" className="h-5 w-5" />}
        />
      )}

      {overdue.length > 0 && (
        <section className="content-section mt-9">
          <SectionHeading
            title="Ergebnis noch offen"
            count={overdue.length}
            description="Der Anbieter hat das Spielende noch nicht bestätigt."
          />
          <MatchCardList matches={overdue} />
        </section>
      )}
      {completed.length > 0 && (
        <section className="content-section mt-9">
          <SectionHeading
            title="Gerade beendet"
            count={completed.length}
            description="Endstände seit der letzten Spielplanaktualisierung."
          />
          <MatchCardList matches={completed} />
        </section>
      )}
      {upcoming.length > 0 ? (
        <section className="content-section mt-9">
          <SectionHeading
            title="Als Nächstes"
            count={upcoming.length}
            description="Die nächsten geplanten Anstoßzeiten im geladenen Ausschnitt."
          />
          <MatchCardList matches={upcoming} />
        </section>
      ) : null}
    </>
  );
}
