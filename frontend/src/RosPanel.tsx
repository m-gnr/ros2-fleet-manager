import {
  ArrowLeftRight, Bot, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Copy, Info, Link2, Network, Pause, Play,
  Radio, RefreshCw, Server, X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { robotIdentityColor } from "./scene/robotIdentity";
import { displayNumber } from "./presentation";
import { t } from "./i18n";

/** ROS tab (C5, approved 3 Dec 2026): read-only graph view from the FM runtime monitor plus one live topic echo. */
const POLL_MS = 2000;
const HISTORY = 10;
const IDLE_MS = 120_000;
const KEEPALIVE_MS = 10_000;
const EXPECTED_TOLERANCE = 0.2;

const topic = z.object({
  name: z.string(), type: z.string(), light: z.boolean(), publishers: z.number().int().nonnegative(),
  hz: z.number().nonnegative().nullable(), last_age_sec: z.number().nonnegative().nullable(), expected_hz: z.number().positive().nullable(),
});
const rosStatus = z.object({
  schema_version: z.literal(1),
  monitor_session_id: z.string(),
  generated_at_utc: z.string(),
  measuring: z.boolean(),
  sim_time_ns: z.string().regex(/^\d+$/).nullable(),
  node_count: z.number().int().nonnegative(),
  common: z.object({ fleet_manager: z.string(), clock_publishers: z.array(z.string()), topics: z.array(topic) }),
  robots: z.array(z.object({
    robot_id: z.string(), namespace: z.string(),
    managers: z.record(z.string(), z.boolean()),
    lifecycle: z.array(z.object({ node: z.string(), manager: z.string(), state: z.string().nullable() })),
    actions: z.array(z.object({ name: z.string(), type: z.string(), servers: z.array(z.string()), active_goals: z.array(z.string()).nullable() })),
    battery_publishers: z.array(z.string()),
    status_publishers: z.array(z.string()),
    topics: z.array(topic),
    tf: z.object({
      frames: z.object({ map: z.string(), odom: z.string(), base: z.string() }).nullable(),
      chain: z.array(z.object({ parent: z.string(), child: z.string(), static: z.boolean(), age_sec: z.number().nonnegative().nullable() })),
    }),
  })),
});
export type RosStatus = z.infer<typeof rosStatus>;
type RosRobot = RosStatus["robots"][number];
type Topic = z.infer<typeof topic>;
type Tone = "ok" | "warn" | "bad" | undefined;

const tail = (name: string) => name.slice(name.lastIndexOf("/") + 1);
const seconds = (value: number | null, digits = 1) => value === null ? "—" : t("{n} sn", { n: displayNumber(value, digits) });

function useRosStatus() {
  const [status, setStatus] = useState<RosStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const response = await fetch("/api/ros", { cache: "no-store", signal: AbortSignal.timeout(POLL_MS * 2) });
        if (!response.ok) throw new Error();
        const parsed = rosStatus.parse(await response.json());
        if (!stopped) { setStatus(parsed); setFailed(false); setAt(performance.now()); }
      } catch {
        if (!stopped) setFailed(true);
      }
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => { stopped = true; window.clearInterval(timer); };
  }, []);
  return { status, failed, at };
}

function topicTone(row: Topic): Tone {
  if (row.expected_hz === null || row.hz === null) return undefined;
  return Math.abs(row.hz - row.expected_hz) / row.expected_hz <= EXPECTED_TOLERANCE ? "ok" : "warn";
}

function topicValue(row: Topic) {
  if (!row.publishers) return t("yayıncı yok");
  if (!row.light) return t("{n} yayıncı", { n: row.publishers });
  if (row.hz !== null) return `${displayNumber(row.hz, 1)} Hz`;
  return row.last_age_sec === null ? t("ölçülüyor") : t("{time} önce", { time: seconds(row.last_age_sec) });
}

function robotIssues(robot: RosRobot) {
  return robot.lifecycle.filter(item => item.state !== "active").length
    + robot.actions.filter(action => action.servers.length !== 1).length
    + robot.topics.filter(row => topicTone(row) === "warn").length
    + robot.tf.chain.filter(edge => edge.age_sec === null).length
    + Object.values(robot.managers).filter(present => !present).length;
}

