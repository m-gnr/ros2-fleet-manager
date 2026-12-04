import {
  BatteryMedium, Bot, CircleCheck, CircleX, Code, Eraser, Eye, FileCode, FileUp, IdCard, Layers, Map as MapIcon, MapPin,
  Package, ParkingSquare, PenLine, Plus, RotateCcw, Ruler, Save, Trash2, TriangleAlert, Upload, Wrench, Zap, BrickWall, type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Fleet } from "./fleet";
import type { GridLayout } from "./scene/gridLayout";
import { robotIdentityColor } from "./scene/robotIdentity";
import { useGridLayout } from "./scene/useGridLayout";
import { WarehouseMinimap } from "./TaskTrace";
import { displayNumber, percentLabel } from "./presentation";
import { t, type MessageKey } from "./i18n";
import {
  drawGrid, MAP_MAX_BYTES, MAP_MAX_PX, mapYamlText, memory, occupancy, parseMapYaml, parseNumber, parsePgm, parseUrdf, robotChecks,
  robotYaml, URDF_MAX_BYTES, type Check, type DraftMap, type DraftRobot, type Gray, type Marker, type MapYaml, type Urdf,
} from "./setup";

function Section({ label, icon: Icon, extra, children }: { label: string; icon: LucideIcon; extra?: ReactNode; children: ReactNode }) {
  return <section className="detail-section" aria-label={label}><h4><Icon size={12} aria-hidden="true" />{label}{extra}</h4>{children}</section>;
}

function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; text: string; icon: LucideIcon }[]; onChange: (value: T) => void;
}) {
  return <span className="settings-segmented setup-segmented" role="radiogroup" aria-label={label}>
    {options.map(({ value: id, text, icon: Icon }) => <button type="button" role="radio" key={id} aria-checked={value === id}
      onClick={() => onChange(id)}><Icon size={13} aria-hidden="true" />{text}</button>)}
  </span>;
}

const toneIcon = { ok: CircleCheck, warn: TriangleAlert, bad: CircleX } as const;

function checkText(check: Check, radius: number | null) {
  switch (check.key) {
    case "id": return check.tone === "ok" ? t("ID biçimi uygun") : t("ID küçük harf ile başlar; harf, rakam ve _ içerir");
    case "unique": return check.tone === "ok" ? t("ID benzersiz") : t("Bu ID filoda veya taslakta var");
    case "urdf": return check.tone === "ok" ? t("Robot tanımı okundu") : t("Robot tanımı yüklenmedi");
    case "radius": return check.tone === "ok" ? t("Ayak izi yarıçapı {r} m", { r: displayNumber(radius ?? 0, 3) }) : t("Ayak izi yarıçapını gir (0–2 m)");
    case "inside": return check.tone === "ok" ? t("Depo sınırları içinde") : t("Konum eksik veya depo dışında");
    case "rack": return check.tone === "ok" ? t("Rafla çakışmıyor") : t("Rafla çakışıyor: {id}", { id: String(check.value) });
    case "near": return t("{id} robotuna 1 m'den yakın", { id: String(check.value) });
  }
}

function Checks({ checks, radius }: { checks: Check[]; radius: number | null }) {
  return <ul className="setup-checks">{checks.map((check, index) => {
    const Icon = toneIcon[check.tone];
    return <li key={index} data-tone={check.tone}><Icon size={12} aria-hidden="true" />{checkText(check, radius)}</li>;
  })}</ul>;
}

const greek = ["delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda"];

