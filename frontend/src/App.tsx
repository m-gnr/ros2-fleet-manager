import { useEffect, useMemo, useRef, useState } from "react";
import {
  BatteryCharging, Bot, ClipboardList, Ellipsis, FlaskConical, LayoutDashboard,
  LockKeyhole, LockKeyholeOpen, Network, RefreshCw, RotateCw, WifiOff,
} from "lucide-react";
import { EmptyState, RobotDetails, RobotList, RobotTiles, StationOverview, TaskList } from "./Operations";
import { ActiveTasks, FleetStats, RecentResults, StationStrip } from "./Overview";
import { BatterySimulation } from "./BatterySimulation";
import { ScenePanel } from "./ScenePanel";
import { TaskComposer, useTaskCatalog } from "./TaskComposer";
import { useFleet, type Connection } from "./useFleet";
import type { TaskDraft } from "./scene/taskDraft";

const views = [
  { id: "overview", label: "Genel görünüm", icon: LayoutDashboard },
  { id: "robots", label: "Robotlar", icon: Bot },
  { id: "tasks", label: "Görevler", icon: ClipboardList },
  { id: "stations", label: "İstasyonlar / Şarj", icon: BatteryCharging },
] as const;
type View = (typeof views)[number];

const connectionLabels: Record<Connection, string> = {
  CONNECTING: "Bağlanıyor", CONNECTED: "Bağlı", RECONNECTING: "Yeniden bağlanıyor", DISCONNECTED: "Bağlantı kesildi",
};

/** Interim access to the pages that will be redesigned; the overview is the primary screen. */
function PageMenu({ current }: { current: View["id"] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      if (ref.current?.open && !(event instanceof KeyboardEvent && event.key !== "Escape") &&
        !(event instanceof PointerEvent && ref.current.contains(event.target as Node))) ref.current.open = false;
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("hashchange", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", close); window.removeEventListener("hashchange", close); };
  }, []);
  return <details className="page-menu" ref={ref}>
    <summary aria-label="Sayfalar" title="Sayfalar"><Ellipsis size={16} aria-hidden="true" /></summary>
    <nav aria-label="Operasyon görünümleri">
      {views.map(({ id, label, icon: Icon }) => <a href={`#${id}`} key={id}
        aria-current={current === id ? "page" : undefined}><Icon size={15} aria-hidden="true" />{label}</a>)}
    </nav>
  </details>;
}

function activeView() {
  return views.find((view) => `#${view.id}` === window.location.hash) ?? views[0];
}

