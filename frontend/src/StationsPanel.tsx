import { ArrowLeft, ChevronUp, Info, Lock, MapPin, ParkingSquare, PlugZap, Plus, ShieldCheck, TriangleAlert, Users, Zap } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Fleet } from "./fleet";
import type { GridLayout } from "./scene/gridLayout";
import { robotIdentityColor } from "./scene/robotIdentity";
import { EmptyState } from "./Operations";
import { pointName, shortName } from "./Overview";
import { currentBattery, displayNumber, labels, poseLabel } from "./presentation";
import { WarehouseMinimap } from "./TaskTrace";

type Station = Fleet["stations"][number];

export const stationGroups = [
  { type: "CHARGING", label: "Şarj", icon: Zap },
  { type: "PARKING", label: "Park", icon: ParkingSquare },
  { type: "SAFE_WAITING", label: "Güvenli bekleme", icon: ShieldCheck },
] as const;
const typeLabel = (type: Station["station_type"]) => stationGroups.find(group => group.type === type)!.label;

/** A robot name that opens the robot in the Robots tab. */
function RobotLink({ id, onRobot, children }: { id: string; onRobot: (id: string) => void; children?: ReactNode }) {
  return <button type="button" className="robot-link" onClick={() => onRobot(id)} title={`Robotlar sekmesinde aç: ${id}`}>
    <i style={{ background: robotIdentityColor(id) }} aria-hidden="true" />{shortName(id)}{children}</button>;
}

function StateChip({ station }: { station: Station }) {
  return <span className="station-state" data-state={station.state.toLowerCase()}>
    {station.state === "BLOCKED" && <Lock size={10} aria-hidden="true" />}{labels[station.state]}</span>;
}

function chargingRobot(station: Station, fleet: Fleet | null, connected: boolean) {
  if (!connected || station.charging !== "CHARGING" || !station.charging_robot_id) return null;
  const robot = fleet?.robots.find(item => item.robot_id === station.charging_robot_id);
  return { id: station.charging_robot_id, soc: robot ? currentBattery(robot, connected) : null, robot };
}

function StationRow({ station, fleet, connected, onOpen }: {
  station: Station; fleet: Fleet | null; connected: boolean; onOpen: () => void;
}) {
  const owner = station.occupied_by_robot_id ?? station.reserved_by_robot_id;
  const charge = chargingRobot(station, fleet, connected);
  return <li>
    <button type="button" className="station-row" data-state={station.state.toLowerCase()} data-stale={!connected || undefined}
      aria-label={`İstasyon seç: ${station.station_id}`} onClick={onOpen}
      title={[station.station_id, labels[station.state], owner, charge && labels.CHARGING].filter(Boolean).join(" · ")}>
      <strong>{station.station_id}</strong>
      <span className="station-row-owner">{owner && <span className="robot-tag">
        {charge ? <Zap size={11} aria-hidden="true" style={{ color: robotIdentityColor(owner) }} />
          : <i style={{ background: robotIdentityColor(owner) }} aria-hidden="true" />}
        {shortName(owner)}{charge?.soc != null && <small>%{displayNumber(charge.soc, 0)}</small>}</span>}</span>
      <StateChip station={station} />
    </button>
  </li>;
}