function RobotView({ fleet, layout, onChange }: { fleet: Fleet | null; layout?: GridLayout; onChange: () => void }) {
  const live = (fleet?.robots ?? []).map(robot => robot.robot_id);
  const taken = [...live, ...memory.robots.map(robot => robot.id)];
  const suggest = () => `robot_${greek.find(name => !taken.includes(`robot_${name}`)) ?? "new"}`;
  const [id, setId] = useState(suggest);
  const [model, setModel] = useState("");
  const [urdf, setUrdf] = useState<{ file: string; info: Urdf } | null>(null);
  const [urdfError, setUrdfError] = useState<string | null>(null);
  const [radius, setRadius] = useState("");
  const [x, setX] = useState(""), [y, setY] = useState(""), [yaw, setYaw] = useState("0");
  const [capacity, setCapacity] = useState("");
  const [soc, setSoc] = useState(80);
  const [yamlOpen, setYamlOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const px = parseNumber(x), py = parseNumber(y), heading = parseNumber(yaw), r = parseNumber(radius), wh = parseNumber(capacity);
  const others = [
    ...(fleet?.robots ?? []).filter(robot => robot.pose && robot.pose.frame_id === fleet!.map_frame)
      .map(robot => ({ id: robot.robot_id, x: robot.pose!.x, y: robot.pose!.y })),
    ...memory.robots.map(robot => ({ id: robot.id, x: robot.x, y: robot.y })),
  ];
  const checks = robotChecks({ id, urdf: !!urdf, radius: r, x: px, y: py }, layout, others, taken);
  const batteryMissing = wh === null || wh <= 0;
  const blocked = checks.some(check => check.tone === "bad") || heading === null || batteryMissing;
  const draft: DraftRobot | null = blocked ? null : {
    id, model: model.trim(), urdfName: urdf?.file ?? null, radius: r!, x: px!, y: py!, yaw: heading!, capacityWh: wh!, soc,
  };

  const reset = () => {
    setId(suggest()); setModel(""); setUrdf(null); setUrdfError(null); setRadius(""); setX(""); setY(""); setYaw("0");
    setCapacity(""); setSoc(80); setYamlOpen(false);
  };
  const load = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    setUrdfError(null);
    if (chosen.size > URDF_MAX_BYTES) { setUrdf(null); return setUrdfError(t("Dosya 1 MB sınırını aşıyor.")); }
    const info = parseUrdf(await chosen.text());
    if ("error" in info) {
      setUrdf(null);
      return setUrdfError(info.error === "root" ? t("Kök öğe <robot> değil.") : info.error === "links" ? t("Dosyada link yok.") : t("XML okunamadı."));
    }
    setUrdf({ file: chosen.name, info });
    // The file's own values fill the form only where the operator has not typed something else.
    if (!model.trim() || model === urdf?.info.name) setModel(info.name);
    if (info.radius && (!radius || parseNumber(radius) === urdf?.info.radius)) setRadius(String(Number(info.radius.toFixed(3))).replace(".", ","));
  };
  const add = () => {
    if (!draft) return;
    memory.robots = [...memory.robots, draft];
    onChange();
    reset();
    setId(`robot_${greek.find(name => ![...taken, draft.id].includes(`robot_${name}`)) ?? "new"}`);
  };
  const remove = (robotId: string) => { memory.robots = memory.robots.filter(robot => robot.id !== robotId); onChange(); };
  const color = validRobotColor(id);

  return <>
    <Section label={t("Kimlik")} icon={IdCard}>
      <div className="setup-fields two">
        <label><span>{t("Robot ID")}</span><input value={id} onChange={event => setId(event.target.value.trim())} spellCheck={false} /></label>
        <label><span>{t("Namespace")}</span><input value={`/${id}`} readOnly tabIndex={-1} /></label>
        <label><span>{t("Model")}</span><input value={model} onChange={event => setModel(event.target.value)}
          placeholder={t("URDF'den okunur")} /></label>
        <label><span>{t("Renk")}</span><i className="setup-swatch" style={{ background: color }} aria-label={t("Kimlik rengi")} /></label>
      </div>
    </Section>

    <Section label={t("Robot tanımı (URDF/XACRO)")} icon={FileCode}>
      <input ref={file} type="file" accept=".urdf,.xacro,.xml" hidden onChange={load} aria-label={t("Robot tanımı dosyası")} />
      {urdf ? <div className="setup-file"><FileCode size={13} aria-hidden="true" /><span>{urdf.file}</span>
        <button type="button" className="icon-button" aria-label={t("Dosyayı kaldır")} title={t("Dosyayı kaldır")} onClick={() => setUrdf(null)}>
          <Trash2 size={13} /></button></div>
        : <button type="button" className="setup-drop" onClick={() => file.current?.click()}><Upload size={16} aria-hidden="true" />
          <span>{t("URDF veya XACRO seç")}</span><small>{t("en çok 1 MB · tarayıcıda okunur")}</small></button>}
      {urdf && <p className="setup-ok"><CircleCheck size={12} aria-hidden="true" />
        {t("{links} link · {joints} joint · kök {base}", { links: urdf.info.links, joints: urdf.info.joints, base: urdf.info.base })}</p>}
      {urdfError && <p className="setup-bad" role="alert"><CircleX size={12} aria-hidden="true" />{urdfError}</p>}
      <div className="setup-fields two">
        <label><span>{t("Ayak izi yarıçapı")} <small>(m)</small></span><input inputMode="decimal" value={radius}
          onChange={event => setRadius(event.target.value)} placeholder={urdf && !urdf.info.radius ? t("dosyada yok") : undefined} /></label>
      </div>
    </Section>

    <Section label={t("Başlangıç pozu")} icon={MapPin}>
      <div className="setup-fields three">
        <label><span>x <small>(m)</small></span><input inputMode="decimal" value={x} onChange={event => setX(event.target.value)} aria-label={t("Başlangıç x")} /></label>
        <label><span>y <small>(m)</small></span><input inputMode="decimal" value={y} onChange={event => setY(event.target.value)} aria-label={t("Başlangıç y")} /></label>
        <label><span>yaw <small>(rad)</small></span><input inputMode="decimal" value={yaw} onChange={event => setYaw(event.target.value)} aria-label={t("Başlangıç yaw")} /></label>
      </div>
      {px !== null && py !== null ? <WarehouseMinimap layout={layout} className="trace-minimap station-minimap"
        points={[[px, py] as [number, number], ...others.map(other => [other.x, other.y] as [number, number])]}
        label={t("Depo üstten görünüm; taslak robot {id} {x}, {y} m", { id, x: displayNumber(px, 2), y: displayNumber(py, 2) })}>
        {({ sx, sy }) => <>
          {others.map(other => <circle key={other.id} cx={sx(other.x)} cy={sy(other.y)} r={0.3} fill={robotIdentityColor(other.id)} />)}
          <g className="setup-robot-mark" style={{ color }}>
            <circle cx={sx(px)} cy={sy(py)} r={Math.max(r ?? 0.2, 0.15)} />
            <line x1={sx(px)} y1={sy(py)} x2={sx(px + Math.cos(heading ?? 0) * 0.8)} y2={sy(py + Math.sin(heading ?? 0) * 0.8)} />
          </g>
        </>}
      </WarehouseMinimap> : <p className="detail-note">{t("Konumu görmek için x ve y gir.")}</p>}
    </Section>

    <Section label={t("Batarya")} icon={BatteryMedium}>
      <div className="setup-battery">
        <label><input inputMode="decimal" value={capacity} onChange={event => setCapacity(event.target.value)} aria-label={t("Batarya kapasitesi")} /> Wh</label>
        <input type="range" min={0} max={100} step={1} value={soc} onChange={event => setSoc(Number(event.target.value))} aria-label={t("Başlangıç SoC")} />
        <strong>{percentLabel(soc, 0)}</strong>
      </div>
    </Section>

    <Section label={t("Kontroller")} icon={CircleCheck}>
      <Checks checks={checks} radius={r} />
      {batteryMissing && <ul className="setup-checks"><li data-tone="bad"><CircleX size={12} aria-hidden="true" />{t("Batarya kapasitesini gir")}</li></ul>}
      {heading === null && <ul className="setup-checks"><li data-tone="bad"><CircleX size={12} aria-hidden="true" />{t("yaw sayı olmalı")}</li></ul>}
    </Section>

    {yamlOpen && <pre className="setup-pre" aria-label={t("YAML önizlemesi")}>{draft ? robotYaml(draft) : t("Önizleme için kontrollerdeki hataları gider.")}</pre>}

    <Section label={t("Taslak robotlar")} icon={Layers} extra={<span>{memory.robots.length}</span>}>
      {memory.robots.length ? <ul className="setup-drafts">{memory.robots.map(robot => <li key={robot.id}>
        <i style={{ background: robotIdentityColor(robot.id) }} aria-hidden="true" /><strong>{robot.id}</strong>
        <small>{robot.model || "—"} · {displayNumber(robot.x, 2)}; {displayNumber(robot.y, 2)}</small>
        <button type="button" className="icon-button" aria-label={t("Taslağı sil: {id}", { id: robot.id })} title={t("Sil")} onClick={() => remove(robot.id)}>
          <Trash2 size={12} /></button></li>)}</ul>
        : <p className="detail-note">{t("Henüz taslak yok. Taslaklar sayfa yenilenince silinir.")}</p>}
    </Section>

    <div className="settings-foot setup-foot">
      <button type="button" aria-pressed={yamlOpen} onClick={() => setYamlOpen(open => !open)}><Code size={12} aria-hidden="true" /> YAML</button>
      <button type="button" onClick={reset}><RotateCcw size={12} aria-hidden="true" /> {t("Sıfırla")}</button>
      <button type="button" className="setup-primary" disabled={!draft} title={draft ? undefined : t("Önce kontrollerdeki hataları gider")} onClick={add}>
        <Plus size={12} aria-hidden="true" /> {t("Taslağa ekle")}</button>
    </div>
  </>;
}

