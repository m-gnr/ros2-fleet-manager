import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  Activity, BatteryCharging, Bot, ClipboardList, Ellipsis, FlaskConical, LayoutDashboard,
  LockKeyhole, LockKeyholeOpen, Network, PlugZap, RefreshCw, RotateCw, Settings, WifiOff, Wrench,
} from "lucide-react";
import { EmptyState, RobotDetails, RobotList, RobotTiles, StationOverview, TaskList } from "./Operations";
import { ActiveTasks, FleetStats, RecentResults, StationStrip } from "./Overview";
import { BatterySimulation } from "./BatterySimulation";
import { ScenePanel } from "./ScenePanel";
import { TaskComposer, useTaskCatalog } from "./TaskComposer";
import { RobotsPanel } from "./RobotsPanel";
import { RobotSpeed } from "./RobotSpeed";
import { RobotDemoSoc } from "./RobotDemoSoc";
import { StationsPanel } from "./StationsPanel";
import { SystemPanel } from "./SystemPanel";
import { RosPanel } from "./RosPanel";
import { SettingsPanel } from "./SettingsPanel";
import { SetupPanel } from "./SetupPanel";
import { applyDocumentSettings, getSettings, useSettings } from "./settings";
import { TasksPanel } from "./TasksPanel";
import { useFleet, type Connection } from "./useFleet";
import type { TaskDraft } from "./scene/taskDraft";
import { locale, localized, t } from "./i18n";

const views = [
  { id: "overview", label: "Genel görünüm", icon: LayoutDashboard },
  { id: "robots", label: "Robotlar", icon: Bot },
  { id: "tasks", label: "Görevler", icon: ClipboardList },
  { id: "stations", label: "İstasyonlar / Şarj", icon: BatteryCharging },
] as const;
type View = (typeof views)[number];

/** Icon tabs in the overview header; each swaps the right-hand panel while the 3D scene stays in place. */
const sideTabs = [
  { id: "summary", label: "Genel görünüm", icon: LayoutDashboard },
  { id: "tasks", label: "Görevler", icon: ClipboardList },
  { id: "robots", label: "Robotlar", icon: Bot },
  { id: "stations", label: "İstasyonlar", icon: PlugZap },
  { id: "system", label: "Sistem", icon: Activity },
  { id: "ros", label: "ROS", icon: Network },
  { id: "setup", label: "Kurulum", icon: Wrench },
  { id: "settings", label: "Ayarlar", icon: Settings },
] as const;
type SideTab = (typeof sideTabs)[number]["id"];

function SideTabs({ current, onChange }: { current: SideTab; onChange: (tab: SideTab) => void }) {
  const move = (event: ReactKeyboardEvent, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = sideTabs[(index + step + sideTabs.length) % sideTabs.length];
    onChange(next.id);
    document.getElementById(`side-tab-${next.id}`)?.focus();
  };
  return <div className="side-tabs" role="tablist" aria-label={t("Panel sekmeleri")}>
    {sideTabs.map(({ id, label, icon: Icon }, index) => <button type="button" role="tab" key={id} id={`side-tab-${id}`}
      aria-selected={current === id} aria-controls="fleet-side" tabIndex={current === id ? 0 : -1} title={t(label)}
      aria-label={t(label)} onClick={() => onChange(id)} onKeyDown={event => move(event, index)}><Icon size={16} aria-hidden="true" /></button>)}
  </div>;
}

const connectionLabels: Record<Connection, string> = localized({
  CONNECTING: "Bağlanıyor", CONNECTED: "Bağlı", RECONNECTING: "Yeniden bağlanıyor", DISCONNECTED: "Bağlantı kesildi",
});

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
    <summary aria-label={t("Sayfalar")} title={t("Sayfalar")}><Ellipsis size={16} aria-hidden="true" /></summary>
    <nav aria-label={t("Operasyon görünümleri")}>
      {views.map(({ id, label, icon: Icon }) => <a href={`#${id}`} key={id}
        aria-current={current === id ? "page" : undefined}><Icon size={15} aria-hidden="true" />{t(label)}</a>)}
    </nav>
  </details>;
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => setMatches(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return matches;
}

