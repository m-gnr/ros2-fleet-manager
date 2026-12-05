import { Box, CircleAlert, Crosshair, Layers, Maximize, Orbit, Package, RotateCcw, Scan } from "lucide-react";
import { Component, Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cameraLabels, resetCamera, selectCamera, type CameraCommand, type CameraMode } from "./scene/camera";
import type { Fleet as SceneView } from "./scene/fleet";
import { robotIdentityColor } from "./scene/robotIdentity";
import { robotStateColor, robotVisualState } from "./scene/robotPresentation";
import type { RouteOptions } from "./scene/routes";
import { markerDiameter } from "./scene/marker";
import type { SceneFeed } from "./scene/sceneFeed";

import type { Fleet } from "./fleet";
import { useSettings } from "./settings";
import { useGridLayout } from "./scene/useGridLayout";
import { useCostmap } from "./scene/Costmap";
import { operationPoints } from "./scene/operationPoints";
import { describeCargo } from "./scene/cargoPresentation";
import { cargoShelves } from "./scene/cargoShelves";
import { previewTarget, type TaskDraft } from "./scene/taskDraft";
import { t } from "./i18n";

const Scene = lazy(() => import("./scene/Scene"));
const modes = [
  ["free", Orbit], ["follow", Crosshair], ["top", Layers], ["fit", Maximize],
] as const;
const trace = new URLSearchParams(window.location.search).get("trace") === "1";

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <p className="scene-message" role="status">{t("3D görünüm başlatılamadı.")}</p> : this.props.children;
  }
}

