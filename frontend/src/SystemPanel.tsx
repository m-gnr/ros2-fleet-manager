import {
  Activity, ArrowLeftRight, CircleCheck, Clock, Database, Gauge, Info, ListTree, Lock, Plug, Play, RefreshCw, Unplug, WifiOff,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { Fleet } from "./fleet";
import type { Connection } from "./useFleet";
import { SILENCE_MS } from "./useFleet";
import { linkSummary, type LinkEventKind, type LinkMonitor } from "./linkMonitor";
import type { Fleet as SceneFleet } from "./scene/fleet";
import { robotIdentityColor } from "./scene/robotIdentity";
import { displayNumber, percentLabel, reliabilityLabel, robotReliability } from "./presentation";
import { locale, localized, t } from "./i18n";

// Limits come from existing contracts, not from this panel: 512 KiB snapshot (dashboard models), 100 task rows,
// 1.5 s snapshot drop, 2.2 s silence reconnect (useFleet), 2 s STALE and 5 s warning (C3 decisions).
const SNAPSHOT_BYTES = 512 * 1024;
const TASK_ROWS = 100;
const DROP_MS = 1500;
const STALE_SEC = 2;
const WARN_SEC = 5;
const HEALTH_EVERY_MS = 3000;
const HEALTH_KEEP = 20;

type Tone = "ok" | "warn" | "bad" | undefined;
const seconds = (value: number | null, digits = 2) => value === null ? "—" : t("{n} sn", { n: displayNumber(value, digits) });
// Short reliability labels for the narrow table; the full wording stays in the tooltip.
const shortReliability: Record<string, string> = localized({ LIVE: "Canlı", STALE: "Bayat", NO_DATA: "Veri yok", BLOCKED: "Blokeli", UNAVAILABLE: "Yok" });
const connectionText: Record<Connection, string> = localized({
  CONNECTED: "Bağlı", CONNECTING: "Bağlanıyor", RECONNECTING: "Yeniden bağlanıyor", DISCONNECTED: "Bağlantı yok",
});
const eventIcon: Record<LinkEventKind, typeof Plug> = {
  connected: RefreshCw, silence: WifiOff, closed: Unplug, product: WifiOff, scene_up: Play, scene_down: Unplug,
  session: RefreshCw, protocol: WifiOff, lock: Lock,
};
const eventTone: Record<LinkEventKind, Tone> = {
  connected: "ok", silence: "warn", closed: "warn", product: "warn", scene_up: "ok", scene_down: "warn",
  session: "warn", protocol: "bad", lock: "bad",
};

/** Polls the read-only health endpoint while the tab is open; one clock, so this is a true round trip. */
function useHealthRoundTrip() {
  const [samples, setSamples] = useState<number[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stopped = false;
    const probe = async () => {
      const started = performance.now();
      try {
        const response = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(HEALTH_EVERY_MS) });
        if (!response.ok) throw new Error();
        await response.json();
        if (!stopped) { setSamples(list => [...list, performance.now() - started].slice(-HEALTH_KEEP)); setFailed(false); }
      } catch {
        if (!stopped) setFailed(true);
      }
    };
    probe();
    const timer = window.setInterval(probe, HEALTH_EVERY_MS);
    return () => { stopped = true; window.clearInterval(timer); };
  }, []);
  return { samples, failed };
}

function Tile({ label, value, note, tone, testId }: { label: string; value: string; note?: string; tone?: Tone; testId?: string }) {
  return <div className="system-tile" data-tone={tone}><span>{label}</span><strong data-testid={testId}>{value}</strong>{note && <small>{note}</small>}</div>;
}

