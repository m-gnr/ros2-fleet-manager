import type { GridLayout, MapBounds } from "./scene/gridLayout";

/**
 * Setup tab helpers (C5, approved 4 Dec 2026). The tab is a browser-only preview: nothing here is sent to the
 * Fleet Manager or written to config/. Robots and maps are drafts that live in memory until the page reloads.
 */

export const URDF_MAX_BYTES = 1024 * 1024;
export const MAP_MAX_PX = 4000;
export const MAP_MAX_BYTES = 20 * 1024 * 1024;
export const NEAR_ROBOT_M = 1;

export type Urdf = { name: string; links: number; joints: number; base: string; radius: number | null };

/** Reads a URDF (or an already expanded XACRO): robot name, link/joint counts, root link and base footprint radius. */
export function parseUrdf(text: string): Urdf | { error: string } {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return { error: "xml" };
  const root = doc.documentElement;
  if (root.localName !== "robot") return { error: "root" };
  const links = [...root.getElementsByTagName("link")];
  if (!links.length) return { error: "links" };
  const joints = [...root.getElementsByTagName("joint")];
  const children = new Set(joints.map(joint => joint.getElementsByTagName("child")[0]?.getAttribute("link")));
  const names = links.map(link => link.getAttribute("name") ?? "");
  // Prefer the ROS base frames; otherwise the link that is no joint's child.
  const base = ["base_footprint", "base_link"].find(name => names.includes(name)) ?? names.find(name => !children.has(name)) ?? names[0];
  return { name: root.getAttribute("name") ?? "", links: links.length, joints: joints.length, base, radius: footprintRadius(links, joints, base) };
}

function geometryRadius(link: Element) {
  for (const collision of [...link.getElementsByTagName("collision")]) {
    const geometry = collision.getElementsByTagName("geometry")[0];
    if (!geometry) continue;
    const shape = geometry.firstElementChild;
    if (!shape) continue;
    if (shape.localName === "cylinder" || shape.localName === "sphere") {
      const radius = Number(shape.getAttribute("radius"));
      if (radius > 0) return radius;
    }
    if (shape.localName === "box") {
      const [x, y] = (shape.getAttribute("size") ?? "").trim().split(/\s+/).map(Number);
      if (x > 0 && y > 0) return Math.hypot(x, y) / 2;
    }
  }
  return null;
}

/** Collision radius of the base link, or of the link fixed directly under it (base_footprint usually has none). */
function footprintRadius(links: Element[], joints: Element[], base: string) {
  const byName = new Map(links.map(link => [link.getAttribute("name"), link]));
  const own = byName.get(base);
  if (own) { const radius = geometryRadius(own); if (radius) return radius; }
  for (const joint of joints) {
    if (joint.getElementsByTagName("parent")[0]?.getAttribute("link") !== base) continue;
    const child = byName.get(joint.getElementsByTagName("child")[0]?.getAttribute("link") ?? "");
    const radius = child && geometryRadius(child);
    if (radius) return radius;
  }
  return null;
}

/** Accepts a Turkish decimal comma and a typographic minus; empty or malformed is "not entered", never zero. */
export function parseNumber(value: string) {
  const text = value.trim().replace(",", ".").replace("−", "-");
  return text && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}

export const validRobotId = (id: string) => /^[a-z][a-z0-9_]{0,31}$/.test(id);

export type DraftRobot = {
  id: string; model: string; urdfName: string | null; radius: number; x: number; y: number; yaw: number;
  capacityWh: number; soc: number;
};

export type Check = { tone: "ok" | "warn" | "bad"; key: "id" | "unique" | "urdf" | "radius" | "inside" | "rack" | "near"; value?: string | number };

const circleHitsRect = (x: number, y: number, r: number, b: MapBounds) => {
  const dx = x - Math.max(b.x_min, Math.min(x, b.x_max)), dy = y - Math.max(b.y_min, Math.min(y, b.y_max));
  return dx * dx + dy * dy < r * r;
};

