import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, BatteryCharging, Bot, CircleCheck, CircleSlash, CircleX, ClipboardList, History, ListChecks, Package, PackageOpen, PlugZap,
} from "lucide-react";
import type { GridLayout } from "./scene/gridLayout";
import { pointName, shortName } from "./Overview";
import { robotLoad } from "./LoadStatus";
import type { Fleet, Robot, Task } from "./fleet";
import type { Telemetry } from "./scene/telemetry";
import { robotIdentityColor } from "./scene/robotIdentity";
import {
  BatteryRing, EmptyState, MeasurementDetails, ownedStations, planStatus, ReliabilityBadge, robotTileState, StateChip, StationOwnership, TelemetryWarning,
} from "./Operations";
import { byFinishedDesc, currentBattery, displayNumber, durationLabel, labels, percentLabel, poseLabel, robotReliability, taskDurations, telemetryAge } from "./presentation";
import { t } from "./i18n";
import { RobotSpeed } from "./RobotSpeed";
import { RobotDemoSoc } from "./RobotDemoSoc";

const finished = new Set(["COMPLETED", "FAILED", "CANCELED"]);
const resultIcon = { COMPLETED: CircleCheck, CANCELED: CircleSlash, FAILED: CircleX } as const;
const RECENT_LIMIT = 5;

/** Per-robot results derived from the finished tasks the snapshot carries; no backend aggregate exists. */
export function robotScorecard(tasks: readonly Task[], robotId: string) {
  const mine = tasks.filter(task => task.assigned_robot_id === robotId && finished.has(task.status));
  const count = (status: string) => mine.filter(task => task.status === status).length;
  let execution = 0, timed = 0, energy = 0, metered = 0;
  for (const task of mine) {
    const run = taskDurations(task).execution;
    if (run !== null) { execution += run; timed++; }
    if (task.start_energy_wh !== null && task.end_energy_wh !== null && task.start_energy_wh >= task.end_energy_wh) {
      energy += task.start_energy_wh - task.end_energy_wh; metered++;
    }
  }
  const completedRuns = mine.filter(task => task.status === "COMPLETED")
    .map(task => taskDurations(task).execution).filter((run): run is number => run !== null);
  // Newest first when the FM sim clock stamped the finish; unstamped records keep snapshot order at the end.
  const recent = [...mine].sort(byFinishedDesc).slice(0, RECENT_LIMIT);
  return {
    total: mine.length, completed: count("COMPLETED"), canceled: count("CANCELED"), failed: count("FAILED"),
    execution: timed ? execution : null, timed, energy: metered ? energy : null, metered,
    average: completedRuns.length ? completedRuns.reduce((sum, run) => sum + run, 0) / completedRuns.length : null,
    recent,
  };
}

function Counts({ card }: { card: ReturnType<typeof robotScorecard> }) {
  return <span className="robot-counts">
    <span className="ok" title={t("Başarılı")}><CircleCheck size={11} aria-hidden="true" /><span className="sr-only">{t("Başarılı")} </span>{card.completed}</span>
    <span className="cx" title={t("İptal")}><CircleSlash size={11} aria-hidden="true" /><span className="sr-only">{t("İptal")} </span>{card.canceled}</span>
    <span className="bad" title={t("Başarısız")}><CircleX size={11} aria-hidden="true" /><span className="sr-only">{t("Başarısız")} </span>{card.failed}</span>
  </span>;
}

function Load({ robot }: { robot: Robot | undefined }) {
  if (robot?.loaded === true) return <span className="task-load"><Package size={11} aria-hidden="true" />{t("Yüklü")}</span>;
  if (robot?.loaded === false) return <span className="task-load"><PackageOpen size={11} aria-hidden="true" />{t("Yüksüz")}</span>;
  return null;
}

function RobotRow({ id, robot, connected, tasks, onOpen, layout, mapFrame }: {
  id: string; robot: Robot | undefined; connected: boolean; tasks: readonly Task[]; onOpen: () => void; layout?: GridLayout; mapFrame: string;
}) {
  const active = robot?.active_task_id ? tasks.find(task => task.task_id === robot.active_task_id) : undefined;
  const pickup = active && pointName(active.pickup, layout, mapFrame);
  const dropoff = active && pointName(active.dropoff, layout, mapFrame);
  const soc = robot ? currentBattery(robot, connected) : null;
  const state = robotTileState(robot, connected);
  const card = robotScorecard(tasks, id);
  return <li>
    <button type="button" className="robot-row" data-state={state.tone} aria-label={t("Robot seç: {id}", { id })} onClick={onOpen}
      title={`${id} · ${state.label}`}>
      <BatteryRing soc={soc} size={38} loaded={robotLoad(robot, connected) === true}><Bot size={16} style={{ color: robotIdentityColor(id) }} /></BatteryRing>
      <span className="robot-row-main">
        <span className="robot-row-top"><strong>{shortName(id)}</strong><StateChip robot={robot} connected={connected} /></span>
        <span className="robot-row-sub">
          {robot?.charging === "CHARGING" && connected
            && <span className="task-load"><PlugZap size={11} aria-hidden="true" />{robot.charging_station_id ?? t("Şarj")}</span>}
          {robot?.active_task_id && (pickup && dropoff
            ? <span className="task-route" title={`${t("Aktif görev")} · ${robot.active_task_id}`}><ArrowUpFromLine size={11} aria-label={t("Alım")} />{pickup}
                <ArrowDownToLine size={11} aria-label={t("Teslim")} />{dropoff}</span>
            : <span title={t("Aktif görev")}><ClipboardList size={11} aria-hidden="true" />{robot.active_task_id.replace(/^web-/, "")}</span>)}
          <span className="robot-tile-soc">{soc === null ? "—" : percentLabel(soc, 0)}</span>
          <Counts card={card} />
        </span>
      </span>
    </button>
  </li>;
}