function Mark({ tone, title }: { tone: Tone; title?: string }) {
  if (tone === "ok") return <span className="ros-mark" data-tone="ok" title={title}><CircleCheck size={12} aria-hidden="true" /><span className="sr-only">{t("uygun")}</span></span>;
  if (tone) return <span className="ros-mark" data-tone={tone} title={title}><CircleAlert size={12} aria-hidden="true" /><span className="sr-only">{t("sorun")}</span></span>;
  return <span className="ros-mark" aria-hidden="true">—</span>;
}

// ------------------------------------------------------------------------------------------- echo

type EchoLine = { at: number; data: unknown; truncated: boolean; oversize: boolean; skipped: number };
type EchoState = "connecting" | "live" | "idle" | "closed" | "error";

function yamlish(value: unknown, indent = ""): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    if (value.every(item => item === null || typeof item !== "object")) return `[${value.map(item => typeof item === "string" ? item : JSON.stringify(item)).join(", ")}]`;
    return value.map(item => `\n${indent}- ${yamlish(item, indent + "  ").trimStart()}`).join("");
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) return "{}";
  return entries.map(([key, item]) => {
    const text = yamlish(item, indent + "  ");
    return `\n${indent}${key}:${text.startsWith("\n") ? text : ` ${text}`}`;
  }).join("");
}

export function formatMessage(value: unknown) { return yamlish(value).replace(/^\n/, ""); }