const validRobotColor = (id: string) => robotIdentityColor(id || "robot");

// --- Map view -------------------------------------------------------------------------------------------

type DrawTool = "free" | "wall" | "rack" | "charging" | "parking" | "transfer";
const drawTools: { kind: DrawTool; label: MessageKey; icon: LucideIcon }[] = [
  { kind: "wall", label: "Duvar", icon: BrickWall }, { kind: "rack", label: "Raf", icon: Layers },
  { kind: "charging", label: "Şarj", icon: Zap }, { kind: "parking", label: "Park", icon: ParkingSquare },
  { kind: "transfer", label: "Alım / teslim", icon: Package }, { kind: "free", label: "Sil", icon: Eraser },
];
const toolIndex: Record<DrawTool, number> = { free: 0, wall: 1, rack: 2, charging: 3, parking: 4, transfer: 5 };
type MarkerTool = Marker["kind"] | "erase";
const markerTools: { kind: MarkerTool; label: MessageKey; icon: LucideIcon }[] = [
  { kind: "charging", label: "Şarj", icon: Zap }, { kind: "parking", label: "Park", icon: ParkingSquare },
  { kind: "transfer", label: "Alım / teslim", icon: Package }, { kind: "erase", label: "Sil", icon: Eraser },
];

function Tools<T extends string>({ tools, value, onChange }: { tools: { kind: T; label: MessageKey; icon: LucideIcon }[]; value: T; onChange: (kind: T) => void }) {
  return <div className="setup-tools" role="radiogroup" aria-label={t("Çizim aracı")}>
    {tools.map(({ kind, label, icon: Icon }) => <button type="button" role="radio" key={kind} aria-checked={value === kind}
      aria-label={t(label)} title={t(label)} onClick={() => onChange(kind)}><Icon size={14} aria-hidden="true" /></button>)}
  </div>;
}

