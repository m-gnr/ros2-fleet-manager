import type { Pose, Reliability, Robot } from "./fleet";
import { locale, localized, t } from "./i18n";

export const reliabilityLabel: Record<Reliability, string> = localized({
  LIVE: "Canlı", STALE: "Bayat veri", NO_DATA: "Veri bekleniyor", BLOCKED: "Oturum blokeli",
  UNAVAILABLE: "Kullanılamıyor",
});

export const labels: Record<string, string> = localized({
  IDLE: "Boşta", EXECUTING_TASK: "Görevde", CHARGING: "Şarj oluyor",
  RETURNING_TO_CHARGE: "Şarja gidiyor", RETURNING_TO_PARK: "Parka gidiyor", ERROR: "Hata",
  NOT_CHARGING: "Şarj olmuyor", UNAVAILABLE: "Kullanılamıyor", NOT_APPLICABLE: "Uygulanmaz",
  PARKING: "Park", SAFE_WAITING: "Güvenli bekleme", FREE: "Serbest", RESERVED: "Rezerve",
  OCCUPIED: "İşgal altında", RELEASING: "Ayrılma bekleniyor", BLOCKED: "Blokeli",
  QUEUED: "Kuyrukta", ASSIGNED: "Atandı", EXECUTING: "Yürütülüyor", COMPLETED: "Tamamlandı",
  FAILED: "Başarısız", PREEMPTED: "Kesildi", CANCELED: "İptal edildi",
  HIGH: "Yüksek", MEDIUM: "Orta", LOW: "Düşük",
});

export const displayNumber = (value: number, maximumFractionDigits = 1) =>
  value.toLocaleString(locale(), { maximumFractionDigits });

/** SoC and other percentages: Turkish writes the sign first (%80), English after (80%). */
export const percentLabel = (value: number, maximumFractionDigits = 1) =>
  locale() === "tr-TR" ? `%${displayNumber(value, maximumFractionDigits)}` : `${displayNumber(value, maximumFractionDigits)}%`;

export function poseLabel(pose: Pose | null) {
  return pose ? `${displayNumber(pose.x, 2)}, ${displayNumber(pose.y, 2)} m · ${pose.frame_id}` : t("Kullanılamıyor");
}

export function simTime(value: string | null) {
  if (value === null) return t("Ölçüm yok");
  const ns = BigInt(value);
  return t("{s} sn · ROS zamanı", { s: `${ns / 1000000000n}${locale() === "tr-TR" ? "," : "."}${(ns % 1000000000n / 1000000n).toString().padStart(3, "0")}` });
}

export function telemetryAge(age: number | null, reliability: Reliability) {
  if (reliability === "STALE") return t("Veri eski");
  if (reliability !== "LIVE" || age === null) return reliability === "BLOCKED" ? t("Oturum blokeli") : t("Ölçüm yok");
  return age < 1 ? t("Az önce") : t("{n} sn önce", { n: displayNumber(Math.floor(age), 0) });
}

export function robotReliability(robot: Robot, connected: boolean): Reliability {
  return connected || ["BLOCKED", "NO_DATA"].includes(robot.telemetry) ? robot.telemetry : "STALE";
}

export function currentBattery(robot: Robot, connected: boolean) {
  return connected && robot.battery_reliability === "LIVE" ? robot.battery_soc_percent : null;
}

/** Sim-time span between two /clock ns stamps; null when either end is missing or out of order. */
export function simSpanSeconds(from: string | null, to: string | null) {
  if (from === null || to === null) return null;
  const span = BigInt(to) - BigInt(from);
  return span < 0n ? null : Number(span / 1000000n) / 1000;
}

export function durationLabel(seconds: number | null) {
  if (seconds === null) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  if (h) return t("{h} sa {m} dk", { h, m: String(m).padStart(2, "0") });
  if (m) return t("{m} dk {s} sn", { m, s: String(s).padStart(2, "0") });
  return t("{s} sn", { s });
}

/** Waiting (created → first assignment), execution (latest assignment → result) and total spans. */
export function taskDurations(task: { created_sim_ns: string | null; first_assigned_sim_ns: string | null;
  assigned_sim_ns: string | null; finished_sim_ns: string | null }) {
  return {
    waiting: simSpanSeconds(task.created_sim_ns, task.first_assigned_sim_ns),
    execution: simSpanSeconds(task.assigned_sim_ns, task.finished_sim_ns),
    total: simSpanSeconds(task.created_sim_ns, task.finished_sim_ns),
  };
}

/** Sim clock since the simulation started (Gazebo /clock), as mm:ss, or h:mm:ss past the first hour; history start/finish times (5 Dec 2026). */
export function simClock(value: string | null) {
  if (value === null) return null;
  const total = Number(BigInt(value) / 1000000000n);
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600), clock = `${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`;
  return h ? `${h}:${clock}` : clock;
}

/** Latest /clock stamp the snapshot carries; the reference for "… ago" in the task history. */
export function snapshotSimNs(fleet: { robots: readonly { status_sim_ns: string | null; battery_sim_ns: string | null; pose_sim_ns: string | null }[];
  tasks: readonly { finished_sim_ns: string | null; assigned_sim_ns: string | null; created_sim_ns: string | null }[] }) {
  let latest: bigint | null = null;
  const stamps = [...fleet.robots.flatMap(robot => [robot.status_sim_ns, robot.battery_sim_ns, robot.pose_sim_ns]),
    ...fleet.tasks.flatMap(task => [task.finished_sim_ns, task.assigned_sim_ns, task.created_sim_ns])];
  for (const stamp of stamps) if (stamp !== null && (latest === null || BigInt(stamp) > latest)) latest = BigInt(stamp);
  return latest === null ? null : latest.toString();
}

/** Coarse sim-time age: "12 sn önce", "3 dk önce", "1 sa önce". */
export function agoLabel(from: string | null, now: string | null) {
  const seconds = simSpanSeconds(from, now);
  if (seconds === null) return null;
  if (seconds < 60) return t("{n} sn önce", { n: Math.floor(seconds) });
  if (seconds < 3600) return t("{n} dk önce", { n: Math.floor(seconds / 60) });
  return t("{n} sa önce", { n: Math.floor(seconds / 3600) });
}

/** Newest finish first; records without a finish stamp keep snapshot order at the end. */
export function byFinishedDesc(a: { finished_sim_ns: string | null }, b: { finished_sim_ns: string | null }) {
  if (a.finished_sim_ns === null || b.finished_sim_ns === null) return a.finished_sim_ns === null ? b.finished_sim_ns === null ? 0 : 1 : -1;
  const diff = BigInt(b.finished_sim_ns) - BigInt(a.finished_sim_ns);
  return diff > 0n ? 1 : diff < 0n ? -1 : 0;
}

/** The FM requeues a preempted task as QUEUED in the same transaction; its counter tells it apart. */
export const isRequeued = (task: { status: string; preemption_count: number }) =>
  task.status === "PREEMPTED" || (task.status === "QUEUED" && task.preemption_count > 0);