function useEcho(name: string) {
  const [lines, setLines] = useState<EchoLine[]>([]);
  const [state, setState] = useState<EchoState>("connecting");
  const [msgType, setMsgType] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const paused = useRef(false);
  const socket = useRef<WebSocket | null>(null);
  const touched = useRef(performance.now());
  const sent = useRef(-Infinity);

  useEffect(() => {
    setLines([]); setSkipped(0); setMsgType(null); setError(null); setState("connecting");
    touched.current = performance.now();
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${window.location.host}/ws/ros/echo?topic=${encodeURIComponent(name)}`);
    socket.current = ws;
    let ended = false;
    ws.onmessage = event => {
      let message: Record<string, unknown>;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.type === "meta") { setMsgType(String(message.msg_type)); setState("live"); }
      else if (message.type === "error") { setError(String(message.error ?? "")); }
      else if (message.type === "message") {
        setState("live");
        const skippedNow = Number(message.skipped) || 0;
        setSkipped(total => total + skippedNow);
        if (paused.current) return;
        setLines(list => [...list, { at: performance.now(), data: message.data, truncated: !!message.truncated,
          oversize: !!message.oversize, skipped: skippedNow }].slice(-HISTORY));
      }
    };
    ws.onclose = event => {
      if (ended) return;
      setState(event.code === 4000 ? "idle" : event.code === 1008 || event.code === 1013 ? "error" : "closed");
    };
    // Browser-side idle release; the API enforces the same two minutes.
    const idle = window.setInterval(() => {
      if (performance.now() - touched.current >= IDLE_MS && ws.readyState <= WebSocket.OPEN) {
        ended = true; ws.close(1000); setState("idle");
      }
    }, 1000);
    return () => { ended = true; window.clearInterval(idle); ws.close(1000); socket.current = null; };
  }, [name, attempt]);

  const touch = useCallback(() => {
    const now = performance.now();
    touched.current = now;
    const ws = socket.current;
    if (ws?.readyState === WebSocket.OPEN && now - sent.current >= KEEPALIVE_MS) {
      sent.current = now;
      ws.send('{"type":"keepalive"}');
    }
  }, []);
  return { lines, state, msgType, skipped, error, paused, touch, reopen: () => setAttempt(value => value + 1) };
}

function EchoViewer({ name, onClose }: { name: string; onClose: () => void }) {
  const echo = useEcho(name);
  const [isPaused, setPaused] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick(value => value + 1), 500);
    return () => window.clearInterval(timer);
  }, []);
  const lines = echo.lines;
  const index = pick === null || pick >= lines.length ? lines.length - 1 : pick;
  const shown = index >= 0 ? lines[index] : null;
  const togglePause = () => { echo.paused.current = !isPaused; setPaused(!isPaused); if (isPaused) setPick(null); };
  const copy = async () => {
    if (!shown) return;
    try { await navigator.clipboard.writeText(JSON.stringify(shown.data, null, 2)); setCopied(true); window.setTimeout(() => setCopied(false), 1200); }
    catch { setCopied(false); }
  };
  const stateText = echo.state === "connecting" ? t("bağlanıyor") : echo.state === "idle" ? t("2 dk etkileşim yok; kapatıldı")
    : echo.state === "error" ? echo.error || t("açılamadı") : echo.state === "closed" ? t("kapandı") : isPaused ? t("duraklatıldı") : t("canlı");
  return <div className="ros-echo" role="region" aria-label={t("Canlı veri: {name}", { name })} onPointerDown={echo.touch} onKeyDown={echo.touch} onWheel={echo.touch}>
    <div className="ros-echo-head">
      <Radio size={13} aria-hidden="true" /><strong title={name}>{name}</strong>
      <span className="ros-echo-actions">
        {echo.state === "live" && <button type="button" className="icon-button" onClick={togglePause}
          aria-label={isPaused ? t("Sürdür") : t("Duraklat")} title={isPaused ? t("Sürdür") : t("Duraklat")}>{isPaused ? <Play size={13} /> : <Pause size={13} />}</button>}
        {(echo.state === "idle" || echo.state === "closed" || echo.state === "error") && <button type="button" className="icon-button"
          onClick={() => { setPaused(false); echo.paused.current = false; setPick(null); echo.reopen(); }} aria-label={t("Yeniden aç")} title={t("Yeniden aç")}><RefreshCw size={13} /></button>}
        <button type="button" className="icon-button" onClick={copy} disabled={!shown} aria-label={t("Kopyala")} title={copied ? t("Kopyalandı") : t("Kopyala")}><Copy size={13} /></button>
        <button type="button" className="icon-button" onClick={onClose} aria-label={t("Canlı veriyi kapat")} title={t("Kapat")}><X size={13} /></button>
      </span>
    </div>
    <p className="ros-echo-meta">
      <span className="ros-echo-state" data-state={isPaused && echo.state === "live" ? "paused" : echo.state} data-testid="echo-state"><i aria-hidden="true" />{stateText}</span>
      {echo.msgType && <span>{echo.msgType}</span>}
      <span title={t("Tarayıcıya en çok 2 mesaj/sn gönderilir")}>{t("en çok 2/sn")}{echo.skipped ? ` · ${t("{n} atlandı", { n: echo.skipped })}` : ""}</span>
      {shown && <span>{t("{time} önce", { time: seconds((performance.now() - shown.at) / 1000) })}</span>}
    </p>
    {shown ? <pre className="ros-echo-body" data-testid="echo-body">{shown.oversize ? t("Mesaj boyut sınırını aşıyor; gösterilmedi.") : formatMessage(shown.data)}</pre>
      : <p className="detail-note">{echo.state === "live" ? t("Mesaj bekleniyor.") : " "}</p>}
    {shown?.truncated && <p className="detail-note">{t("Uzun diziler kısaltıldı.")}</p>}
    {lines.length > 1 && <div className="ros-echo-history">
      <span>Son {lines.length}</span>
      <button type="button" className="icon-button" disabled={index <= 0} onClick={() => setPick(Math.max(index - 1, 0))} aria-label={t("Önceki mesaj")}><ChevronLeft size={12} /></button>
      {lines.map((line, i) => <button type="button" key={line.at} className="ros-echo-bar" data-on={i === index || undefined}
        aria-label={t("Mesaj {n}", { n: i + 1 })} onClick={() => setPick(i === lines.length - 1 ? null : i)} />)}
      <button type="button" className="icon-button" disabled={index >= lines.length - 1} onClick={() => setPick(index + 1 >= lines.length - 1 ? null : index + 1)}
        aria-label={t("Sonraki mesaj")}><ChevronRight size={12} /></button>
    </div>}
  </div>;
}

// ------------------------------------------------------------------------------------------ panel

export function RosPanel({ robotIds, selected }: { robotIds: string[]; selected?: string }) {
  const { status, failed, at } = useRosStatus();
  const [robotId, setRobotId] = useState<string | undefined>(selected);
  const [echo, setEcho] = useState<string | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const robots = status?.robots ?? [];
  const order = robotIds.length ? robotIds : robots.map(robot => robot.robot_id);
  const current = robots.find(robot => robot.robot_id === robotId) ?? robots.find(robot => robot.robot_id === order[0]);
  const issues = robots.reduce((sum, robot) => sum + robotIssues(robot), 0) + (status && !status.common.clock_publishers.length ? 1 : 0);
  const age = at === null ? null : (performance.now() - at) / 1000;
  const choose = (id: string) => { setRobotId(id); setEcho(null); };

  const topicRow = (row: Topic) => <li key={row.name}>
    <button type="button" className="ros-row ros-topic" data-selected={echo === row.name || undefined} aria-pressed={echo === row.name}
      aria-label={t("Canlı veri: {name}", { name: row.name })} title={`${row.name} · ${row.type}`} onClick={() => setEcho(echo === row.name ? null : row.name)}>
      <span className="ros-name">{tail(row.name)}</span>
      <span className="ros-value">{topicValue(row)}</span>
      <Mark tone={topicTone(row)} title={row.expected_hz ? t("beklenen {hz} Hz", { hz: displayNumber(row.expected_hz, 0) }) : undefined} />
    </button>
  </li>;

  return <section className="card side-panel tasks-panel ros-panel" aria-labelledby="ros-panel-heading">
    <div className="side-heading"><h2 id="ros-panel-heading"><Network size={15} aria-hidden="true" /> ROS</h2>
      <span className="system-health" data-tone={!status || failed ? "warn" : issues ? "warn" : "ok"} role="status">
        <i aria-hidden="true" />{!status ? (failed ? t("Kullanılamıyor") : t("Bekleniyor")) : failed ? t("Yanıt yok")
          : issues ? t("{n} sorun", { n: issues }) : t("Sağlıklı")}{status && age !== null && ` · ${t("{n} sn önce", { n: displayNumber(age, 0) })}`}</span></div>
    <div className="tasks-scroll">
      {!status ? <div className="empty"><Network size={24} /><strong>{failed ? t("ROS gözlemi kapalı") : t("ROS durumu bekleniyor")}</strong>
        <p>{failed ? t("Fleet Manager ROS gözlemiyle başlatılmadı veya yanıt vermiyor.") : t("Backend'in ROS düğümü sorgulanıyor.")}</p></div> : <>

        <section className="detail-section" aria-label={t("Ortak")}>
          <h4><Server size={12} aria-hidden="true" />{t("Ortak")}<span>{t("{n} düğüm", { n: status.node_count })}</span></h4>
          <ul className="ros-list">
            <li className="ros-row"><span className="ros-name">{tail(status.common.fleet_manager)}</span><span className="ros-value">{t("ayakta")}</span><Mark tone="ok" /></li>
            {status.common.topics.map(row => <li key={row.name} className="ros-row" title={status.common.clock_publishers.join(", ") || undefined}>
              <span className="ros-name">{row.name}</span>
              <span className="ros-value">{row.publishers ? t("{n} yayıncı", { n: row.publishers }) : t("yayıncı yok")}</span>
              <Mark tone={row.publishers ? undefined : "warn"} /></li>)}
            <li className="ros-row"><span className="ros-name">{t("ROS saati")}</span>
              <span className="ros-value" data-testid="ros-clock">{status.sim_time_ns === null ? "—" : seconds(Number(BigInt(status.sim_time_ns) / 1_000_000n) / 1000)}</span><span /></li>
          </ul>
        </section>

        <section className="detail-section" aria-label={t("Robot")}>
          <h4><Bot size={12} aria-hidden="true" />{t("Robot")}</h4>
          <div className="ros-chips" role="radiogroup" aria-label={t("ROS robotu")}>
            {order.map(id => {
              const robot = robots.find(item => item.robot_id === id);
              const count = robot ? robotIssues(robot) : 0;
              return <button type="button" role="radio" key={id} aria-checked={current?.robot_id === id} onClick={() => choose(id)}
                className="ros-chip" title={robot?.namespace}>
                <i style={{ background: robotIdentityColor(id) }} aria-hidden="true" />{id.replace(/^robot_/, "")}
                {count > 0 && <CircleAlert size={11} className="ros-chip-warn" aria-label={t("{n} sorun", { n: count })} />}</button>;
            })}
          </div>
          {current && <p className="detail-note">{current.namespace}</p>}
        </section>

        {current && <>
          <section className="detail-section" aria-label={t("Nav2 yaşam döngüsü")}>
            <h4><RefreshCw size={12} aria-hidden="true" />{t("Nav2 yaşam döngüsü")}</h4>
            {current.lifecycle.length ? <ul className="ros-list">{current.lifecycle.map(item => <li key={item.node} className="ros-row" title={`${item.node} · ${item.manager}`}>
              <span className="ros-name">{tail(item.node)}</span>
              <span className="ros-value" data-tone={item.state === "active" ? undefined : "warn"}>{item.state ?? t("sorgulanıyor")}</span>
              <Mark tone={item.state === "active" ? "ok" : "warn"} /></li>)}</ul>
              : <p className="detail-note">{Object.values(current.managers).some(Boolean) ? t("Düğüm listesi sorgulanıyor.") : t("Yaşam döngüsü yöneticisi bulunamadı.")}</p>}
          </section>

          <section className="detail-section" aria-label={t("Action sunucuları")}>
            <h4><ArrowLeftRight size={12} aria-hidden="true" />{t("Action sunucuları")}</h4>
            <ul className="ros-list">{current.actions.map(action => {
              const count = action.servers.length;
              const goals = action.active_goals;
              return <li key={action.name} className="ros-row" title={`${action.name} · ${action.type}${count ? ` · ${action.servers.join(", ")}` : ""}`}>
                <span className="ros-name">{tail(action.name)}</span>
                <span className="ros-value">{count === 0 ? t("sunucu yok") : count > 1 ? t("{n} sunucu", { n: count }) : t("hazır")}
                  {count === 1 && goals !== null && ` · ${goals.length ? t("{n} hedef", { n: goals.length }) : t("boşta")}`}</span>
                <Mark tone={count === 1 ? "ok" : count ? "bad" : "warn"} /></li>;
            })}</ul>
          </section>

          <section className="detail-section" aria-label={t("Topic'ler")}>
            <h4><Radio size={12} aria-hidden="true" />{t("Topic'ler")}<span>{t("tıkla: canlı veri")}</span></h4>
            <ul className="ros-list">{current.topics.map(topicRow)}</ul>
            {echo && current.topics.some(row => row.name === echo) && <EchoViewer key={echo} name={echo} onClose={() => setEcho(null)} />}
            <p className="detail-note">{t("Hz yalnız hafif topic'lerde ölçülür; odom/scan gibi ağırlarda yayıncı sayısı gösterilir. İşaret yalnız onaylı beklentisi olanda (robot_status 5 Hz).")}</p>
          </section>

          <section className="detail-section" aria-label={t("TF zinciri")}>
            <h4><Link2 size={12} aria-hidden="true" />{t("TF zinciri")}</h4>
            {current.tf.frames ? <p className="ros-tf" data-testid="tf-chain">
              {current.tf.chain.map((edge, index) => <span key={`${edge.parent}-${edge.child}`} className="ros-tf-step">
                {index === 0 && <b data-tone="ok">{edge.parent}</b>}
                <i data-tone={edge.age_sec === null ? "warn" : undefined}>{edge.age_sec === null ? `→ ${t("yok")} →` : edge.static ? `→ ${t("statik")} →` : `→ ${seconds(edge.age_sec, 2)} →`}</i>
                <b data-tone={edge.age_sec === null ? "warn" : "ok"}>{edge.child}</b></span>)}</p>
              : <p className="detail-note">{t("Çerçeve adları AMCL parametrelerinden okunuyor.")}</p>}
            <p className="detail-note">{t("Okların üstü: dönüşümün backend'e son ulaşmasından beri geçen süre.")}</p>
          </section>
        </>}

        <p className="detail-note ros-foot"><Info size={11} aria-hidden="true" /> {t("Salt okunur. Backend'in ROS düğümü 2 sn'de bir sorgular; abonelikler yalnız bu sekme açıkken kurulur{measuring}. Panel DDS'e bağlanmaz, hiçbir şey yayınlamaz.", { measuring: status.measuring ? "" : ` (${t("ölçüm başlıyor")})` })}</p>
      </>}
    </div>
  </section>;
}