function RobotDetail({ id, robot, tf, connected, fleet, onBack, speedControl, demoBatterySoc }: {
  id: string; robot: Robot | undefined; tf?: Telemetry; connected: boolean; fleet: Fleet | null;
  onBack: () => void; speedControl: boolean; demoBatterySoc: boolean;
}) {
  const state = robotTileState(robot, connected);
  const soc = robot ? currentBattery(robot, connected) : null;
  const energy = robot && connected && robot.battery_reliability === "LIVE" ? robot.battery_energy_wh : null;
  const reliability = robot ? robotReliability(robot, connected) : null;
  const age = robot && reliability && telemetryAge(robot.status_age_sec, reliability);
  const card = robotScorecard(fleet?.tasks ?? [], id);
  return <article className="robot-details robot-detail" aria-labelledby="robot-detail-heading" data-state={state.tone}>
    <header className="task-detail-head">
      <button type="button" className="icon-button" onClick={onBack} aria-label={t("Robot listesine dön")} title={t("Robot listesine dön")} autoFocus>
        <ArrowLeft size={15} /></button>
      <h3 id="robot-detail-heading">{id}</h3>
      <StateChip robot={robot} connected={connected} />
      {/* A non-live robot already shows its reliability in the state chip; repeat only the age. */}
      {reliability === "LIVE" && <span className="robot-detail-live" title={t("Ürün telemetrisi · {age}", { age: age ?? "—" })}><ReliabilityBadge value={reliability} /></span>}
    </header>
    {robot && <div className="robot-detail-warning"><TelemetryWarning robot={robot} connected={connected} /></div>}

    <section className="detail-section" aria-label={t("Batarya")}>
      <h4><BatteryCharging size={12} aria-hidden="true" />Batarya
        <span>{robot ? connected ? labels[robot.charging] : t("Kullanılamıyor") : "—"}
          {connected && robot?.charging_station_id && ` · ${robot.charging_station_id}`}</span></h4>
      <p className="detail-big">{soc === null ? <strong>{t("Kullanılamıyor")}</strong> : <strong role="meter" aria-label={t("Batarya SoC")} aria-valuenow={soc}
        aria-valuemin={0} aria-valuemax={100}>{percentLabel(soc)}</strong>}{energy !== null && t("{e} Wh kaldı", { e: displayNumber(energy, 2) })}</p>
      {soc !== null && <div className="detail-soc" aria-hidden="true"><i className="left" style={{ width: `${soc}%` }} /></div>}
    </section>

    {demoBatterySoc && fleet && <RobotDemoSoc id={id}
      session={fleet.source_session_id} live={reliability === "LIVE" && robot?.battery_reliability === "LIVE"} />}

    <section className="detail-section" aria-label={t("Şimdi")}>
      <h4><ClipboardList size={12} aria-hidden="true" />{t("Şimdi")}</h4>
      <dl className="robot-now">
        <dt>{connected ? t("Aktif görev") : t("Görev · son eşitleme")}</dt><dd>{robot?.active_task_id ?? "—"} <Load robot={robot} /></dd>
        <dt title={t("Snapshot alınırken kaynağın bildirdiği alım yaşı")}>{t("Ürün telemetrisi")}</dt><dd>{age ?? "—"}</dd>
        <dt>{t("Ürün pozu")}</dt><dd>{poseLabel(robot?.pose ?? null)}</dd>
        <dt>{t("TF poz durumu")}</dt><dd data-testid="tf-status">{tf?.status ?? "NO_DATA"}</dd>
        <dt>{t("Gözlemlenen Nav2 planı")}</dt><dd data-testid="plan-status">{planStatus(tf?.path)}</dd>
      </dl>
    </section>

    {speedControl && fleet && <RobotSpeed id={id}
      session={fleet.source_session_id} live={reliability === "LIVE"} />}

    <section className="detail-section" aria-label={t("Görev karnesi")}>
      <h4><ListChecks size={12} aria-hidden="true" />{t("Görev karnesi")}<span>{t("{n} görev", { n: card.total })}</span></h4>
      <dl className="robot-score">
        <div className="ok"><dt>{t("Başarılı")}</dt><dd>{card.completed}</dd></div>
        <div className="cx"><dt>{t("İptal")}</dt><dd>{card.canceled}</dd></div>
        <div className="bad"><dt>{t("Başarısız")}</dt><dd>{card.failed}</dd></div>
      </dl>
      <dl className="robot-now">
        <dt title={t("Bitmiş görevlerin yürütme süreleri toplamı (ROS zamanı)")}>{t("Yürütme")}</dt>
        <dd>{durationLabel(card.execution)}{card.timed < card.total && card.execution !== null && <small> · {t("{a}/{b} kayıtlı", { a: card.timed, b: card.total })}</small>}</dd>
        <dt title={t("Atama ile sonuç arasındaki Battery Simulator farklarının toplamı")}>{t("Harcanan enerji")}</dt>
        <dd>{card.energy === null ? "—" : `${displayNumber(card.energy, 1)} Wh`}{card.metered < card.total && card.energy !== null && <small> · {t("{a}/{b} ölçümlü", { a: card.metered, b: card.total })}</small>}</dd>
        <dt>{t("Ort. başarılı görev")}</dt><dd>{durationLabel(card.average)}</dd>
      </dl>
    </section>

    <section className="detail-section" aria-label={t("Son görevler")}>
      <h4><History size={12} aria-hidden="true" />{t("Son görevler")}</h4>
      {card.recent.length ? <ul className="robot-recent">{card.recent.map(task => {
        const Icon = resultIcon[task.status as keyof typeof resultIcon] ?? CircleX;
        return <li key={task.task_id} data-status={task.status.toLowerCase()} title={task.task_id}>
          <Icon size={12} aria-hidden="true" /><span>{task.task_id.replace(/^web-/, "")}</span>
          <span>{task.status === "COMPLETED" ? durationLabel(taskDurations(task).execution) : labels[task.status] ?? task.status}</span></li>;
      })}</ul> : <p className="detail-note">{t("Bu robotun bitmiş görevi yok.")}</p>}
    </section>

    <div className="robot-detail-more">
      <StationOwnership resources={ownedStations(robot, fleet?.stations ?? [])} connected={connected} />
      <MeasurementDetails robot={robot} tf={tf} />
    </div>
  </article>;
}

