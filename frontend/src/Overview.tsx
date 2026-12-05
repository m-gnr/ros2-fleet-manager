import {
  Activity, ArrowDownToLine, ArrowUpFromLine, BatteryCharging, Bot, CircleAlert, CircleCheck, CircleX, ClipboardList,
  Clock, History, ListChecks, LoaderCircle, Lock, ParkingSquare, PlugZap, ShieldCheck, SkipForward, Truck, UserCheck, X, Zap,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Fleet, Pose } from "./fleet";
import type { GridLayout } from "./scene/gridLayout";
import { robotIdentityColor } from "./scene/robotIdentity";
import { byFinishedDesc, isRequeued, labels } from "./presentation";
import { PriorityBars } from "./TaskComposer";
import { JourneyTrack, LoadPill } from "./LoadStatus";
import { t } from "./i18n";

export const shortName = (id: string) => id.replace(/^robot_/, "");

function Stat({ label, value, total, description, tone, icon: Icon }: {
  label: string; value: number | null; total?: number; description: string; tone: string; icon: typeof Bot;
}) {
  return <div className="metric" data-tone={value === null ? "neutral" : tone} title={description}>
    <dt><span className="metric-icon" aria-hidden="true"><Icon size={15} /></span><span className="sr-only">{label}</span></dt>
    <dd><strong>{value ?? "—"}</strong>{total !== undefined && <small>/{total}</small>}</dd>
  </div>;
}

export function FleetStats({ fleet, connected }: { fleet: Fleet | null; connected: boolean }) {
  const live = connected && fleet ? fleet.robots.filter(robot => robot.telemetry === "LIVE").length : null;
  const charging = connected && fleet && !fleet.robots.some(robot => robot.charging === "UNAVAILABLE")
    ? fleet.robots.filter(robot => robot.charging === "CHARGING").length : null;
  return <dl className="card metrics" aria-label={t("Filo göstergeleri")}>
    <Stat label={t("Toplam robot")} value={fleet?.robots.length ?? null} description={t("Toplam robot")} tone="neutral" icon={Bot} />
    <Stat label={t("Canlı telemetri")} value={live} tone={live !== null && live === fleet?.robots.length ? "good" : "warn"}
      description={t("Doğrulanmış kaynak. Canlı ürün telemetrisi bulunan robotların sayısı.")} icon={Activity} />
    <Stat label={t("Görevler")} value={fleet?.task_counts.active ?? null} total={fleet?.task_counts.total} tone="active"
      description={`${t("Aktif / toplam görev")}${connected ? "" : t(" · son eşitleme")}`} icon={ListChecks} />
    <Stat label={t("Şarjda")} value={charging} tone="charge"
      description={t("Doğrulanmış C4 ölçümü. Şarj olduğu doğrulanan robotların sayısı.")} icon={BatteryCharging} />
  </dl>;
}

// PREEMPTED is not a result: the Fleet Manager requeues the task with its original created_at.
const terminal = new Set(["COMPLETED", "FAILED", "CANCELED"]);
const waiting = new Set(["QUEUED", "PREEMPTED"]);
const statusIcon: Record<string, typeof Bot> = {
  QUEUED: Clock, ASSIGNED: UserCheck, EXECUTING: Truck,
  COMPLETED: CircleCheck, FAILED: CircleX, PREEMPTED: SkipForward, CANCELED: CircleX,
};
const stationGroups = [
  { type: "CHARGING", label: "Şarj", icon: Zap },
  { type: "PARKING", label: "Park", icon: ParkingSquare },
  { type: "SAFE_WAITING", label: "Güvenli bekleme", icon: ShieldCheck },
] as const;

/** Overview occupancy strip; a cell opens the station in the Stations tab (3 Dec 2026). */
export function StationStrip({ fleet, connected, onSelect }: { fleet: Fleet | null; connected: boolean; onSelect?: (id: string) => void }) {
  const stations = fleet?.stations ?? [];
  const free = stations.filter(station => station.state === "FREE").length;
  return <section className="card side-panel station-strip" aria-labelledby="stations-heading">
    <div className="side-heading"><h2 id="stations-heading"><PlugZap size={15} aria-hidden="true" /> {t("İstasyonlar")}</h2>
      <span title={connected ? t("Boş / toplam istasyon") : t("Son eşitleme")}>{free}/{stations.length}</span></div>
    {stations.length ? <div className="station-groups">
      {stationGroups.map(({ type, label, icon: Icon }) => {
        const group = stations.filter(station => station.station_type === type);
        if (!group.length) return null;
        return <div className="station-group" key={type}>
          <span className="station-group-icon" title={t(label)}><Icon size={15} aria-label={t(label)} /></span>
          <ul aria-label={t("{label} istasyonları", { label: t(label) })}>{group.map(station => {
            const owner = station.occupied_by_robot_id ?? station.reserved_by_robot_id;
            const charging = connected && station.charging === "CHARGING" && station.charging_robot_id === owner;
            const title = [station.station_id, labels[station.state], owner, charging && labels.CHARGING,
              !connected && t("son eşitleme")].filter(Boolean).join(" · ");
            return <li key={station.station_id}><button type="button" className="station-cell" data-state={station.state.toLowerCase()}
              data-stale={!connected || undefined} title={title} aria-label={title} onClick={() => onSelect?.(station.station_id)}>
              {station.state === "BLOCKED" ? <Lock size={11} aria-hidden="true" />
                : charging ? <Zap size={11} aria-hidden="true" style={{ color: owner ? robotIdentityColor(owner) : undefined }} />
                  : owner ? <b style={{ color: robotIdentityColor(owner) }}>{shortName(owner)[0].toUpperCase()}</b> : null}
            </button></li>;
          })}</ul>
        </div>;
      })}
    </div> : <p className="side-empty">{t("İstasyon kaydı yok")}</p>}
  </section>;
}