/** Canvas colours come from CSS so both themes stay readable. */
const palette = (element: Element) => {
  const style = getComputedStyle(element);
  return ["free", "wall", "rack", "charging", "parking", "transfer"].map(name => style.getPropertyValue(`--setup-${name}`).trim() || "#888");
};

function DrawMap({ onSave }: { onSave: (map: DraftMap) => void }) {
  const [name, setName] = useState("depo_yeni");
  const [width, setWidth] = useState("30"), [height, setHeight] = useState("18"), [resolution, setResolution] = useState("0,05");
  const w = parseNumber(width), h = parseNumber(height), res = parseNumber(resolution);
  const valid = w !== null && h !== null && w >= 2 && h >= 2 && w <= 200 && h <= 200 && res !== null && res > 0 && res <= 1;
  const grid = useMemo(() => drawGrid(valid ? w! : 30, valid ? h! : 18), [valid, w, h]);
  const [cells, setCells] = useState(() => new Uint8Array(grid.cols * grid.rows));
  const [tool, setTool] = useState<DrawTool>("wall");
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = 12;

  useEffect(() => setCells(new Uint8Array(grid.cols * grid.rows)), [grid.cols, grid.rows]);
  useEffect(() => {
    const node = canvas.current;
    const context = node?.getContext("2d");
    if (!node || !context || cells.length !== grid.cols * grid.rows) return;
    const colors = palette(node);
    context.fillStyle = getComputedStyle(node).getPropertyValue("--setup-grid").trim() || "#ccc";
    context.fillRect(0, 0, node.width, node.height);
    for (let row = 0; row < grid.rows; row++) for (let col = 0; col < grid.cols; col++) {
      context.fillStyle = colors[cells[row * grid.cols + col]];
      context.fillRect(col * size, row * size, size - 1, size - 1);
    }
  }, [cells, grid]);

  const paint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.type === "pointermove" && !(event.buttons & 1)) return;
    const box = event.currentTarget.getBoundingClientRect();
    const col = Math.floor((event.clientX - box.left) / box.width * grid.cols), row = Math.floor((event.clientY - box.top) / box.height * grid.rows);
    if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return;
    const index = row * grid.cols + col;
    if (cells[index] === toolIndex[tool]) return;
    const next = cells.slice(); next[index] = toolIndex[tool]; setCells(next);
  };
  const count = (kind: number) => cells.reduce((sum, value) => sum + (value === kind ? 1 : 0), 0);
  const markers = { charging: count(3), parking: count(4), transfer: count(5) };
  const yaml = valid ? mapYamlText(`${name || "map"}.pgm`, { resolution: res!, origin: [-w! / 2, -h! / 2, 0], occupied: 0.65, free: 0.25, negate: false }, markers) : null;

  return <>
    <Section label={t("Boyut")} icon={Ruler}>
      <div className="setup-fields map-size">
        <label><span>{t("Harita adı")}</span><input value={name} onChange={event => setName(event.target.value.replace(/[^\w-]/g, ""))} /></label>
        <label><span>{t("Genişlik")} <small>(m)</small></span><input inputMode="decimal" value={width} onChange={event => setWidth(event.target.value)} /></label>
        <label><span>{t("Derinlik")} <small>(m)</small></span><input inputMode="decimal" value={height} onChange={event => setHeight(event.target.value)} /></label>
        <label><span>{t("Çözünürlük")} <small>(m/px)</small></span><input inputMode="decimal" value={resolution} onChange={event => setResolution(event.target.value)} /></label>
      </div>
      {valid ? <p className="detail-note">{t("{w} × {h} px · çizim hücresi {cell} m", {
        w: Math.round(w! / res!), h: Math.round(h! / res!), cell: displayNumber(grid.cell, 2) })}</p>
        : <p className="setup-bad" role="alert"><CircleX size={12} aria-hidden="true" />{t("Boyut 2–200 m, çözünürlük 0–1 m/px olmalı.")}</p>}
    </Section>
    <Section label={t("Çiz")} icon={PenLine} extra={<span>{t("tıkla · sürükle")}</span>}>
      <Tools tools={drawTools} value={tool} onChange={setTool} />
      <canvas ref={canvas} className="setup-canvas" width={grid.cols * size} height={grid.rows * size} data-testid="draw-canvas"
        role="img" aria-label={t("Çizim ızgarası {cols} × {rows}", { cols: grid.cols, rows: grid.rows })}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); paint(event); }} onPointerMove={paint} />
    </Section>
    <Output yaml={yaml} onClear={() => setCells(new Uint8Array(grid.cols * grid.rows))}
      onSave={valid ? () => onSave({ name: name || "map", source: "draw", widthM: w!, heightM: h!, resolution: res!,
        markers: markers.charging + markers.parking + markers.transfer }) : undefined} />
  </>;
}

