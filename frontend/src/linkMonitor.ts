import type { Fleet } from "./fleet";
import { displayNumber } from "./presentation";
import { t } from "./i18n";

/** Browser-side link measurements for the System tab (C5, approved 3 Dec 2026). Memory only; a reload clears them. */

export const WINDOW_MS = 60_000;
export const EVENT_LIMIT = 20;
const AGE_LIMIT = 30;

export type LinkEventKind = "connected" | "silence" | "closed" | "product" | "scene_up" | "scene_down" | "session" | "protocol" | "lock";
export type LinkEvent = { at: number; kind: LinkEventKind; text: string };

export function createLinkMonitor() {
  const state = {
    reconnects: 0,
    lastSnapshot: null as number | null,
    snapshots: [] as number[],
    skipped: [] as { at: number; count: number }[],
    ages: [] as number[],
    bytes: null as number | null,
    sim: [] as { at: number; ns: bigint }[],
    pose: new Map<string, number[]>(),
    events: [] as LinkEvent[],
    outageAt: null as number | null,
    outageKind: null as "silence" | "closed" | "product" | null,
    connectedOnce: false,
    previous: null as Fleet | null,
  };
  const prune = (now: number) => {
    const cut = now - WINDOW_MS;
    state.snapshots = state.snapshots.filter(at => at > cut);
    state.skipped = state.skipped.filter(entry => entry.at > cut);
    state.sim = state.sim.filter(entry => entry.at > now - 10_000);
    for (const [id, times] of state.pose) state.pose.set(id, times.filter(at => at > now - 5_000));
  };
  const log = (kind: LinkEventKind, text: string) => {
    state.events = [{ at: Date.now(), kind, text }, ...state.events].slice(0, EVENT_LIMIT);
  };
  return {
    read: () => state,
    log,
    /** Watchdog, close or product loss: remember when the outage began so the reconnect can say how long it took. */
    outage(kind: "silence" | "closed" | "product", text: string) {
      if (state.outageAt === null) {
        state.outageAt = performance.now();
        state.outageKind = kind;
        log(kind, text);
      }
    },
    reconnecting() { if (state.connectedOnce) state.reconnects++; },
    snapshot(next: Fleet, bytes: number, now = performance.now()) {
      const before = state.previous;
      if (state.outageAt !== null || !state.connectedOnce) {
        const gap = state.outageAt !== null && state.connectedOnce ? ` · ${t("{n} sn kopukluk", { n: displayNumber((now - state.outageAt) / 1000, 1) })}` : "";
        // Product data can stop while the socket stays open; only a socket outage is a reconnect.
        log("connected", state.connectedOnce ? `${state.outageKind === "product" ? t("Ürün verisi geri geldi") : t("Yeniden bağlandı")}${gap}`
          : t("Panel bağlandı · backend {id}", { id: `${next.backend_session_id.slice(0, 4)}…${next.backend_session_id.slice(-4)}` }));
        state.outageAt = null;
        state.outageKind = null;
        state.connectedOnce = true;
      }
      if (before) {
        if (before.backend_session_id !== next.backend_session_id) log("session", t("Backend oturumu değişti"));
        if (before.source_session_id !== next.source_session_id) log("session", t("Yayıncı oturumu değişti"));
        else if (next.sequence > before.sequence + 1) state.skipped.push({ at: now, count: next.sequence - before.sequence - 1 });
        const locked = new Set(before.robots.filter(robot => robot.telemetry === "BLOCKED").map(robot => robot.robot_id));
        for (const robot of next.robots) {
          if (robot.telemetry === "BLOCKED" && !locked.has(robot.robot_id)) log("lock", t("{id} yayıncı oturumu değişti; atama kilitli", { id: robot.robot_id }));
        }
      }
      state.previous = next;
      state.lastSnapshot = now;
      state.snapshots.push(now);
      state.bytes = bytes;
      const generated = Date.parse(next.generated_at_utc);
      if (Number.isFinite(generated)) state.ages = [...state.ages, Math.max(Date.now() - generated, 0)].slice(-AGE_LIMIT);
      const stamps = next.robots.map(robot => robot.status_sim_ns).filter((value): value is string => value !== null).map(BigInt);
      if (stamps.length) {
        const ns = stamps.reduce((a, b) => (a > b ? a : b));
        // A clock reset (new simulation) restarts the rate window.
        if (state.sim.length && ns < state.sim[state.sim.length - 1].ns) state.sim = [];
        state.sim.push({ at: now, ns });
      }
      prune(now);
    },
    /** One scene pose update per robot whose TF pose object changed. */
    poses(ids: string[], now = performance.now()) {
      for (const id of ids) state.pose.set(id, [...(state.pose.get(id) ?? []), now]);
    },
    prune,
  };
}

export type LinkMonitor = ReturnType<typeof createLinkMonitor>;

/** Rates and summaries over the current windows. */
export function linkSummary(monitor: LinkMonitor, now = performance.now()) {
  monitor.prune(now);
  const state = monitor.read();
  const recent = state.snapshots.filter(at => at > now - 10_000);
  const rate = recent.length > 1 ? (recent.length - 1) / ((recent[recent.length - 1] - recent[0]) / 1000) : null;
  const first = state.sim[0], last = state.sim[state.sim.length - 1];
  const wall = first && last ? (last.at - first.at) / 1000 : 0;
  const rtf = wall >= 2 ? Number(last.ns - first.ns) / 1e9 / wall : null;
  const poseRate = (id: string) => {
    const times = state.pose.get(id) ?? [];
    return times.length > 1 ? (times.length - 1) / ((times[times.length - 1] - times[0]) / 1000) : null;
  };
  return {
    reconnects: state.reconnects,
    since: state.lastSnapshot === null ? null : (now - state.lastSnapshot) / 1000,
    rate,
    skipped: state.skipped.reduce((sum, entry) => sum + entry.count, 0),
    ages: state.ages,
    age: state.ages.length ? state.ages[state.ages.length - 1] : null,
    bytes: state.bytes,
    rtf,
    simSeconds: last ? Number(last.ns) / 1e9 : null,
    poseRate,
    events: state.events,
  };
}
