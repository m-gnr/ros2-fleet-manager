import type { Pose, Reliability, Robot } from "./fleet";

export const reliabilityLabel: Record<Reliability, string> = {
  LIVE: "Canlı", STALE: "Bayat veri", NO_DATA: "Veri bekleniyor", BLOCKED: "Oturum blokeli",
  UNAVAILABLE: "Kullanılamıyor",
};

export const labels: Record<string, string> = {
  IDLE: "Boşta", EXECUTING_TASK: "Görevde", CHARGING: "Şarj oluyor",
  RETURNING_TO_CHARGE: "Şarja gidiyor", RETURNING_TO_PARK: "Parka gidiyor", ERROR: "Hata",
  NOT_CHARGING: "Şarj olmuyor", UNAVAILABLE: "Kullanılamıyor", NOT_APPLICABLE: "Uygulanmaz",
  PARKING: "Park", SAFE_WAITING: "Güvenli bekleme", FREE: "Serbest", RESERVED: "Rezerve",
  OCCUPIED: "İşgal altında", RELEASING: "Ayrılma bekleniyor", BLOCKED: "Blokeli",
  QUEUED: "Kuyrukta", ASSIGNED: "Atandı", EXECUTING: "Yürütülüyor", COMPLETED: "Tamamlandı",
  FAILED: "Başarısız", PREEMPTED: "Kesildi", CANCELED: "İptal edildi",
  HIGH: "Yüksek", MEDIUM: "Orta", LOW: "Düşük",
};

export const displayNumber = (value: number, maximumFractionDigits = 1) =>
  value.toLocaleString("tr-TR", { maximumFractionDigits });

export function poseLabel(pose: Pose | null) {
  return pose ? `${displayNumber(pose.x, 2)}, ${displayNumber(pose.y, 2)} m · ${pose.frame_id}` : "Kullanılamıyor";
}

export function simTime(value: string | null) {
  if (value === null) return "Ölçüm yok";
  const ns = BigInt(value);
  return `${ns / 1000000000n},${(ns % 1000000000n / 1000000n).toString().padStart(3, "0")} sn · ROS zamanı`;
}

export function telemetryAge(age: number | null, reliability: Reliability) {
  if (reliability === "STALE") return "Veri eski";
  if (reliability !== "LIVE" || age === null) return reliability === "BLOCKED" ? "Oturum blokeli" : "Ölçüm yok";
  return age < 1 ? "Az önce" : `${displayNumber(Math.floor(age), 0)} sn önce`;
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
  if (h) return `${h} sa ${String(m).padStart(2, "0")} dk`;
  if (m) return `${m} dk ${String(s).padStart(2, "0")} sn`;
  return `${s} sn`;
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

/** The FM requeues a preempted task as QUEUED in the same transaction; its counter tells it apart. */
export const isRequeued = (task: { status: string; preemption_count: number }) =>
  task.status === "PREEMPTED" || (task.status === "QUEUED" && task.preemption_count > 0);