export function SystemPanel({ fleet, connection, link, scene }: {
  fleet: Fleet | null; connection: Connection; link: LinkMonitor; scene: SceneFleet;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick(value => value + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  const health = useHealthRoundTrip();
  const summary = linkSummary(link);
  const connected = connection === "CONNECTED";
  const rtt = health.samples.length ? health.samples[health.samples.length - 1] : null;
  const worstRtt = health.samples.length ? Math.max(...health.samples) : null;
  const worstAge = summary.ages.length ? Math.max(...summary.ages) : null;
  const robots = fleet?.robots ?? [];
  const ages = robots.map(robot => ({ robot, reliability: robotReliability(robot, connected) }));
  const sinceTone: Tone = summary.since === null ? undefined : summary.since * 1000 >= SILENCE_MS ? "bad" : "ok";
  const ageTone = (age: number | null, reliability: string): Tone => reliability === "BLOCKED" ? "bad"
    : age === null ? undefined : age >= WARN_SEC ? "bad" : age >= STALE_SEC || reliability !== "LIVE" ? "warn" : "ok";
  const issues = [
    !connected, sinceTone === "bad", health.failed,
    ...ages.map(({ robot, reliability }) => ["warn", "bad"].includes(ageTone(robot.status_age_sec, reliability) ?? "")),
  ].filter(Boolean).length;
  const share = summary.bytes === null ? null : summary.bytes / SNAPSHOT_BYTES;
  const spark = summary.ages.slice(-24);
  const sparkMax = Math.max(...spark, 1);

  return <section className="card side-panel tasks-panel system-panel" aria-labelledby="system-panel-heading">
    <div className="side-heading"><h2 id="system-panel-heading"><Activity size={15} aria-hidden="true" /> {t("Sistem")}</h2>
      <span className="system-health" data-tone={issues ? "warn" : "ok"} role="status">
        <i aria-hidden="true" />{issues ? t("{n} uyarı", { n: issues }) : t("Sağlıklı")}</span></div>
    <div className="tasks-scroll">
      <section className="detail-section" aria-label={t("Panel bağlantısı")}>
        <h4><Plug size={12} aria-hidden="true" />{t("Panel bağlantısı")}</h4>
        <div className="system-grid">
          <Tile label="WebSocket" value={connectionText[connection]} tone={connected ? "ok" : "bad"}
            note={t("{n} yeniden bağlanma", { n: summary.reconnects })} />
          <Tile label={t("Son görüntü")} value={seconds(summary.since)} tone={sinceTone} note={t("sınır {n}", { n: displayNumber(SILENCE_MS / 1000, 1) })} />
          <Tile label={t("Görüntü hızı")} value={summary.rate === null ? "—" : `${displayNumber(summary.rate, 1)} Hz`} note={t("en çok 4")} />
          <Tile label={t("Atlanan sıra")} value={String(summary.skipped)} note={t("son 1 dk")} testId="skipped" />
        </div>
      </section>

      <section className="detail-section" aria-label={t("Gecikme")}>
        <h4><ArrowLeftRight size={12} aria-hidden="true" />{t("Gecikme")}</h4>
        <div className="system-grid">
          <Tile label={t("API gidiş-dönüş")} value={health.failed ? t("Yanıt yok") : rtt === null ? "—" : `${displayNumber(rtt, 0)} ms`}
            tone={health.failed ? "bad" : undefined} note={worstRtt === null ? undefined : t("en kötü {n}", { n: displayNumber(worstRtt, 0) })} testId="rtt" />
          <Tile label={t("Görüntü yaşı ~")} value={summary.age === null ? "—" : `${displayNumber(summary.age, 0)} ms`}
            tone={summary.age === null ? undefined : summary.age >= DROP_MS ? "bad" : "ok"}
            note={t("atma {n} sn", { n: displayNumber(DROP_MS / 1000, 1) })} />
        </div>
        {spark.length > 1 && <div className="system-spark" aria-hidden="true">
          {spark.map((value, index) => <i key={index} style={{ height: `${Math.max(value / sparkMax * 100, 6)}%` }} />)}</div>}
        <p className="detail-note">{t("Gidiş-dönüş tek saatle ölçülür; görüntü yaşı iki saatin farkıdır, yaklaşıktır.")}
          {worstAge !== null && ` ${t("En kötü {n} ms.", { n: displayNumber(worstAge, 0) })}`}</p>
      </section>

      <section className="detail-section" aria-label={t("Görüntü boyutu")}>
        <h4><Database size={12} aria-hidden="true" />{t("Görüntü boyutu")}</h4>
        <p className="detail-legend"><span><strong data-testid="snapshot-size">{summary.bytes === null ? "—" : `${displayNumber(summary.bytes / 1024, 0)} KB`}</strong>&nbsp;/ 512 KB</span>
          {share !== null && <span>{percentLabel(share * 100, 0)}</span>}</p>
        <div className="detail-soc" aria-hidden="true"><i className="left" data-full={share !== null && share > .8 || undefined}
          style={{ width: `${Math.min((share ?? 0) * 100, 100)}%` }} /></div>
        <p className="detail-note">{t("Görevler {rows} satır", { rows: fleet ? `${fleet.tasks.length} / ${TASK_ROWS}` : "—" })}
          {" · "}{fleet && fleet.task_counts.total > fleet.tasks.length ? t("{n} eski kayıt düştü", { n: fleet.task_counts.total - fleet.tasks.length }) : t("sınır dolunca eski kayıtlar düşer")}</p>
      </section>

      <section className="detail-section" aria-label={t("Simülasyon")}>
        <h4><Gauge size={12} aria-hidden="true" />{t("Simülasyon")}</h4>
        <div className="system-grid">
          <Tile label={t("Gerçek zaman oranı")} value={summary.rtf === null ? "—" : `${displayNumber(summary.rtf, 2)}×`} note={t("eşik yok")} testId="rtf" />
          <Tile label={t("ROS saati")} value={seconds(summary.simSeconds, 1)} note="/clock" />
        </div>
      </section>

      <section className="detail-section" aria-label={t("Robot haberleşmesi")}>
        <h4><Clock size={12} aria-hidden="true" />{t("Robot haberleşmesi")}</h4>
        {ages.length ? <table className="system-robots">
          <colgroup><col className="robot" /><col className="state" /><col className="age" /><col className="tf" /><col /></colgroup>
          <thead><tr><th>{t("Robot")}</th><th>{t("Durum")}</th><th>{t("Yaş")}</th><th>TF</th><th>{t("Oturum")}</th></tr></thead>
          <tbody>{ages.map(({ robot, reliability }) => {
            const rate = summary.poseRate(robot.robot_id);
            const tf = scene.robots.get(robot.robot_id)?.status;
            return <tr key={robot.robot_id} data-robot-id={robot.robot_id}>
              <th scope="row"><i style={{ background: robotIdentityColor(robot.robot_id) }} aria-hidden="true" />{robot.robot_id.replace(/^robot_/, "")}</th>
              <td data-tone={ageTone(robot.status_age_sec, reliability)} title={reliabilityLabel[reliability]}>{shortReliability[reliability]}</td>
              <td>{reliability === "BLOCKED" ? "—" : seconds(robot.status_age_sec, 1)}</td>
              <td title={`TF ${tf ?? "NO_DATA"}`}>{rate === null ? tf ?? "—" : `${displayNumber(rate, 1)} Hz`}</td>
              <td data-tone={robot.telemetry === "BLOCKED" ? "bad" : robot.initial_status_verified ? "ok" : undefined}>
                {robot.telemetry === "BLOCKED" ? <><Lock size={11} aria-hidden="true" />{t("kilitli")}</>
                  : robot.initial_status_verified ? <span title={t("İlk durum doğrulandı")}><CircleCheck size={12} aria-hidden="true" /><span className="sr-only">{t("doğrulandı")}</span></span>
                  : t("bekleniyor")}</td>
            </tr>;
          })}</tbody>
        </table> : <p className="detail-note">{t("Robot verisi bekleniyor.")}</p>}
        {robots.some(robot => robot.telemetry === "BLOCKED") && <p className="detail-note"><Info size={11} aria-hidden="true" /> {t("Oturumu değişen robota yeni atama yapılmaz ve kaynak bırakılmaz; otomatik uzlaştırma yoktur.")}</p>}
      </section>

      <section className="detail-section" aria-label={t("Bağlantı olayları")}>
        <h4><ListTree size={12} aria-hidden="true" />{t("Bağlantı olayları")}<span>{t("son {n}", { n: summary.events.length })}</span></h4>
        {summary.events.length ? <ul className="system-log">{summary.events.map((event, index) => {
          const Icon = eventIcon[event.kind];
          return <li key={`${event.at}-${index}`} data-kind={event.kind} data-tone={eventTone[event.kind]}>
            <time dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleTimeString(locale())}</time>
            <Icon size={12} aria-hidden="true" /><span>{event.text}</span></li>;
        })}</ul> : <p className="detail-note">{t("Henüz olay yok.")}</p>}
        <p className="detail-note">{t("Tarayıcı belleğinde tutulur; sayfa yenilenince silinir.")}</p>
      </section>
    </div>
  </section>;
}