function activeView() {
  return views.find((view) => `#${view.id}` === window.location.hash) ?? views[0];
}

export default function App() {
  const [view, setView] = useState<View>(activeView);
  const [selectedId, setSelectedId] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draft, setDraft] = useState<TaskDraft>({});
  // Settings are read once for the opening tab; later changes apply on the next visit.
  const [sideTab, setSideTab] = useState<SideTab>(() => getSettings().startTab);
  const settings = useSettings();
  // Every panel re-renders through App when the language changes.
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  useEffect(() => applyDocumentSettings(settings, prefersDark), [settings, prefersDark]);
  const [stationId, setStationId] = useState<string>();
  const { fleet, connection, error, scene, sceneFeed, link, reconnect } = useFleet();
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
  const access = view.id === "stations" ? { label: t("SİMÜLASYON TESTİ"), icon: FlaskConical }
    : catalog?.enabled ? { label: t("GÖREV GİRİŞİ"), icon: LockKeyholeOpen } : { label: t("SALT OKUNUR"), icon: LockKeyhole };
  const AccessIcon = access.icon;
  // A robot clicked in the scene, an overview tile or the robots list opens its detail in the Robots tab (decision A, 3 Dec 2026).
  const showRobot = (id: string) => { setSelectedId(id); setDetailsOpen(true); setSideTab("robots"); };
  // The overview station strip opens the station in the Stations tab the same way (3 Dec 2026).
  const showStation = (id: string) => { setStationId(id); setSideTab("stations"); };

  useEffect(() => {
    const onHash = () => setView(activeView());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const brand = <a className="brand" href="#overview" title={t("Fleet Manager · Filo operasyonları")}>
    <span className="brand-mark"><Network size={17} /></span>
    {view.id === "overview" ? <h1 className="sr-only">Fleet Manager</h1> : <span className="sr-only">Fleet Manager</span>}</a>;
  const composer = (onAccepted?: () => void) => <TaskComposer key={catalog?.session} catalog={catalog} fleet={fleet}
    connected={connected} compact draft={draft} onDraft={setDraft} onAccepted={onAccepted} />;
  const status = <div className="top-status">
    <span className="readonly" title={access.label}><AccessIcon size={14} aria-hidden="true" /><span className="sr-only">{access.label}</span></span>
    <div className="sync" title={t("Son eşitleme")}><RefreshCw size={13} aria-hidden="true" /><span className="sr-only">{t("Son eşitleme")}</span>
      <time dateTime={sync?.toISOString()}>{sync ? sync.toLocaleTimeString(locale()) : "—"}</time></div>
    <span className={`connection ${connection.toLowerCase()}`} role="status" title={connectionLabels[connection]}>
      {connected ? <i aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
      <strong className={connected ? "sr-only" : undefined}>{connectionLabels[connection]}</strong></span>
    <PageMenu current={view.id} />
  </div>;

  return (
    <div className="shell">
      <a className="skip-link" href="#workspace">{t("İçeriğe geç")}</a>
      <main id="workspace" tabIndex={-1} className={`workspace ${view.id === "overview" ? "overview" : ""}`}>
      {view.id !== "overview" && <header className="page-bar">{brand}
        <div className="page-heading"><h1>{t(view.label)}</h1><p>{t("Fleet Manager tarafından yayınlanan yetkili operasyon verileri.")}</p></div>
        {status}</header>}

      {error && <div className="connection-banner" role="alert"><WifiOff size={17} /><span>{error}
        {fleet && ` ${t("Görev ve rezervasyon kayıtları son eşitlemeden.")}`}</span>
        <button type="button" onClick={reconnect}><RotateCw size={15} /> {t("Yeniden bağlan")}</button></div>}

      {view.id === "overview" && <div className="overview-split">
        <ScenePanel fleet={fleet} connected={connected} feed={sceneFeed} view={scene} robotIds={robotIds} selected={activeId} onSelect={showRobot} draft={draft}
          brand={<>{brand}<SideTabs current={sideTab} onChange={setSideTab} /></>} status={status} />
        <aside className="overview-side" id="fleet-side" role="tabpanel" aria-labelledby={`side-tab-${sideTab}`}>
          {sideTab === "summary" ? <>
            <FleetStats fleet={fleet} connected={connected} />
            <RobotTiles fleet={fleet} robotIds={robotIds} connected={connected} selected={activeId} onSelect={showRobot} />
            <StationStrip fleet={fleet} connected={connected} onSelect={showStation} />
            <ActiveTasks fleet={fleet} connected={connected} layout={catalog?.layout} commands={!!catalog?.enabled}
              composer={composer()} />
            <RecentResults fleet={fleet} connected={connected} layout={catalog?.layout} />
          </> : sideTab === "tasks" ? <TasksPanel fleet={fleet} connected={connected} layout={catalog?.layout} commands={!!catalog?.enabled}
            composer={composer} drafting={!!(draft.pickup || draft.dropoff)} onDiscardDraft={() => setDraft({})} />
            : sideTab === "robots" ? <RobotsPanel fleet={fleet} robotIds={robotIds} connected={connected} selected={activeId} open={detailsOpen}
              onOpen={showRobot} onBack={() => setDetailsOpen(false)} tfRobots={scene.robots} layout={catalog?.layout}
              demoBatterySoc={!!catalog?.demoBatterySoc} />
            : sideTab === "stations" ? <StationsPanel fleet={fleet} connected={connected} layout={catalog?.layout} selected={stationId}
              onOpen={setStationId} onBack={() => setStationId(undefined)} onRobot={showRobot} />
            : sideTab === "system" ? <SystemPanel fleet={fleet} connection={connection} link={link} scene={scene} />
            : sideTab === "ros" ? <RosPanel robotIds={robotIds} selected={activeId} />
            : sideTab === "setup" ? <SetupPanel fleet={fleet} layout={catalog?.layout} />
            : <SettingsPanel fleet={fleet} taskIngress={!!catalog?.enabled} />}
        </aside>
      </div>}
      {view.id === "robots" && <div className="operations-grid robot-view">
        <RobotList fleet={fleet} connected={connected} selected={activeId} onSelect={setSelectedId} />
        <RobotDetails robot={selected} robotId={activeId} tf={selectedTf} stations={fleet?.stations} connected={connected}
          controls={fleet && selected && <>
            {catalog?.demoBatterySoc && <RobotDemoSoc
              key={`${fleet.source_session_id}/${selected.robot_id}/soc`} id={selected.robot_id}
              session={fleet.source_session_id}
              live={connected && selected.telemetry === "LIVE" && selected.battery_reliability === "LIVE"} />}
            {catalog?.layout?.robot_chassis_scale && <RobotSpeed
              key={`${fleet.source_session_id}/${selected.robot_id}`} id={selected.robot_id}
              session={fleet.source_session_id} live={connected && selected.telemetry === "LIVE"} />}
          </>} />
      </div>}
      {view.id === "tasks" && <><TaskComposer key={catalog?.session} catalog={catalog} fleet={fleet} connected={connected} />
        <TaskList fleet={fleet} connected={connected} /></>}
      {view.id === "stations" && <><StationOverview fleet={fleet} connected={connected} /><BatterySimulation fleet={fleet} connected={connected} /></>}
      {!fleet && !error && view.id !== "overview" && <div role="status" className="initial-note">
        <EmptyState title={t("İlk eşitleme")} detail={t("Fleet Manager snapshot’ı bekleniyor.")} /></div>}
      {view.id !== "overview" && <footer className="workspace-footer"><span>ROS 2 FLEET MANAGER</span>
        <span>{t("Operasyon paneli")} {fleet && `· ${t("Veri sözleşmesi v{v}", { v: fleet.schema_version })}`}</span></footer>}
      </main>
    </div>
  );
}
