import {
  Activity, ArrowDownToLine, ArrowUpFromLine, BatteryCharging, Bot, CircleAlert, CircleCheck, CircleX, ClipboardList,
  Clock, History, ListChecks, Lock, ParkingSquare, PlugZap, ShieldCheck, SkipForward, Truck, UserCheck, Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Fleet, Pose } from "./fleet";
import type { GridLayout } from "./scene/gridLayout";
import { robotIdentityColor } from "./scene/robotIdentity";
import { labels } from "./presentation";
import { PriorityBars } from "./TaskComposer";

const shortName = (id: string) => id.replace(/^robot_/, "");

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
  return <dl className="card metrics" aria-label="Filo göstergeleri">
    <Stat label="Toplam robot" value={fleet?.robots.length ?? null} description="Toplam robot" tone="neutral" icon={Bot} />
    <Stat label="Canlı telemetri" value={live} tone={live !== null && live === fleet?.robots.length ? "good" : "warn"}
      description="Doğrulanmış kaynak. Canlı ürün telemetrisi bulunan robotların sayısı." icon={Activity} />
    <Stat label="Görevler" value={fleet?.task_counts.active ?? null} total={fleet?.task_counts.total} tone="active"
      description={`Aktif / toplam görev${connected ? "" : " · son eşitleme"}`} icon={ListChecks} />
    <Stat label="Şarjda" value={charging} tone="charge"
      description="Doğrulanmış C4 ölçümü. Şarj olduğu doğrulanan robotların sayısı." icon={BatteryCharging} />
  </dl>;
}

const terminal = new Set(["COMPLETED", "FAILED", "PREEMPTED", "CANCELED"]);
const statusIcon: Record<string, typeof Bot> = {
  QUEUED: Clock, ASSIGNED: UserCheck, EXECUTING: Truck,
  COMPLETED: CircleCheck, FAILED: CircleX, PREEMPTED: SkipForward, CANCELED: CircleX,
};
const stationGroups = [
  { type: "CHARGING", label: "Şarj", icon: Zap },
  { type: "PARKING", label: "Park", icon: ParkingSquare },
  { type: "SAFE_WAITING", label: "Güvenli bekleme", icon: ShieldCheck },
] as const;

export function StationStrip({ fleet, connected }: { fleet: Fleet | null; connected: boolean }) {
  const stations = fleet?.stations ?? [];
  const free = stations.filter(station => station.state === "FREE").length;
  return <section className="card side-panel station-strip" aria-labelledby="stations-heading">
    <div className="side-heading"><h2 id="stations-heading"><PlugZap size={15} aria-hidden="true" /> İstasyonlar</h2>
      <span title={connected ? "Boş / toplam istasyon" : "Son eşitleme"}>{free}/{stations.length}</span></div>
    {stations.length ? <div className="station-groups">
      {stationGroups.map(({ type, label, icon: Icon }) => {
        const group = stations.filter(station => station.station_type === type);
        if (!group.length) return null;
        return <div className="station-group" key={type}>
          <span className="station-group-icon" title={label}><Icon size={15} aria-label={label} /></span>
          <ul aria-label={`${label} istasyonları`}>{group.map(station => {
            const owner = station.occupied_by_robot_id ?? station.reserved_by_robot_id;
            const charging = connected && station.charging === "CHARGING" && station.charging_robot_id === owner;
            const title = [station.station_id, labels[station.state], owner, charging && labels.CHARGING,
              !connected && "son eşitleme"].filter(Boolean).join(" · ");
            return <li key={station.station_id} className="station-cell" data-state={station.state.toLowerCase()}
              data-stale={!connected || undefined} title={title} aria-label={title}>
              {station.state === "BLOCKED" ? <Lock size={11} aria-hidden="true" />
                : charging ? <Zap size={11} aria-hidden="true" style={{ color: owner ? robotIdentityColor(owner) : undefined }} />
                  : owner ? <b style={{ color: robotIdentityColor(owner) }}>{shortName(owner)[0].toUpperCase()}</b> : null}
            </li>;
          })}</ul>
        </div>;
      })}
    </div> : <p className="side-empty">İstasyon kaydı yok</p>}
  </section>;
}