export function pointName(pose: Pose | null, layout: GridLayout | undefined, mapFrame: string) {
  if (!pose || !layout || pose.frame_id !== mapFrame) return undefined;
  const point = layout.transfer_points.find(point => point.pose.x === pose.x && point.pose.y === pose.y);
  return point && (point.label ?? point.id);
}

export type CancelState = { taskId: string; phase: "confirm" | "sending" } | { taskId: string; phase: "error"; message: string };

async function requestCancel(taskId: string, sourceSessionId: string) {
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request_id: crypto.randomUUID(), source_session_id: sourceSessionId }),
    signal: AbortSignal.timeout(10000),
  });
  if (response.ok) return;
  const body = await response.json().catch(() => ({}));
  throw new Error(typeof body.detail === "string" ? body.detail : t("İptal isteği doğrulanamadı"));
}

function TaskMain({ onOpen, label, children }: { onOpen?: () => void; label: string; children: ReactNode }) {
  return onOpen ? <button type="button" className="task-main task-open" onClick={onOpen} title={label}>{children}</button>
    : <span className="task-main">{children}</span>;
}

export function TaskRow({ task, layout, mapFrame, cancel, onCancel, extra, onOpen, load, history }: {
  task: Fleet["tasks"][number]; layout?: GridLayout; mapFrame: string;
  cancel?: { state?: CancelState; enabled: boolean }; onCancel?: (action: "ask" | "confirm" | "dismiss") => void;
  /** Optional third line used by the tasks tab (phase, requeue note, duration). */
  extra?: ReactNode;
  /** Makes the row body a button that opens the task detail (finished tasks in the tasks tab). */
  onOpen?: () => void;
  /** Executor-reported load of the assigned robot; a value swaps the route line for the pickup → dropoff track. */
  load?: boolean | null;
  /** History layout (5 Dec 2026): robot colour dot, route on the top line, no task id, an "ago" label on the right. */
  history?: { ago: string | null };
}) {
  const Icon = statusIcon[task.status] ?? Clock;
  const status = labels[task.status] ?? task.status;
  if (cancel?.state?.phase === "confirm" || cancel?.state?.phase === "sending") {
    const sending = cancel.state.phase === "sending";
    return <li className="task-confirm" data-status={task.status.toLowerCase()}>
      <CircleAlert size={15} aria-hidden="true" />
      <span>{t("Görev iptal edilsin mi?")}</span>
      <button type="button" className="danger" disabled={sending} onClick={() => onCancel?.("confirm")}>
        {sending ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null}İptal et</button>
      <button type="button" disabled={sending} onClick={() => onCancel?.("dismiss")}>{t("Vazgeç")}</button>
    </li>;
  }
  const pickup = pointName(task.pickup, layout, mapFrame);
  const dropoff = pointName(task.dropoff, layout, mapFrame);
  const robot = task.assigned_robot_id;
  const route = pickup && dropoff && <small className="task-route"><ArrowUpFromLine size={11} aria-label={t("Alım")} />{pickup}
    <ArrowDownToLine size={11} aria-label={t("Teslim")} />{dropoff}</small>;
  const tracked = load === true || load === false;
  return <li data-status={task.status.toLowerCase()} title={`${task.task_id} · ${status}`}>
    <Icon size={15} aria-label={status} />
    <TaskMain onOpen={onOpen} label={t("Ayrıntıyı aç: {id}", { id: task.task_id })}>
      <span className="task-top"><strong>{(history || tracked) && robot && <i className="robot-dot" style={{ background: robotIdentityColor(robot) }} aria-hidden="true" />}
        {robot ? shortName(robot) : task.status === "QUEUED" ? t("Kuyrukta") : "—"}</strong>
        {history ? route : <small className="task-id">{task.task_id.replace(/^web-/, "")}</small>}
        {history?.ago && <small className="task-ago">{history.ago}</small>}
        {tracked && <LoadPill loaded={load} />}</span>
      {tracked ? <JourneyTrack pickup={pickup} dropoff={dropoff} loaded={load} /> : !history && route}
      {extra && <small className="task-extra">{extra}</small>}</TaskMain>
    {task.review_hold ? <CircleAlert size={14} className="review" aria-label={t("İnceleme bekliyor")} /> : <i />}
    <span className={`priority-chip ${task.priority.toLowerCase()}`} title={t("Öncelik: {p}", { p: labels[task.priority] })}>
      <PriorityBars level={{ LOW: 1, MEDIUM: 2, HIGH: 3 }[task.priority]} /><span className="sr-only">{labels[task.priority]}</span></span>
    {cancel && (task.cancel_pending
      ? <span className="task-cancel pending" title={t("İptal ediliyor: robotun durduğu teyit ediliyor")} role="status">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /><span className="sr-only">{t("İptal ediliyor")}</span></span>
      : task.cancellable && cancel.enabled
        ? <button type="button" className="task-cancel" aria-label={t("Görevi iptal et: {id}", { id: task.task_id })} title={t("Görevi iptal et")}
            onClick={() => onCancel?.("ask")}><X size={14} /></button>
        : <span className="task-cancel locked" title={!cancel.enabled ? t("Görev girişi kapalı; iptal gönderilemez")
            : task.priority === "HIGH" ? t("Yüksek öncelikli görev iptal edilemez")
              : t("Yük alındı veya robot alıma gitmiyor; iptal edilemez")}><Lock size={12} aria-hidden="true" /></span>)}
    {cancel?.state?.phase === "error" && <small className="task-cancel-error" role="alert">{cancel.state.message}</small>}
  </li>;
}