/** Local placement checks; warnings allow adding the draft, errors block it. */
export function robotChecks(draft: { id: string; urdf: boolean; radius: number | null; x: number | null; y: number | null },
  layout: GridLayout | undefined, others: { id: string; x: number; y: number }[], taken: string[]): Check[] {
  const checks: Check[] = [];
  checks.push(validRobotId(draft.id) ? { tone: "ok", key: "id" } : { tone: "bad", key: "id" });
  checks.push(taken.includes(draft.id) ? { tone: "bad", key: "unique" } : { tone: "ok", key: "unique" });
  checks.push(draft.urdf ? { tone: "ok", key: "urdf" } : { tone: "warn", key: "urdf" });
  checks.push(draft.radius !== null && draft.radius > 0 && draft.radius <= 2 ? { tone: "ok", key: "radius" } : { tone: "bad", key: "radius" });
  if (draft.x === null || draft.y === null) return [...checks, { tone: "bad", key: "inside" }];
  const r = draft.radius ?? 0;
  if (layout) {
    const b = layout.bounds;
    const inside = draft.x - r >= b.x_min && draft.x + r <= b.x_max && draft.y - r >= b.y_min && draft.y + r <= b.y_max;
    checks.push(inside ? { tone: "ok", key: "inside" } : { tone: "bad", key: "inside" });
    const rack = layout.racks.find(item => circleHitsRect(draft.x!, draft.y!, r, item.bounds));
    checks.push(rack ? { tone: "bad", key: "rack", value: rack.id } : { tone: "ok", key: "rack" });
  }
  const nearest = others.map(other => ({ id: other.id, d: Math.hypot(other.x - draft.x!, other.y - draft.y!) }))
    .sort((a, b) => a.d - b.d)[0];
  if (nearest && nearest.d < NEAR_ROBOT_M) checks.push({ tone: "warn", key: "near", value: nearest.id });
  return checks;
}

export function robotYaml(robot: DraftRobot) {
  return [
    `- robot_id: ${robot.id}`,
    `  namespace: /${robot.id}`,
    `  model: ${robot.model || "unknown"}`,
    ...(robot.urdfName ? [`  urdf: ${robot.urdfName}`] : []),
    `  footprint_radius: ${robot.radius.toFixed(3)}`,
    `  initial_pose: {x: ${robot.x.toFixed(2)}, y: ${robot.y.toFixed(2)}, yaw: ${robot.yaw.toFixed(2)}}`,
    `  battery: {capacity_wh: ${robot.capacityWh}, initial_soc_percent: ${robot.soc}}`,
  ].join("\n");
}

// --- Maps -------------------------------------------------------------------------------------------------

export type MapYaml = { image: string | null; resolution: number; origin: [number, number, number]; occupied: number; free: number; negate: boolean };

const yamlDefaults: MapYaml = { image: null, resolution: 0.05, origin: [0, 0, 0], occupied: 0.65, free: 0.25, negate: false };