function pointName(pose: Pose | null, layout: GridLayout | undefined, mapFrame: string) {
  if (!pose || !layout || pose.frame_id !== mapFrame) return undefined;
  const point = layout.transfer_points.find(point => point.pose.x === pose.x && point.pose.y === pose.y);
  return point && (point.label ?? point.id);
}

function TaskRow({ task, layout, mapFrame }: { task: Fleet["tasks"][number]; layout?: GridLayout; mapFrame: string }) {
  const Icon = statusIcon[task.status] ?? Clock;
  const status = labels[task.status] ?? task.status;
  const pickup = pointName(task.pickup, layout, mapFrame);
  const dropoff = pointName(task.dropoff, layout, mapFrame);
  return <li data-status={task.status.toLowerCase()} title={`${task.task_id} · ${status}`}>
    <Icon size={15} aria-label={status} />
    <span className="task-main">
      <span><strong>{task.assigned_robot_id ? shortName(task.assigned_robot_id) : task.status === "QUEUED" ? "Kuyrukta" : "—"}</strong>
        <small className="task-id">{task.task_id.replace(/^web-/, "")}</small></span>
      {pickup && dropoff && <small className="task-route"><ArrowUpFromLine size={11} aria-label="Alım" />{pickup}
        <ArrowDownToLine size={11} aria-label="Teslim" />{dropoff}</small>}</span>
    {task.review_hold ? <CircleAlert size={14} className="review" aria-label="İnceleme bekliyor" /> : <i />}
    <span className={`priority-chip ${task.priority.toLowerCase()}`} title={`Öncelik: ${labels[task.priority]}`}>
      <PriorityBars level={{ LOW: 1, MEDIUM: 2, HIGH: 3 }[task.priority]} /><span className="sr-only">{labels[task.priority]}</span></span>
  </li>;
}

export function ActiveTasks({ fleet, connected, composer, layout }: {
  fleet: Fleet | null; connected: boolean; composer: ReactNode; layout?: GridLayout;
}) {
  const tasks = (fleet?.tasks ?? []).filter(task => !terminal.has(task.status));
  const running = tasks.filter(task => task.status !== "QUEUED").length;
  return <section className="card side-panel active-tasks" aria-labelledby="active-tasks-heading">
    <div className="side-heading"><h2 id="active-tasks-heading"><ClipboardList size={15} aria-hidden="true" /> Aktif görevler</h2>
      <span className="task-counts" title={connected ? "Yürütülen · kuyrukta" : "Son eşitleme"}>
        <Truck size={13} aria-label="Yürütülen" />{running}<Clock size={13} aria-label="Kuyrukta" />{tasks.length - running}</span></div>
    {composer}
    {tasks.length ? <ul className="task-rows">
      {tasks.map(task => <TaskRow key={task.task_id} task={task} layout={layout} mapFrame={fleet!.map_frame} />)}
    </ul> : <p className="side-empty">Aktif görev yok</p>}
  </section>;
}

export function RecentResults({ fleet, connected, layout, limit = 4 }: {
  fleet: Fleet | null; connected: boolean; layout?: GridLayout; limit?: number;
}) {
  const done = (fleet?.tasks ?? []).filter(task => terminal.has(task.status));
  const completed = done.filter(task => task.status === "COMPLETED").length;
  return <section className="card side-panel recent-results" aria-labelledby="recent-heading">
    <div className="side-heading"><h2 id="recent-heading"><History size={15} aria-hidden="true" /> Son sonuçlar</h2>
      <span className="task-counts" title={connected ? "Snapshot'taki tamamlanan · tamamlanmayan" : "Son eşitleme"}>
        <i className="dot good" aria-hidden="true" />{completed}<i className="dot bad" aria-hidden="true" />{done.length - completed}</span></div>
    {done.length ? <ul className="task-rows">
      {done.slice(0, limit).map(task => <TaskRow key={task.task_id} task={task} layout={layout} mapFrame={fleet!.map_frame} />)}
    </ul> : <p className="side-empty">Sonuçlanan görev yok</p>}
  </section>;
}
