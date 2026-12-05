import type { ReactNode } from "react";
import { BatteryCharging, Bot, ChevronRight, CircleAlert, Package, Radio } from "lucide-react";
import { robotLoad } from "./LoadStatus";
import { robotVisualState, type RobotVisualState } from "./scene/robotPresentation";
import type { Telemetry } from "./scene/telemetry";
import type { Fleet, Reliability, Robot } from "./fleet";
import { currentBattery, displayNumber, labels, percentLabel, poseLabel, reliabilityLabel, robotReliability, simTime, telemetryAge } from "./presentation";
import { t } from "./i18n";

export function ReliabilityBadge({ value }: { value: Reliability }) {
  return <span className={`status-badge ${value.toLowerCase()}`}><i />{reliabilityLabel[value]}</span>;
}

function Battery({ robot, connected }: { robot: Robot; connected: boolean }) {
  const soc = currentBattery(robot, connected);
  return (
    <div className="battery">
      <div className="battery-line"><span><BatteryCharging size={15} /> {t("Batarya")}</span>
        <strong>{soc === null ? t("Kullanılamıyor") : percentLabel(soc)}</strong></div>
      <div className={`battery-track ${soc === null ? "unknown" : ""}`}
        role={soc === null ? undefined : "meter"} aria-label={t("Batarya SoC")} aria-valuenow={soc ?? undefined}
        aria-valuemin={0} aria-valuemax={100}>
        {soc !== null && <div style={{ width: `${soc}%` }} />}
      </div>
    </div>
  );
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty"><Radio size={24} /><strong>{title}</strong><p>{detail}</p></div>;
}

export function ownedStations(robot: Robot | undefined, stations: Fleet["stations"]) {
  return robot ? stations.filter(station => station.reserved_by_robot_id === robot.robot_id ||
    station.occupied_by_robot_id === robot.robot_id) : [];
}

export function planStatus(plan: Telemetry["path"] | undefined) {
  return plan?.points ? <>{t("Güncel")} <small className="tag" title={t("Aktif Nav2 hedefiyle ilişki doğrulanmadı")}>{t("Durum B")}</small></>
    : plan ? t("Bayat / Gizli") : t("Plan yok");
}

export function TelemetryWarning({ robot, connected }: { robot: Robot; connected: boolean }) {
  if (connected && robot.telemetry === "LIVE" && robot.pose_reliability === "LIVE" && robot.battery_reliability === "LIVE") return null;
  return <div className="detail-warning"><CircleAlert size={16} /><span>
    {robot.telemetry === "BLOCKED" ? t("Kaynak oturumu değişti. Telemetri blokeli.")
      : !connected ? t("Ürün akışı kesildi. Görev ve durum son eşitlemeden.")
        : t("Ürün telemetrisi, poz veya batarya ölçümünün güncelliği doğrulanamadı.")}
  </span></div>;
}

export function StationOwnership({ resources, connected }: { resources: Fleet["stations"]; connected: boolean }) {
  if (!resources.length) return null;
  return <details className="measurement-details" open>
    <summary>{t("İstasyon sahipliği")}{connected ? "" : t(" · son eşitleme")}</summary>
    {resources.map(station => <dl className="detail-grid" key={station.station_id}>
      <div><dt>{t("İstasyon")}</dt><dd>{station.station_id} · {labels[station.state]}</dd></div>
      <div><dt>{t("Rezerve eden")}</dt><dd>{station.reserved_by_robot_id ?? "—"}</dd></div>
      <div><dt>{t("İşgal eden")}</dt><dd>{station.occupied_by_robot_id ?? "—"}</dd></div>
    </dl>)}
  </details>;
}

export function MeasurementDetails({ robot, tf }: { robot: Robot | undefined; tf?: Telemetry }) {
  const pose = tf?.pose;
  const plan = tf?.path;
  return <details className="measurement-details" open>
    <summary>{t("Konum ve ölçüm zamanı")}</summary>
    <dl className="detail-grid">
      <div><dt>{t("TF konumu (x, y)")}</dt><dd>{poseLabel(pose ?? null)}</dd></div>
      <div><dt>{t("TF yönü (yaw)")}</dt><dd>{pose ? `${displayNumber(pose.yaw, 3)} rad` : t("Ölçüm yok")}</dd></div>
      <div><dt>{t("TF ölçümü")}</dt><dd>{simTime(pose?.stamp_ns ?? null)}</dd></div>
      {robot && <>
        <div><dt>{t("Son ürün pozu")}</dt><dd>{poseLabel(robot.pose)}</dd></div>
        <div><dt>{t("Ürün ölçümü")}</dt><dd>{simTime(robot.status_sim_ns)}</dd></div>
        <div><dt>{t("Batarya ölçümü")}</dt><dd>{simTime(robot.battery_sim_ns)}</dd></div>
      </>}
      {plan?.points && <div><dt>{t("Nav2 plan ölçümü")}</dt><dd>{simTime(plan.stamp)}</dd></div>}
    </dl>
  </details>;
}