type Loaded = { name: string; gray: Gray };

async function readImage(file: File): Promise<Gray | { error: string }> {
  if (file.size > MAP_MAX_BYTES) return { error: "bytes" };
  if (/\.pgm$/i.test(file.name)) return parsePgm(new Uint8Array(await file.arrayBuffer()));
  try {
    const bitmap = await createImageBitmap(file);
    if (bitmap.width > MAP_MAX_PX || bitmap.height > MAP_MAX_PX) return { error: "size" };
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const pixels = new Uint8ClampedArray(bitmap.width * bitmap.height);
    for (let i = 0; i < pixels.length; i++) pixels[i] = Math.round((rgba[4 * i] + rgba[4 * i + 1] + rgba[4 * i + 2]) / 3);
    return { width: bitmap.width, height: bitmap.height, pixels };
  } catch {
    return { error: "format" };
  }
}

function UploadMap({ onSave }: { onSave: (map: DraftMap) => void }) {
  const [image, setImage] = useState<Loaded | null>(null);
  const [yaml, setYaml] = useState<{ name: string; data: MapYaml } | null>(null);
  const [resolution, setResolution] = useState("0,05");
  const [error, setError] = useState<string | null>(null);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [tool, setTool] = useState<MarkerTool>("charging");
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const res = yaml?.data.resolution ?? parseNumber(resolution);
  const settings: MapYaml = yaml?.data ?? { image: null, resolution: res ?? 0.05, origin: [0, 0, 0], occupied: 0.65, free: 0.25, negate: false };
  const share = useMemo(() => image ? occupancy(image.gray, settings) : null, [image, settings.occupied, settings.free, settings.negate]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const node = canvas.current, context = node?.getContext("2d");
    if (!image || !node || !context) return;
    const data = context.createImageData(image.gray.width, image.gray.height);
    image.gray.pixels.forEach((value, i) => { data.data[4 * i] = data.data[4 * i + 1] = data.data[4 * i + 2] = value; data.data[4 * i + 3] = 255; });
    context.putImageData(data, 0, 0);
  }, [image]);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...event.target.files ?? []];
    event.target.value = "";
    setError(null);
    for (const file of files) {
      if (/\.ya?ml$/i.test(file.name)) {
        const data = parseMapYaml(await file.text());
        if ("error" in data) { setError(t("map.yaml okunamadı: {field}", { field: data.error === "thresh" ? t("eşikler") : data.error })); continue; }
        setYaml({ name: file.name, data });
      } else if (/\.(pgm|png)$/i.test(file.name)) {
        const gray = await readImage(file);
        if ("error" in gray) {
          setError(gray.error === "size" ? t("Görüntü {n} × {n} px sınırını aşıyor.", { n: MAP_MAX_PX })
            : gray.error === "bytes" ? t("Dosya 20 MB sınırını aşıyor.") : t("Görüntü okunamadı; PGM (P2/P5) veya PNG olmalı."));
          continue;
        }
        setImage({ name: file.name, gray }); setMarkers([]);
      } else setError(t("Desteklenmeyen dosya: {name}", { name: file.name }));
    }
  };
  const toMap = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - box.left) / box.width * image!.gray.width, py = (event.clientY - box.top) / box.height * image!.gray.height;
    return { x: settings.origin[0] + px * settings.resolution, y: settings.origin[1] + (image!.gray.height - py) * settings.resolution };
  };
  const widthM = image ? image.gray.width * settings.resolution : 0, heightM = image ? image.gray.height * settings.resolution : 0;
  const reach = Math.max(widthM, heightM) / 40;
  const place = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!image) return;
    const at = toMap(event);
    if (tool === "erase") {
      const nearest = markers.map((marker, index) => ({ index, d: Math.hypot(marker.x - at.x, marker.y - at.y) })).sort((a, b) => a.d - b.d)[0];
      if (nearest && nearest.d < reach * 1.5) setMarkers(markers.filter((_, index) => index !== nearest.index));
    } else setMarkers([...markers, { kind: tool, ...at }]);
  };
  const mismatch = image && yaml?.data.image && yaml.data.image.split("/").pop() !== image.name;
  const count = (kind: Marker["kind"]) => markers.filter(marker => marker.kind === kind).length;
  const text = image && res ? mapYamlText(image.name, settings, { charging: count("charging"), parking: count("parking"), transfer: count("transfer") }) : null;
  const clear = () => { setImage(null); setYaml(null); setMarkers([]); setError(null); };

  return <>
    <Section label={t("Dosyalar")} icon={FileUp}>
      <input ref={input} type="file" multiple accept=".pgm,.png,.yaml,.yml" hidden onChange={choose} aria-label={t("Harita dosyaları")} />
      <button type="button" className="setup-drop" onClick={() => input.current?.click()}><Upload size={16} aria-hidden="true" />
        <span>{t(".pgm / .png ve map.yaml seç")}</span><small>{t("en çok {n} × {n} px · tarayıcıda okunur", { n: MAP_MAX_PX })}</small></button>
      {image && <div className="setup-file"><MapIcon size={13} aria-hidden="true" /><span>{image.name}</span>
        <small>{image.gray.width} × {image.gray.height} px</small></div>}
      {yaml && <div className="setup-file"><FileCode size={13} aria-hidden="true" /><span>{yaml.name}</span>
        <small>{displayNumber(yaml.data.resolution, 3)} m/px</small></div>}
      {image && !yaml && <div className="setup-fields two"><label><span>{t("Çözünürlük")} <small>(m/px)</small></span>
        <input inputMode="decimal" value={resolution} onChange={event => setResolution(event.target.value)} /></label>
        <p className="detail-note">{t("map.yaml yok; origin 0, 0 kabul edilir.")}</p></div>}
      {mismatch && <p className="setup-warn"><TriangleAlert size={12} aria-hidden="true" />{t("map.yaml başka görüntüyü gösteriyor: {name}", { name: yaml!.data.image! })}</p>}
      {image && share && res && <p className="setup-ok"><CircleCheck size={12} aria-hidden="true" />
        {t("{w} × {h} m · origin {x}, {y} · dolu {p}", { w: displayNumber(widthM, 1), h: displayNumber(heightM, 1),
          x: displayNumber(settings.origin[0], 2), y: displayNumber(settings.origin[1], 2), p: percentLabel(share.occupied * 100, 0) })}</p>}
      {error && <p className="setup-bad" role="alert"><CircleX size={12} aria-hidden="true" />{error}</p>}
    </Section>
    {image && <Section label={t("İşaretler")} icon={MapPin} extra={<span>{t("harita kilitli")}</span>}>
      <Tools tools={markerTools} value={tool} onChange={setTool} />
      <div className="setup-upload-view">
        <canvas ref={canvas} className="setup-canvas" width={image.gray.width} height={image.gray.height} onPointerDown={place}
          data-testid="upload-canvas" role="img" aria-label={t("Yüklenen harita; {n} işaret", { n: markers.length })} />
        <svg viewBox={`0 0 ${widthM} ${heightM}`} aria-hidden="true">
          {markers.map((marker, index) => <circle key={index} className={`setup-marker ${marker.kind}`} r={reach}
            cx={marker.x - settings.origin[0]} cy={heightM - (marker.y - settings.origin[1])} />)}
        </svg>
      </div>
    </Section>}
    <Output yaml={text} onClear={clear} onSave={image && res ? () => onSave({ name: image.name.replace(/\.\w+$/, ""), source: "upload",
      widthM, heightM, resolution: settings.resolution, markers: markers.length }) : undefined} />
  </>;
}