/** Robots tab (C5, approved 3 Dec 2026): list with per-robot results, click opens the full detail. */
export function RobotsPanel({ fleet, robotIds, connected, selected, open, onOpen, onBack, tfRobots, layout, demoBatterySoc }: {
  fleet: Fleet | null; robotIds: string[]; connected: boolean; selected?: string; open: boolean; layout?: GridLayout;
  onOpen: (id: string) => void; onBack: () => void; tfRobots?: ReadonlyMap<string, Telemetry>;
  demoBatterySoc: boolean;
}) {
  const robots = new Map((fleet?.robots ?? []).map(robot => [robot.robot_id, robot]));
  const tasks = fleet?.tasks ?? [];
  const truncated = fleet ? Math.max(fleet.task_counts.total - tasks.length, 0) : 0;
  return <section className="card side-panel tasks-panel robots-panel" aria-labelledby="robots-panel-heading">
    <div className="side-heading"><h2 id="robots-panel-heading"><Bot size={15} aria-hidden="true" /> {t("Robotlar")}</h2>
      <span title={t("Robot sayısı")}>{robotIds.length}</span></div>
    <div className="tasks-scroll">
      {open && selected ? <RobotDetail key={`${fleet?.backend_session_id}/${fleet?.source_session_id}/${selected}`}
        id={selected} robot={robots.get(selected)} tf={tfRobots?.get(selected)} connected={connected}
        fleet={fleet} onBack={onBack} speedControl={!!layout?.robot_chassis_scale} demoBatterySoc={demoBatterySoc} />
        : robotIds.length ? <ul className="robot-rows">{robotIds.map(id => <RobotRow key={id} id={id} robot={robots.get(id)}
          connected={connected} tasks={tasks} onOpen={() => onOpen(id)} layout={layout} mapFrame={fleet?.map_frame ?? "map"} />)}</ul>
          : <EmptyState title={t("Robot kaydı yok")} detail={t("Yetkili filo snapshot’ı bekleniyor.")} />}
      {truncated > 0 && <p className="tasks-note">{t("Görev sayıları snapshot'taki {n} görevden; {old} eski kayıt dahil değil.", { n: tasks.length, old: truncated })}</p>}
    </div>
  </section>;
}