function StationDetail({ station, fleet, connected, layout, onBack, onRobot }: {
  station: Station; fleet: Fleet | null; connected: boolean; layout?: GridLayout; onBack: () => void; onRobot: (id: string) => void;
}) {
  const charge = chargingRobot(station, fleet, connected);
  const energy = charge?.robot && charge.robot.battery_reliability === "LIVE" ? charge.robot.battery_energy_wh : null;
  const name = station.pose && fleet ? pointName(station.pose, layout, fleet.map_frame) : null;
  const others = (fleet?.stations ?? []).filter(item => item.station_id !== station.station_id && item.pose);
  const size = 0.6;
  return <article className="station-detail" aria-labelledby="station-detail-heading" data-state={station.state.toLowerCase()}>
    <header className="task-detail-head">
      <button type="button" className="icon-button" onClick={onBack} aria-label="İstasyon listesine dön" title="İstasyon listesine dön" autoFocus>
        <ArrowLeft size={15} /></button>
      <h3 id="station-detail-heading">{station.station_id}</h3>
      <StateChip station={station} />
      <span className="station-type">{typeLabel(station.station_type)}</span>
    </header>
    {!connected && <p className="detail-note station-stale">Bağlantı yok; rezervasyonlar son eşitlemeden.</p>}

    <section className="detail-section" aria-label="Sahiplik">
      <h4><Users size={12} aria-hidden="true" />Sahiplik</h4>
      <dl className="robot-now">
        <dt>Rezerve eden</dt><dd>{station.reserved_by_robot_id ? <RobotLink id={station.reserved_by_robot_id} onRobot={onRobot} /> : "—"}</dd>
        <dt>İşgal eden</dt><dd>{station.occupied_by_robot_id ? <RobotLink id={station.occupied_by_robot_id} onRobot={onRobot} /> : "—"}</dd>
      </dl>
      {station.state === "BLOCKED" && <p className="detail-note">Blokeli istasyon operatör incelemesi gerektirir; FM bu istasyona atama yapmaz.</p>}
      {station.state === "RELEASING" && <p className="detail-note">Robotun fiziksel olarak ayrıldığı teyit edilene kadar serbest bırakılmaz.</p>}
    </section>

    {station.station_type === "CHARGING" && <section className="detail-section" aria-label="Şarj">
      <h4><PlugZap size={12} aria-hidden="true" />Şarj<span>{connected ? labels[station.charging] : "Kullanılamıyor"}</span></h4>
      {charge ? <>
        <p className="detail-big">{charge.soc === null ? <strong>—</strong> : <strong role="meter" aria-label="Şarj olan robotun SoC değeri"
          aria-valuenow={charge.soc} aria-valuemin={0} aria-valuemax={100}>%{displayNumber(charge.soc)}</strong>}
          <RobotLink id={charge.id} onRobot={onRobot} /></p>
        {charge.soc !== null && <div className="detail-soc" aria-hidden="true"><i className="left" style={{ width: `${charge.soc}%` }} /></div>}
        {energy !== null && <p className="detail-legend"><span>Kalan enerji {displayNumber(energy, 1)} Wh</span></p>}
      </> : <p className="detail-note">Şu an şarj olan robot yok.</p>}
      <p className="detail-note"><Info size={11} aria-hidden="true" /> Şarj sırası Fleet Manager snapshot'ında yayınlanmıyor; burada gösterilmez.</p>
    </section>}

    <section className="detail-section" aria-label="Konum">
      <h4><MapPin size={12} aria-hidden="true" />Konum</h4>
      <dl className="robot-now">
        {name && name !== station.station_id && <><dt>Yer adı</dt><dd>{name}</dd></>}
        <dt>Poz</dt><dd>{poseLabel(station.pose)}</dd>
      </dl>
      {station.pose && <WarehouseMinimap layout={layout} className="trace-minimap station-minimap"
        points={[station.pose, ...others.map(item => item.pose!)].map(pose => [pose.x, pose.y] as [number, number])}
        label={`Depo üstten görünüm; ${station.station_id} işaretli`}>
        {({ sx, sy }) => <>
          {others.map(item => <rect key={item.station_id} className="station-other" x={sx(item.pose!.x) - size / 2}
            y={sy(item.pose!.y) - size / 2} width={size} height={size} />)}
          <circle className="station-here" cx={sx(station.pose!.x)} cy={sy(station.pose!.y)} r={0.55} />
        </>}
      </WarehouseMinimap>}
    </section>
  </article>;
}

// Accepts a Turkish decimal comma; an empty or malformed value is "not entered", never zero.
const parseMetres = (value: string) => {
  const text = value.trim().replace(",", ".").replace("−", "-");
  return text && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
};
const inside = (b: { x_min: number; x_max: number; y_min: number; y_max: number }, x: number, y: number) =>
  x >= b.x_min && x <= b.x_max && y >= b.y_min && y <= b.y_max;

/**
 * Preview-only station draft (user request, 3 Dec 2026). Nothing is sent: stations come from config/fleet.yaml,
 * and adding one from the panel would need its own API and config-apply decision.
 */
