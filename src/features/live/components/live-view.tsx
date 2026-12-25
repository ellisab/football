import { PageIntro } from "@/features/football/components/product-ui";
import type { LiveMatchItem } from "./live-polling";
import { LiveRefreshController } from "./live-refresh-controller";

export function LiveView({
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
  return (
    <div className="page-shell match-feed-page live-page">
      <div className="content-column">
        <PageIntro
          eyebrow="Live-Zentrale"
          title="Jetzt im Spiel"
          description="Spielstände werden pro aktivem Spieltag gemeinsam aktualisiert. Live-Hinweise werden bewusst als Schätzung gekennzeichnet."
        />

        <LiveRefreshController
          initialMatches={initialMatches}
          initialChecks={initialChecks}
          initialRetryAt={initialRetryAt}
          initialCheckedAt={initialCheckedAt}
          initialDiscoveryDelayed={initialDiscoveryDelayed}
        />
      </div>
    </div>
  );
}