function Output({ yaml, onClear, onSave }: { yaml: string | null; onClear: () => void; onSave?: () => void }) {
  return <>
    <Section label={t("Çıktı önizlemesi")} icon={Eye}>
      {yaml ? <pre className="setup-pre" data-testid="map-yaml">{yaml}</pre> : <p className="detail-note">{t("Harita hazır olunca map.yaml burada görünür.")}</p>}
    </Section>
    <div className="settings-foot setup-foot">
      <button type="button" onClick={onClear}><RotateCcw size={12} aria-hidden="true" /> {t("Temizle")}</button>
      <button type="button" className="setup-primary" disabled={!onSave} onClick={onSave}><Save size={12} aria-hidden="true" /> {t("Taslak kaydet")}</button>
    </div>
  </>;
}

function MapView({ onChange }: { onChange: () => void }) {
  const [source, setSource] = useState<"draw" | "upload">("draw");
  const save = (map: DraftMap) => { memory.maps = [...memory.maps.filter(item => item.name !== map.name), map]; onChange(); };
  return <>
    <div className="setup-switch"><Segmented label={t("Harita kaynağı")} value={source} onChange={setSource} options={[
      { value: "draw", text: t("Çiz"), icon: PenLine }, { value: "upload", text: t("Yükle"), icon: Upload }]} /></div>
    {source === "draw" ? <DrawMap onSave={save} /> : <UploadMap onSave={save} />}
    <Section label={t("Taslak haritalar")} icon={Layers} extra={<span>{memory.maps.length}</span>}>
      {memory.maps.length ? <ul className="setup-drafts">{memory.maps.map(map => <li key={map.name}>
        {map.source === "draw" ? <PenLine size={12} aria-hidden="true" /> : <Upload size={12} aria-hidden="true" />}<strong>{map.name}</strong>
        <small>{displayNumber(map.widthM, 1)} × {displayNumber(map.heightM, 1)} m · {t("{n} işaret", { n: map.markers })}</small>
        <button type="button" className="icon-button" aria-label={t("Taslağı sil: {id}", { id: map.name })} title={t("Sil")}
          onClick={() => { memory.maps = memory.maps.filter(item => item.name !== map.name); onChange(); }}><Trash2 size={12} /></button></li>)}</ul>
        : <p className="detail-note">{t("Henüz taslak yok. Taslaklar sayfa yenilenince silinir.")}</p>}
    </Section>
  </>;
}