export default function App() {
  const [view, setView] = useState<View>(activeView);
  const [selectedId, setSelectedId] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draft, setDraft] = useState<TaskDraft>({});
  const { fleet, connection, error, scene, sceneFeed, reconnect } = useFleet();
  const connected = connection === "CONNECTED";
  const catalog = useTaskCatalog(fleet, connected);
  const productIds = fleet?.robots.map((robot) => robot.robot_id).join("\0") ?? "";
  const robotIds = useMemo(() => [...new Set([
    ...(productIds ? productIds.split("\0") : []), ...(scene.roster ?? []),
  ])].sort(), [productIds, scene.roster]);
  const activeId = selectedId && robotIds.includes(selectedId) ? selectedId : robotIds[0];
  const selected = fleet?.robots.find((robot) => robot.robot_id === activeId);
  const selectedTf = activeId ? scene.robots.get(activeId) : undefined;
  const sync = fleet ? new Date(fleet.generated_at_utc) : null;
  const access = view.id === "stations" ? { label: "SİMÜLASYON TESTİ", icon: FlaskConical }
    : catalog?.enabled ? { label: "GÖREV GİRİŞİ", icon: LockKeyholeOpen } : { label: "SALT OKUNUR", icon: LockKeyhole };
  const AccessIcon = access.icon;
  const showRobot = (id: string) => { setSelectedId(id); setDetailsOpen(true); };
  const toggleRobot = (id: string) => {
    setDetailsOpen(open => !(open && id === activeId));
    setSelectedId(id);
  };

  useEffect(() => {
    const onHash = () => setView(activeView());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const brand = <a className="brand" href="#overview" title="Fleet Manager · Filo operasyonları">
    <span className="brand-mark"><Network size={17} /></span>
    {view.id === "overview" ? <h1 className="sr-only">Fleet Manager</h1> : <span className="sr-only">Fleet Manager</span>}</a>;
  const status = <div className="top-status">
    <span className="readonly" title={access.label}><AccessIcon size={14} aria-hidden="true" /><span className="sr-only">{access.label}</span></span>
    <div className="sync" title="Son eşitleme"><RefreshCw size={13} aria-hidden="true" /><span className="sr-only">Son eşitleme</span>
      <time dateTime={sync?.toISOString()}>{sync ? sync.toLocaleTimeString("tr-TR") : "—"}</time></div>
    <span className={`connection ${connection.toLowerCase()}`} role="status" title={connectionLabels[connection]}>
      {connected ? <i aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
      <strong className={connected ? "sr-only" : undefined}>{connectionLabels[connection]}</strong></span>
    <PageMenu current={view.id} />
  </div>;

  return (
    <div className="shell">
      <a className="skip-link" href="#workspace">İçeriğe geç</a>
      <main id="workspace" tabIndex={-1} className={`workspace ${view.id === "overview" ? "overview" : ""}`}>
      {view.id !== "overview" && <header className="page-bar">{brand}
        <div className="page-heading"><h1>{view.label}</h1><p>Fleet Manager tarafından yayınlanan yetkili operasyon verileri.</p></div>
        {status}</header>}

      {error && <div className="connection-banner" role="alert"><WifiOff size={17} /><span>{error}
        {fleet && " Görev ve rezervasyon kayıtları son eşitlemeden."}</span>
        <button type="button" onClick={reconnect}><RotateCw size={15} /> Yeniden bağlan</button></div>}

      {view.id === "overview" && <div className="overview-split">
        <ScenePanel fleet={fleet} connected={connected} feed={sceneFeed} view={scene} robotIds={robotIds} selected={activeId} onSelect={showRobot} draft={draft}
          brand={brand} status={status} />
        <aside className="overview-side" aria-label="Filo paneli">
          <FleetStats fleet={fleet} connected={connected} />
          <RobotTiles fleet={fleet} robotIds={robotIds} connected={connected} selected={activeId} open={detailsOpen}
            onSelect={toggleRobot} onClose={() => setDetailsOpen(false)} tfRobots={scene.robots} />
          <StationStrip fleet={fleet} connected={connected} />
          <ActiveTasks fleet={fleet} connected={connected} layout={catalog?.layout} commands={!!catalog?.enabled}
            composer={<TaskComposer key={catalog?.session} catalog={catalog} fleet={fleet} connected={connected} compact draft={draft} onDraft={setDraft} />} />
          <RecentResults fleet={fleet} connected={connected} layout={catalog?.layout} />
        </aside>
      </div>}
      {view.id === "robots" && <div className="operations-grid robot-view">
        <RobotList fleet={fleet} connected={connected} selected={activeId} onSelect={setSelectedId} />
        <RobotDetails robot={selected} robotId={activeId} tf={selectedTf} stations={fleet?.stations} connected={connected} />
      </div>}
      {view.id === "tasks" && <><TaskComposer key={catalog?.session} catalog={catalog} fleet={fleet} connected={connected} />
        <TaskList fleet={fleet} connected={connected} /></>}
      {view.id === "stations" && <><StationOverview fleet={fleet} connected={connected} /><BatterySimulation fleet={fleet} connected={connected} /></>}
      {!fleet && !error && view.id !== "overview" && <div role="status" className="initial-note">
        <EmptyState title="İlk eşitleme" detail="Fleet Manager snapshot’ı bekleniyor." /></div>}
      {view.id !== "overview" && <footer className="workspace-footer"><span>ROS 2 FLEET MANAGER</span>
        <span>Operasyon paneli {fleet && `· Veri sözleşmesi v${fleet.schema_version}`}</span></footer>}
      </main>
    </div>
  );
}