export function ScenePanel({ fleet, connected, feed, view, robotIds, selected, onSelect, draft = {}, brand, status }: {
  fleet: Fleet | null; connected: boolean;
  feed: SceneFeed; view: SceneView; robotIds: string[]; selected?: string; onSelect: (id: string) => void; draft?: TaskDraft;
  brand?: ReactNode; status?: ReactNode;
}) {
  // Browser Settings give the starting layers (4 Dec 2026); the footer switches below override them for this visit.
  const preferences = useSettings().scene;
  const [command, setCommand] = useState<CameraCommand>(() => ({
    mode: preferences.follow ? "follow" : preferences.costmap ? "top" : "free", reset: 0 }));
  const [lowQuality, setLowQuality] = useState(preferences.lowPower);
  const [showExterior, setShowExterior] = useState(true);
  const [showCostmap, setShowCostmap] = useState(preferences.costmap);
  const [routes, setRoutes] = useState<RouteOptions>({ plan: preferences.plans, trail: preferences.trails, selectedOnly: false, highlight: false });
  const applied = useRef(preferences);
  useEffect(() => {
    // A setting changed while the scene is open: apply only what changed.
    const before = applied.current;
    applied.current = preferences;
    if (before === preferences) return;
    if (before.lowPower !== preferences.lowPower) setLowQuality(preferences.lowPower);
    if (before.plans !== preferences.plans || before.trails !== preferences.trails)
      setRoutes(current => ({ ...current, plan: preferences.plans, trail: preferences.trails }));
    if (before.costmap !== preferences.costmap) {
      setShowCostmap(preferences.costmap);
      if (preferences.costmap) setCommand(current => selectCamera(current, "top"));
    }
    if (before.follow !== preferences.follow) setCommand(current => selectCamera(current, preferences.follow ? "follow" : "free"));
  }, [preferences]);
  const markers = useRef(new Map<string, HTMLButtonElement>()).current;
  const labels = useRef(new Map<string, HTMLSpanElement>()).current;
  const parkLabels = useRef(new Map<string, HTMLSpanElement>()).current;
  const bayLabels = useRef(new Map<string, HTMLSpanElement>()).current;
  const tooltip = useRef<HTMLDivElement>(null);
  const [pointPopup, setPointPopup] = useState<{ key: string; pinned: boolean } | null>(null);
  const profile = useGridLayout(fleet?.backend_session_id, fleet?.source_session_id);
  const layout = profile?.layout;
  const costmap = useCostmap(showCostmap && layout ? fleet?.backend_session_id + '/' + fleet?.source_session_id : undefined);
  const points = useMemo(() => operationPoints(fleet, selected, connected, layout), [fleet, selected, connected, layout]);
  const robotStates = useMemo(() => new Map(robotIds.map(id => {
    const robot = fleet?.robots.find(item => item.robot_id === id);
    const reliable = connected && robot?.telemetry === 'LIVE';
    return [id, reliable ? robotVisualState(robot.state) : 'unknown'] as const;
  })), [connected, fleet, robotIds]);
  const popupPoint = points.find(point => point.key === pointPopup?.key);
  const popupRole = t(popupPoint?.kind === 'pickup' ? 'Alma' : popupPoint?.kind === 'dropoff' ? 'Bırakma' :
    popupPoint?.kind === 'neutral' ? 'Çift rollü' : popupPoint?.kind === 'unknown' ? 'Rol bilinmiyor' :
    popupPoint?.kind === 'CHARGING' ? 'Şarj alanı' : popupPoint?.kind === 'PARKING' ? 'Park alanı' : 'Güvenli bekleme');
  const target = previewTarget(layout, draft);
  const preview = useMemo(() => draft.pickup && target ? [draft.pickup, target] as const : undefined, [draft.pickup, target]);
  // Keyed by content so snapshot churn does not re-render the memoised 3D scene.
  const loadKey = JSON.stringify(connected ? (fleet?.robots ?? []).flatMap(robot =>
    robot.telemetry === 'LIVE' && robot.loaded !== null ? [[robot.robot_id, robot.loaded]] : []) : []);
  const robotLoads = useMemo(() => new Map<string, boolean>(JSON.parse(loadKey)), [loadKey]);
  const shelves = useMemo(() => cargoShelves(layout), [layout]);
  const cargo = useMemo(() => describeCargo(fleet, connected, shelves), [fleet, connected, shelves]);
  const bayNames = useMemo(() => new Map(layout?.transfer_points.map(point => [point.id, point.label ?? point.id]) ?? []), [layout]);
  const bayName = (id: string) => bayNames.get(id) ?? id;
  const selection = useMemo(() => ({
    ...(draft.pickup ? { [draft.pickup]: 'pickup' as const } : {}),
    ...(draft.dropoff ? { [draft.dropoff]: 'dropoff' as const } : {}),
  }), [draft.pickup, draft.dropoff]);
  const live = robotIds.filter((id) => view.robots.get(id)?.status === "LIVE").length;

  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape') setPointPopup(null); };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, []);
  useEffect(() => {
    if (pointPopup && !points.some(point => point.key === pointPopup.key)) setPointPopup(null);
  }, [pointPopup, points]);

  function chooseMode(mode: CameraMode) {
    setCommand((current) => selectCamera(current, mode));
  }

  return <section className="card scene-panel" aria-labelledby="scene-heading">
    <div className="card-heading">
      <div className="scene-heading">{brand ?? <span className="scene-icon"><Box size={17} /></span>}
        <h2 id="scene-heading" className="sr-only">{t("Depo görünümü · ROS TF, map çerçevesi")}</h2></div>
      {/* Profile provenance stays available to assistive tech; only problems are shown visually. */}
      <div className={`scene-legend ${layout && !profile?.mismatch ? "sr-only" : ""}`}
        title={layout ? `${profile.profileId} · ${profile.profileDigest.slice(0, 12)}` : undefined}>
        {layout && !profile?.mismatch ? <>Doğrulanmış depo haritası · Ortak YAML · {profile.profileId} · {profile.profileDigest.slice(0, 12)}</>
          : <><CircleAlert size={14} aria-hidden="true" />{profile?.mismatch ? t("Izgara profili filo snapshot’ıyla eşleşmedi.") : t("Seçili profil için doğrulanmış harita yok.")}</>}
      </div>
      {status}
    </div>
    <div className="scene-viewport" aria-label={t("Etkileşimli 3D depo")} data-labels={preferences.labels ? undefined : "off"}>
      {layout ? <>
        <SceneBoundary>
          <Suspense fallback={<p className="scene-message" role="status">{t("3D depo yükleniyor…")}</p>}>
            <Scene showExterior={showExterior} layout={layout} costmap={showCostmap ? costmap : undefined} feed={feed} command={command} lowQuality={lowQuality} labels={labels} markers={markers} parkLabels={parkLabels} bayLabels={bayLabels} preview={preview} bayNames={bayNames} selection={selection} robotLoads={robotLoads} cargo={cargo} shelves={shelves}
              robotIds={robotIds} robotStates={robotStates} points={points} activePointKey={popupPoint?.key} tooltip={tooltip} selected={selected} onSelect={onSelect} routes={routes} trace={trace}
              onPointHover={key => setPointPopup(current => current?.pinned ? current : { key, pinned: false })}
              onPointLeave={key => setPointPopup(current => current?.key === key && !current.pinned ? null : current)}
              onPointClick={key => setPointPopup(current => current?.key === key && current.pinned ? null : { key, pinned: true })}
              onClearPoint={() => setPointPopup(null)} />
          </Suspense>
        </SceneBoundary>
      <div className="scene-labels">
        {points.filter(point => point.catalogId).map(point => {
          const id = point.catalogId!;
          const role = id === draft.pickup ? 'pickup' : id === draft.dropoff ? 'dropoff' : undefined;
          const pulse = id === draft.hover;
          return <span key={point.key} className="scene-bay-label" data-bay-id={id} data-selected={role}
            data-pulse={pulse || undefined} aria-hidden="true"
            ref={node => { if (node) bayLabels.set(point.key, node); else bayLabels.delete(point.key); }}>
            {bayName(id)}
          </span>;
        })}
        {points.filter(point => point.kind === 'PARKING').map(point =>
          <span key={point.key} className="scene-park-label" data-park-id={point.id}
            ref={node => { if (node) parkLabels.set(point.key, node); else parkLabels.delete(point.key); }}>
            {point.owner ?? point.id}
          </span>)}
        {robotIds.map((id) => {
          const status = view.robots.get(id)?.status ?? "NO_DATA";
          const isSelected = id === selected;
          const visualState = robotStates.get(id) ?? 'unknown';
          const color = robotStateColor(visualState);
          return <Fragment key={id}>
            <button type="button" className={`scene-marker ${status.toLowerCase()} state-${visualState}`} data-robot-id={id} data-robot-state={visualState} tabIndex={-1}
              aria-label={t("3D işaretiyle seç: {id}", { id })} aria-pressed={isSelected} title={`${id} · ${status}`}
              style={{ color, width: markerDiameter, height: markerDiameter }} onClick={() => onSelect(id)}
              ref={(node) => { if (node) markers.set(id, node); else markers.delete(id); }}>
              <svg viewBox="0 0 36 36" aria-hidden="true">
                <circle cx="17" cy="18" r="10.5" fill="none" stroke="currentColor" />
                <path d="M28 14.5L35 18l-7 3.5z" fill="currentColor" />
              </svg>
            </button>
            <span data-robot-id={id} title={`${id} · ${status}`} ref={(node) => {
              if (node) labels.set(id, node);
              else labels.delete(id);
            }} className={`scene-label ${status.toLowerCase()} ${isSelected ? "selected" : ""}`}
              data-loaded={robotLoads.get(id) || undefined} style={{ color: robotIdentityColor(id) }}>
              {robotLoads.get(id) && <Package size={11} className="scene-label-load" aria-label={t("Yüklü")} role="img" />}
              <span>{id}</span><i className="scene-label-dot" data-status={status} aria-label={status} role="img" />
            </span>
          </Fragment>;
        })}
        {popupPoint && <div className="scene-point-tooltip" role="tooltip" data-operation-point={popupPoint.key} ref={tooltip}>
          <strong>{popupPoint.catalogId ? bayName(popupPoint.catalogId) : popupPoint.id}</strong>
          <span>{popupRole}{popupPoint.catalogRoles?.length === 2 && popupPoint.kind !== 'neutral' ? ` · ${t('çift rollü nokta')}` : ''}</span>
          {popupPoint.detail && <small>{t("Durum: {value}", { value: popupPoint.detail })}</small>}
          {popupPoint.owner && <small>{t("Robot: {value}", { value: popupPoint.owner })}</small>}
        </div>}
      </div>
      <span className="scene-indicator" role="status"><i data-live={robotIds.length > 0 && live === robotIds.length} />
        {robotIds.length > 0 && live === robotIds.length ? `${live}/${robotIds.length} TF LIVE` : "WAITING FOR TF"}</span>
      </> : <p className="scene-message" role="status">{t("Seçili depo profili için harita doğrulanamadı.")}</p>}
      {showCostmap && <span className="costmap-key">{costmap ? costmap.source === 'nav2_recorded'
        ? t('Nav2 global costmap · kayıt') : t('Üretilen statik harita') : t('Costmap bekleniyor')} · {t('Engel / şişirme')}</span>}
      <span className="scene-hint"><Scan size={13} /> {t('Sürükle · sağ tuşla kaydır · kaydırarak yakınlaş')}</span>
    </div>
    <div className="scene-footer">
      <label><input type="checkbox" checked={routes.plan} onChange={(e) => setRoutes({ ...routes, plan: e.target.checked })} />
        <i className="plan-key" />{t("Gözlemlenen Nav2 planı")} <small>{t("Durum B")}</small></label>
      <label><input type="checkbox" checked={routes.trail} onChange={(e) => setRoutes({ ...routes, trail: e.target.checked })} />
        <i className="trail-key" />{t("TF hareket izi")}</label>
      <label><input type="checkbox" checked={routes.selectedOnly} disabled={!selected}
        onChange={(e) => setRoutes({ ...routes, selectedOnly: e.target.checked })} />{t("Yalnız seçili robot")}</label>
      {layout && <label><input type="checkbox" checked={showExterior}
        onChange={e => setShowExterior(e.target.checked)} />{t("Çevreyi göster")}</label>}
      <label className="scene-quality"><input type="checkbox" checked={lowQuality} onChange={(e) => setLowQuality(e.target.checked)} />
        {t("Düşük kalite")}</label>
      {layout && <label><input type="checkbox" checked={showCostmap} onChange={e => {
        setShowCostmap(e.target.checked);
        if (e.target.checked) chooseMode('top');
      }} />{t("Costmap katmanı")}</label>}
      <div className="scene-controls" aria-label={t("Kamera kontrolleri")}>
        {modes.map(([mode, Icon]) => <button type="button" key={mode} aria-pressed={command.mode === mode}
          aria-label={cameraLabels[mode]} title={cameraLabels[mode]} onClick={() => chooseMode(mode)}><Icon size={17} /></button>)}
        <button type="button" aria-label={t("Kamerayı sıfırla")} title={t("Kamerayı sıfırla")}
          onClick={() => setCommand(resetCamera)}><RotateCcw size={16} /></button>
      </div>
    </div>
  </section>;
}