/** The flat key set of a Nav2 map_server YAML; anything else is ignored. */
export function parseMapYaml(text: string): MapYaml | { error: string } {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z_]+)\s*:\s*(.*?)\s*(#.*)?$/.exec(line);
    if (match) values.set(match[1], match[2].replace(/^["']|["']$/g, ""));
  }
  const result = { ...yamlDefaults };
  if (values.has("image")) result.image = values.get("image")!;
  const number = (key: string) => {
    if (!values.has(key)) return undefined;
    const value = Number(values.get(key));
    return Number.isFinite(value) ? value : NaN;
  };
  const resolution = number("resolution");
  if (resolution === undefined || !(resolution > 0)) return { error: "resolution" };
  result.resolution = resolution;
  const origin = values.get("origin")?.replace(/[[\]]/g, "").split(",").map(item => Number(item.trim()));
  if (origin) {
    if (origin.length < 2 || origin.some(item => !Number.isFinite(item))) return { error: "origin" };
    result.origin = [origin[0], origin[1], origin[2] ?? 0];
  }
  const occupied = number("occupied_thresh"), free = number("free_thresh");
  if (occupied !== undefined) result.occupied = occupied;
  if (free !== undefined) result.free = free;
  if (!(result.free >= 0 && result.free < result.occupied && result.occupied <= 1)) return { error: "thresh" };
  result.negate = values.get("negate") === "1" || values.get("negate") === "true";
  return result;
}

export type Gray = { width: number; height: number; pixels: Uint8ClampedArray };

/** Binary (P5) or ASCII (P2) PGM, 8 or 16 bit, scaled to 0..255. */
export function parsePgm(bytes: Uint8Array): Gray | { error: string } {
  let at = 0;
  const token = () => {
    for (;;) {
      while (at < bytes.length && /\s/.test(String.fromCharCode(bytes[at]))) at++;
      if (bytes[at] === 35) { while (at < bytes.length && bytes[at] !== 10) at++; continue; }
      break;
    }
    const start = at;
    while (at < bytes.length && !/\s/.test(String.fromCharCode(bytes[at]))) at++;
    return String.fromCharCode(...bytes.subarray(start, at));
  };
  const magic = token();
  if (magic !== "P5" && magic !== "P2") return { error: "format" };
  const width = Number(token()), height = Number(token()), max = Number(token());
  if (!(width > 0 && height > 0 && max > 0 && max < 65536)) return { error: "format" };
  if (width > MAP_MAX_PX || height > MAP_MAX_PX) return { error: "size" };
  const pixels = new Uint8ClampedArray(width * height);
  if (magic === "P5") {
    at++;
    const wide = max > 255;
    if (bytes.length - at < pixels.length * (wide ? 2 : 1)) return { error: "format" };
    for (let i = 0; i < pixels.length; i++) {
      const value = wide ? bytes[at + 2 * i] * 256 + bytes[at + 2 * i + 1] : bytes[at + i];
      pixels[i] = Math.round(value * 255 / max);
    }
  } else {
    for (let i = 0; i < pixels.length; i++) {
      const value = Number(token());
      if (!Number.isFinite(value)) return { error: "format" };
      pixels[i] = Math.round(value * 255 / max);
    }
  }
  return { width, height, pixels };
}

/** Occupancy share as map_server would classify it (trinary mode). */
export function occupancy(gray: Gray, yaml: MapYaml) {
  let occupied = 0, free = 0;
  for (const value of gray.pixels) {
    const p = yaml.negate ? value / 255 : (255 - value) / 255;
    if (p > yaml.occupied) occupied++;
    else if (p < yaml.free) free++;
  }
  const total = gray.pixels.length;
  return { occupied: occupied / total, free: free / total, unknown: (total - occupied - free) / total };
}

export type CellKind = 0 | 1 | 2 | 3 | 4 | 5;
export const cellKinds = ["free", "wall", "rack", "charging", "parking", "transfer"] as const;
export type Marker = { kind: "charging" | "parking" | "transfer"; x: number; y: number };

/** Drawing grid: about 0.5 m cells, never more than 60 columns or 40 rows. */
export function drawGrid(widthM: number, heightM: number) {
  const cell = Math.max(0.5, widthM / 60, heightM / 40);
  return { cell, cols: Math.max(1, Math.round(widthM / cell)), rows: Math.max(1, Math.round(heightM / cell)) };
}

export function mapYamlText(image: string, yaml: Pick<MapYaml, "resolution" | "origin" | "occupied" | "free" | "negate">, markers: Record<Marker["kind"], number>) {
  const f = (value: number) => Number(value.toFixed(3)).toString();
  return [
    `image: ${image}`,
    `mode: trinary`,
    `resolution: ${f(yaml.resolution)}`,
    `origin: [${yaml.origin.map(f).join(", ")}]`,
    `negate: ${yaml.negate ? 1 : 0}`,
    `occupied_thresh: ${f(yaml.occupied)}`,
    `free_thresh: ${f(yaml.free)}`,
    `# markers: charging ${markers.charging}, parking ${markers.parking}, transfer ${markers.transfer}`,
  ].join("\n");
}

export type DraftMap = { name: string; source: "draw" | "upload"; widthM: number; heightM: number; resolution: number; markers: number };

/** Drafts survive tab switches but not a page reload (approved: memory only). */
export const memory: { robots: DraftRobot[]; maps: DraftMap[] } = { robots: [], maps: [] };