function StationDraft({ stations, layout, onClose }: { stations: Station[]; layout?: GridLayout; onClose: () => void }) {
  const [type, setType] = useState<Station["station_type"]>("CHARGING");
  const [x, setX] = useState(""), [y, setY] = useState(""), [yaw, setYaw] = useState("");
  const px = parseMetres(x), py = parseMetres(y), heading = parseMetres(yaw) ?? 0;
  const ready = px !== null && py !== null;
  const invalid = [["x", x, px], ["y", y, py], ["yaw", yaw, parseMetres(yaw)]].filter(([, raw, value]) => (raw as string).trim() && value === null);
  const outside = ready && layout && !inside(layout.bounds, px, py);
  const rack = ready && layout?.racks.find(item => inside(item.bounds, px, py));
  const placed = stations.filter(station => station.pose);
  const size = 0.6;
  const field = (label: string, value: string, set: (value: string) => void, unit: string) =>
    <label><span>{label} <small>({unit})</small></span><input inputMode="decimal" value={value} aria-label={`Taslak istasyon ${label}`}
      onChange={event => set(event.target.value)} /></label>;
  return <div className="station-draft" id="station-draft">
    <div className="composer-bar"><span><Plus size={13} aria-hidden="true" />Yeni istasyon</span>
      <button type="button" className="icon-button" aria-label="Taslağı kapat" title="Taslağı kapat" aria-controls="station-draft"
        aria-expanded="true" onClick={onClose}><ChevronUp size={15} /></button></div>
    <div className="station-draft-types" role="radiogroup" aria-label="İstasyon türü">
      {stationGroups.map(({ type: value, label, icon: Icon }) => <button type="button" key={value} role="radio"
        aria-checked={type === value} aria-label={label} title={label} onClick={() => setType(value)}>
        <Icon size={13} aria-hidden="true" />{value === "SAFE_WAITING" ? "Bekleme" : label}</button>)}
    </div>
    <div className="station-draft-fields">{field("x", x, setX, "m")}{field("y", y, setY, "m")}{field("yaw", yaw, setYaw, "rad")}</div>
    {invalid.length > 0 && <p className="detail-note station-draft-warn" role="alert"><TriangleAlert size={11} aria-hidden="true" /> Sayı değil: {invalid.map(([name]) => name).join(", ")}</p>}
    {ready ? <WarehouseMinimap layout={layout} className="trace-minimap station-minimap"
      points={[[px, py] as [number, number], ...placed.map(station => [station.pose!.x, station.pose!.y] as [number, number])]}
      label={`Depo üstten görünüm; taslak ${typeLabel(type).toLowerCase()} istasyonu ${displayNumber(px, 2)}, ${displayNumber(py, 2)} m`}>
      {({ sx, sy }) => <>
        {placed.map(station => <rect key={station.station_id} className="station-other" x={sx(station.pose!.x) - size / 2}
          y={sy(station.pose!.y) - size / 2} width={size} height={size} />)}
        <g className="station-draft-mark" data-type={type.toLowerCase()}>
          <line x1={sx(px)} y1={sy(py)} x2={sx(px + Math.cos(heading))} y2={sy(py + Math.sin(heading))} />
          <circle cx={sx(px)} cy={sy(py)} r={0.8} />
        </g>
      </>}
    </WarehouseMinimap> : <p className="detail-note">Konumu görmek için x ve y gir.</p>}
    {outside && <p className="detail-note station-draft-warn" role="status"><TriangleAlert size={11} aria-hidden="true" /> Depo sınırı dışında.</p>}
    {rack && <p className="detail-note station-draft-warn" role="status"><TriangleAlert size={11} aria-hidden="true" /> Rafın üstünde: {rack.id}.</p>}
  </div>;
}

/** Stations tab (C5, approved 3 Dec 2026): grouped list, click opens ownership, charge and location. */
export function StationsPanel({ fleet, connected, layout, selected, onOpen, onBack, onRobot }: {
  fleet: Fleet | null; connected: boolean; layout?: GridLayout; selected?: string;
  onOpen: (id: string) => void; onBack: () => void; onRobot: (id: string) => void;
}) {
  const stations = fleet?.stations ?? [];
  const free = stations.filter(station => station.state === "FREE").length;
  const detail = stations.find(station => station.station_id === selected);
  const [drafting, setDrafting] = useState(false);
  return <section className="card side-panel tasks-panel stations-panel" aria-labelledby="stations-panel-heading">
    <div className="side-heading"><h2 id="stations-panel-heading"><PlugZap size={15} aria-hidden="true" /> İstasyonlar</h2>
      <span title={connected ? "Serbest / toplam istasyon" : "Son eşitleme"}>{fleet ? `${free}/${stations.length}` : "—"}</span></div>
    {!detail && stations.length > 0 && <dl className="tasks-summary station-summary" aria-label="İstasyon özeti">
      {stationGroups.map(({ type, label, icon: Icon }) => {
        const group = stations.filter(station => station.station_type === type);
        return <div key={type} title={`${label}: serbest / toplam`}><dt><Icon size={13} aria-hidden="true" /><span className="sr-only">{label}</span></dt>
          <dd>{group.filter(station => station.state === "FREE").length}/{group.length}</dd></div>;
      })}
    </dl>}
    {!detail && (drafting ? <StationDraft stations={stations} layout={layout} onClose={() => setDrafting(false)} />
      : <button type="button" className="composer-toggle" aria-expanded="false" onClick={() => setDrafting(true)}>
        <Plus size={14} aria-hidden="true" />Yeni istasyon</button>)}
    <div className="tasks-scroll">
      {detail ? <StationDetail station={detail} fleet={fleet} connected={connected} layout={layout} onBack={onBack} onRobot={onRobot} />
        : !fleet ? <p className="side-empty">Fleet Manager snapshot'ı bekleniyor</p>
          : stations.length ? stationGroups.map(({ type, label, icon: Icon }) => {
            const group = stations.filter(station => station.station_type === type);
            return group.length ? <section key={type} className="tasks-section" aria-labelledby={`stations-${type}`}>
              <h3 id={`stations-${type}`}><Icon size={13} aria-hidden="true" />{label}<span>{group.length}</span></h3>
              <ul className="station-rows">{group.map(station => <StationRow key={station.station_id} station={station} fleet={fleet}
                connected={connected} onOpen={() => onOpen(station.station_id)} />)}</ul>
            </section> : null;
          }) : <EmptyState title="İstasyon kaydı yok" detail="Yetkili filo snapshot’ı bekleniyor." />}
    </div>
  </section>;
}
