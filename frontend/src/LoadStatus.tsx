import { ArrowDownToLine, ArrowUpFromLine, Package, Truck } from "lucide-react";
import type { Robot } from "./fleet";
import { t } from "./i18n";

/**
 * Load display (C5, approved 5 Dec 2026). The only source is the Executor's RobotStatus.is_loaded; the panel
 * never infers load from task phase or position. "Boş" is avoided because "Boşta" already means IDLE.
 */

/** Load is shown only while the robot is on a task and its product status is live. */
export function robotLoad(robot: Robot | undefined, connected: boolean): boolean | null {
  if (!robot || !connected || robot.telemetry !== "LIVE" || robot.state !== "EXECUTING_TASK") return null;
  return robot.loaded;
}

export function LoadPill({ loaded }: { loaded: boolean }) {
  return <span className="load-pill" data-loaded={loaded}>
    <Package size={12} aria-hidden="true" />{loaded ? t("Yüklü") : t("Yüksüz")}</span>;
}

/**
 * Pickup → dropoff line: the robot icon sits mid-way along the first half while unloaded and along the second
 * half once loaded. It is a phase marker, not a distance-based progress bar.
 */
export function JourneyTrack({ pickup, dropoff, loaded }: { pickup?: string; dropoff?: string; loaded: boolean }) {
  const phase = loaded ? t("Yüklü · teslime gidiyor") : t("Yüksüz · alıma gidiyor");
  return <span className="journey" data-loaded={loaded} title={phase}>
    <span className="journey-end" data-on={!loaded || undefined}><ArrowUpFromLine size={11} aria-label={t("Alım")} />{pickup ?? "—"}</span>
    <span className="journey-bar" aria-hidden="true"><i className="journey-fill" /><i className="journey-mid" />
      <i className="journey-robot">{loaded ? <Package size={10} /> : <Truck size={10} />}</i></span>
    <span className="journey-end" data-on={loaded || undefined}><ArrowDownToLine size={11} aria-label={t("Teslim")} />{dropoff ?? "—"}</span>
    <span className="sr-only">{phase}</span>
  </span>;
}