export function RobotDetails({ robot, robotId, tf, connected, stations = [], controls }: {
  robot: Robot | undefined; robotId?: string; tf?: Telemetry; connected: boolean; stations?: Fleet["stations"];
  controls?: ReactNode;
}) {
  const age = robot && telemetryAge(robot.status_age_sec, robotReliability(robot, connected));
  const resources = ownedStations(robot, stations);
  const tfFields = robotId && <>
    <dl className="detail-grid tf-fields">
      <div><dt>{t("TF poz durumu")}</dt><dd data-testid="tf-status">{tf?.status ?? "NO_DATA"}</dd></div>
      <div><dt>{t("Gözlemlenen Nav2 planı")}</dt><dd data-testid="plan-status">{planStatus(tf?.path)}</dd></div>
    </dl>
    <MeasurementDetails robot={robot} tf={tf} />
  </>;
  return (
    <details className="card robot-details" open>
      <summary className="card-heading"><h2>{t("Robot ayrıntıları")}</h2><ChevronRight size={16} /></summary>
      {robot ? <div className="details-body">
        <div className="detail-identity"><span className="robot-icon"><Bot size={20} /></span>
          <div><h3>{robot.robot_id}</h3><p>{robot.state ? `${labels[robot.state]}${connected && robot.telemetry === "LIVE" ? "" : t(" · son kayıt")}` : t("Durum bilinmiyor")}</p></div>
          <ReliabilityBadge value={robotReliability(robot, connected)} /></div>
        <div className="details-scroll">
          <TelemetryWarning robot={robot} connected={connected} />
          <Battery robot={robot} connected={connected} />
          {controls}
          <dl className="detail-grid">
            <div><dt>{connected ? t("Aktif görev") : t("Görev · son eşitleme")}</dt><dd>{robot.active_task_id ?? "—"}</dd></div>
            <div><dt>{t("Şarj")}</dt><dd>{connected ? labels[robot.charging] : t("Kullanılamıyor")}
              {connected && robot.charging_station_id && <small>{robot.charging_station_id}</small>}</dd></div>
            {connected && robot.battery_energy_wh !== null && robot.battery_reliability === "LIVE" &&
              <div><dt>{t("Kalan enerji")}</dt><dd>{displayNumber(robot.battery_energy_wh, 2)} Wh</dd></div>}
            <div><dt>{t("Ürün telemetrisi")}</dt><dd title={t("Snapshot alınırken kaynağın bildirdiği alım yaşı")}>{age}</dd></div>
          </dl>
          <StationOwnership resources={resources} connected={connected} />
          {tfFields}
        </div>
      </div> : robotId ? <div className="details-body"><h3>{robotId}</h3>
        <p className="tf-note">{t("Ürün snapshot’ı bekleniyor.")}</p><div className="details-scroll">{tfFields}</div></div>
        : <EmptyState title={t("Robot verisi bekleniyor")} detail={t("Filo eşitlendiğinde bir robot seçebilirsin.")} />}
    </details>
  );
}

export type TileState = RobotVisualState | "stale";

export function robotTileState(robot: Robot | undefined, connected: boolean): { tone: TileState; label: string } {
  if (!robot) return { tone: "unknown", label: t("Veri bekleniyor") };
  const reliability = robotReliability(robot, connected);
  if (reliability !== "LIVE") return { tone: "stale", label: reliabilityLabel[reliability] };
  return robot.state ? { tone: robotVisualState(robot.state), label: labels[robot.state] } : { tone: "unknown", label: t("Durum bilinmiyor") };
}