/**
 * Setup tab (C5, approved 4 Dec 2026): a browser-only mock of adding a robot and creating a map. Nothing is sent to the
 * Fleet Manager, written to config/fleet.yaml or stored; adding a robot for real is a config change (C1, config apply).
 */
export function SetupPanel({ fleet, layout }: { fleet: Fleet | null; layout?: GridLayout }) {
  const [view, setView] = useState<"robot" | "map">("robot");
  const [, refresh] = useState(0);
  const changed = () => refresh(value => value + 1);
  // The scene's verified warehouse profile also works when task ingress (and so the task catalog) is off.
  const profile = useGridLayout(fleet?.backend_session_id, fleet?.source_session_id);
  const warehouse = layout ?? profile.layout;
  return <section className="card side-panel tasks-panel setup-panel" aria-labelledby="setup-panel-heading">
    <div className="side-heading"><h2 id="setup-panel-heading"><Wrench size={15} aria-hidden="true" /> {t("Kurulum")}</h2>
      <span className="setup-preview" title={t("Hiçbir şey Fleet Manager'a, config'e veya diske gitmez")}><Eye size={12} aria-hidden="true" /> {t("önizleme · gönderilmez")}</span></div>
    <div className="setup-switch"><Segmented label={t("Kurulum görünümü")} value={view} onChange={setView} options={[
      { value: "robot", text: t("Robot"), icon: Bot }, { value: "map", text: t("Harita"), icon: MapIcon }]} /></div>
    <div className="tasks-scroll">
      {view === "robot" ? <RobotView fleet={fleet} layout={warehouse} onChange={changed} /> : <MapView onChange={changed} />}
    </div>
  </section>;
}