/** Shared operator-cancel flow: one confirmation at a time, keyed by task. */
export function useTaskCancel(fleet: Fleet | null) {
  const [cancelState, setCancelState] = useState<CancelState>();
  const onCancel = (taskId: string) => async (action: "ask" | "confirm" | "dismiss") => {
    if (action === "ask") return setCancelState({ taskId, phase: "confirm" });
    if (action === "dismiss" || !fleet) return setCancelState(undefined);
    setCancelState({ taskId, phase: "sending" });
    try {
      await requestCancel(taskId, fleet.source_session_id);
      setCancelState(undefined);
    } catch (error) {
      setCancelState({ taskId, phase: "error", message: error instanceof Error ? error.message : t("İptal isteği doğrulanamadı") });
    }
  };
  return [cancelState, onCancel] as const;
}

export function ActiveTasks({ fleet, connected, composer, layout, commands = false }: {
  fleet: Fleet | null; connected: boolean; composer: ReactNode; layout?: GridLayout; commands?: boolean;
}) {
  const [cancelState, onCancel] = useTaskCancel(fleet);
  const tasks = (fleet?.tasks ?? []).filter(task => !terminal.has(task.status));
  const running = tasks.filter(task => !waiting.has(task.status)).length;
  return <section className="card side-panel active-tasks" aria-labelledby="active-tasks-heading">
    <div className="side-heading"><h2 id="active-tasks-heading"><ClipboardList size={15} aria-hidden="true" /> {t("Aktif görevler")}</h2>
      <span className="task-counts" title={connected ? t("Yürütülen · kuyrukta") : t("Son eşitleme")}>
        <Truck size={13} aria-label={t("Yürütülen")} />{running}<Clock size={13} aria-label={t("Kuyrukta")} />{tasks.length - running}</span></div>
    {composer}
    {tasks.length ? <ul className="task-rows">
      {tasks.map(task => <TaskRow key={task.task_id} task={task} layout={layout} mapFrame={fleet!.map_frame}
        cancel={{ enabled: connected && commands, state: cancelState?.taskId === task.task_id ? cancelState : undefined }}
        onCancel={onCancel(task.task_id)} extra={isRequeued(task)
          ? <><SkipForward size={11} aria-hidden="true" />{t("Kesildi, yeniden kuyrukta")}</> : undefined} />)}
    </ul> : <p className="side-empty">{t("Aktif görev yok")}</p>}
  </section>;
}

export function RecentResults({ fleet, connected, layout, limit = 4 }: {
  fleet: Fleet | null; connected: boolean; layout?: GridLayout; limit?: number;
}) {
  const done = (fleet?.tasks ?? []).filter(task => terminal.has(task.status)).sort(byFinishedDesc);
  const completed = done.filter(task => task.status === "COMPLETED").length;
  return <section className="card side-panel recent-results" aria-labelledby="recent-heading">
    <div className="side-heading"><h2 id="recent-heading"><History size={15} aria-hidden="true" /> {t("Son sonuçlar")}</h2>
      <span className="task-counts" title={connected ? t("Snapshot'taki tamamlanan · tamamlanmayan") : t("Son eşitleme")}>
        <i className="dot good" aria-hidden="true" />{completed}<i className="dot bad" aria-hidden="true" />{done.length - completed}</span></div>
    {done.length ? <ul className="task-rows">
      {done.slice(0, limit).map(task => <TaskRow key={task.task_id} task={task} layout={layout} mapFrame={fleet!.map_frame} />)}
    </ul> : <p className="side-empty">{t("Sonuçlanan görev yok")}</p>}
  </section>;
}