/** Robot state chip; on a task with live Executor load it splits into state | load (C5, approved 5 Dec 2026). */
export function StateChip({ robot, connected }: { robot: Robot | undefined; connected: boolean }) {
  const state = robotTileState(robot, connected);
  const load = robotLoad(robot, connected);
  if (load === null) return <span className="state-chip">{state.label}</span>;
  return <span className="state-chip split"><span>{state.label}</span>
    <span className="chip-load" data-loaded={load}><Package size={11} aria-hidden="true" />{load ? t("Yüklü") : t("Yüksüz")}</span></span>;
}

export function BatteryRing({ soc, size = 44, children, loaded = false }: { soc: number | null; size?: number; children?: ReactNode; loaded?: boolean }) {
  const radius = (size - 6) / 2;
  const circumference = 2 * Math.PI * radius;
  return <span className="battery-ring" style={{ width: size, height: size }}>
    <svg className="ring" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={radius} className="ring-track" />
      {soc !== null && <circle cx={size / 2} cy={size / 2} r={radius} className="ring-fill"
        strokeDasharray={circumference.toFixed(2)} strokeDashoffset={(circumference * (1 - soc / 100)).toFixed(2)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
    {children}
    {loaded && <span className="ring-load" title={t("Yüklü")}><Package size={9} aria-hidden="true" /></span>}
  </span>;
}

/** Overview robot tiles; a click opens the robot in the Robots tab (C5 robots tab decision A, 3 Dec 2026). */
export function RobotTiles({ fleet, robotIds, connected, selected, onSelect }: {
  fleet: Fleet | null; robotIds: string[]; connected: boolean; selected?: string; onSelect: (id: string) => void;
}) {
  return <section className="card side-panel robot-tiles" aria-labelledby="robots-heading">
    <div className="side-heading"><h2 id="robots-heading"><Bot size={15} aria-hidden="true" /> {t("Robotlar")}</h2>
      <span title={t("Robot sayısı")}>{robotIds.length}</span></div>
    {robotIds.length ? <div className="robot-tile-grid">
      {robotIds.map(id => {
        const item = fleet?.robots.find(entry => entry.robot_id === id);
        const soc = item ? currentBattery(item, connected) : null;
        const state = robotTileState(item, connected);
        return <button key={id} type="button" className="robot-tile" data-state={state.tone}
          data-selected={selected === id || undefined} aria-label={t("Robot seç: {id}", { id })} onClick={() => onSelect(id)}
          title={t("{id} · {state} · ayrıntı Robotlar sekmesinde", { id, state: state.label })}>
          <BatteryRing soc={soc} loaded={robotLoad(item, connected) === true}><Bot size={18} /></BatteryRing>
          <span className="robot-tile-text">
            <span><strong>{id.replace(/^robot_/, "")}</strong>
              <small className="robot-tile-soc">{soc === null ? "—" : percentLabel(soc, 0)}</small></span>
            <StateChip robot={item} connected={connected} />
          </span>
        </button>;
      })}
    </div> : <EmptyState title={t("Robot kaydı yok")} detail={t("Yetkili filo snapshot’ı bekleniyor.")} />}
  </section>;
}

export function RobotList({ fleet, connected, selected, onSelect, tfRobots }: {
  fleet: Fleet | null; connected: boolean; selected: string | undefined; onSelect: (id: string) => void; tfRobots?: ReadonlyMap<string, Telemetry>;
}) {
  return <section className="fleet-panel" aria-labelledby="robots-heading">
    <div className="section-heading"><h2 id="robots-heading">{t("Filo robotları")}</h2>
      {fleet && <span className="tag">{t("{n} robot", { n: fleet.robots.length })}</span>}</div>
    {fleet?.robots.length ? <div className="robot-list">
      {fleet.robots.map((robot) => <button key={robot.robot_id} type="button" onClick={() => onSelect(robot.robot_id)}
        className="card robot-card" aria-pressed={selected === robot.robot_id} aria-label={t("Robot seç: {id}", { id: robot.robot_id })}>
        <div className="robot-card-top"><span className="robot-icon"><Bot size={20} /></span>
          <div><strong>{robot.robot_id}</strong><p>{robot.state ? `${labels[robot.state]}${connected && robot.telemetry === "LIVE" ? "" : t(" · son kayıt")}` : t("Durum bilinmiyor")}</p></div>
        </div>
        <Battery robot={robot} connected={connected} />
        <div className="robot-card-task"><span>{connected ? t("Aktif görev") : t("Görev · son eşitleme")}</span><strong>{robot.active_task_id ?? "—"}</strong></div>
        <div className="robot-card-status"><ReliabilityBadge value={robotReliability(robot, connected)} />
          {tfRobots && <small>TF · {tfRobots.get(robot.robot_id)?.status ?? "NO_DATA"}</small>}</div>
      </button>)}
    </div> : <div className="card"><EmptyState title={t("Robot kaydı yok")} detail={t("Yetkili filo snapshot’ı bekleniyor.")} /></div>}
  </section>;
}

export function TaskList({ fleet, connected }: { fleet: Fleet | null; connected: boolean }) {
  const tasks = fleet?.tasks ?? [];
  return <section className="card table-panel">
    <div className="card-heading"><div><h2>{t("Taşıma görevleri")}</h2><p>{connected ? t("Fleet Manager görev ve sahiplik kayıtları") : t("Görev kayıtları · son eşitleme")}</p></div>
      {fleet && <span className="tag">{t("{shown} / {total} kayıt", { shown: tasks.length, total: fleet.task_counts.total })}</span>}</div>
    {tasks.length ? <div className="table-scroll"><table><thead><tr>
      <th>{t("Görev")}</th><th>{t("Durum")}</th><th>{t("Öncelik")}</th><th>{t("Alım")}</th><th>{t("Bırakma")}</th><th>{t("Robot")}</th><th>{t("Kuyruk zamanı¹")}</th>
    </tr></thead><tbody>{tasks.map((task) => <tr key={task.task_id}>
      <th scope="row">{task.task_id}</th><td><span className={`status-badge ${task.status.toLowerCase()}`}>{labels[task.status] ?? task.status}</span>
        {task.review_hold && <small className="review">{t("İnceleme bekliyor")}</small>}</td>
      <td>{labels[task.priority]}</td><td>{poseLabel(task.pickup)}</td><td>{poseLabel(task.dropoff)}</td>
      <td>{task.assigned_robot_id ?? "—"}</td><td>{task.created_at_source_seconds === null ? "—"
        : t("{n} sn", { n: displayNumber(task.created_at_source_seconds, 2) })}</td>
    </tr>)}</tbody></table></div> : <EmptyState title={t("Görev kaydı yok")} detail={t("Taşıma görevleri yetkili kaynağa ulaştığında burada görünür.")} />}
    {tasks.length > 0 && <p className="table-footnote">{t("¹ Kaynakta saklanan ham zaman. Takvim saati olarak yorumlanmaz.")}</p>}
  </section>;
}

export function StationOverview({ fleet, connected }: { fleet: Fleet | null; connected: boolean }) {
  const stations = fleet?.stations ?? [];
  return <section className="card table-panel">
    <div className="card-heading"><div><h2>{t("İstasyonlar ve şarj")}</h2><p>{connected ? t("Rezervasyon yöneticisinin sahiplik kayıtları") : t("Rezervasyonlar · son eşitleme")}</p></div>
      {fleet && <span className="tag">{t("{n} istasyon", { n: stations.length })}</span>}</div>
    {stations.length ? <div className="table-scroll"><table><thead><tr>
      <th>{t("İstasyon")}</th><th>{t("Tip")}</th><th>{t("Rezervasyon")}</th><th>{t("Rezerve eden")}</th><th>{t("İşgal eden")}</th><th>{t("Şarj")}</th><th>{t("Konum")}</th>
    </tr></thead><tbody>{stations.map((station) => <tr key={station.station_id}>
      <th scope="row">{station.station_id}</th>
      <td>{station.station_type === "CHARGING" ? t("Şarj") : labels[station.station_type]}</td>
      <td><span className={`status-badge ${station.state.toLowerCase()}`}>{labels[station.state]}</span></td>
      <td>{station.reserved_by_robot_id ?? "—"}</td><td>{station.occupied_by_robot_id ?? "—"}</td>
      <td>{connected || station.charging === "NOT_APPLICABLE" ? labels[station.charging] : t("Kullanılamıyor")}
        {connected && station.charging_robot_id && <small>{station.charging_robot_id}</small>}</td>
      <td>{poseLabel(station.pose)}</td>
    </tr>)}</tbody></table></div> : <EmptyState title={t("İstasyon kaydı yok")} detail={t("Doğrulanmış filo konfigürasyonu bekleniyor.")} />}
    <p className="table-footnote">{t("Anlık şarj kuyruğu sırası kullanılamıyor.")}</p>
  </section>;
}
