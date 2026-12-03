import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Bot, CircleCheck, CircleX, Clock, Map as MapIcon, Route, SkipForward, TriangleAlert, Zap,
} from "lucide-react";
import type { Task } from "./fleet";
import type { GridLayout } from "./scene/gridLayout";
import { robotIdentityColor } from "./scene/robotIdentity";
import { displayNumber, durationLabel, labels, simSpanSeconds, taskDurations } from "./presentation";
import { PriorityBars } from "./TaskComposer";
import { pointName, shortName } from "./Overview";
import { TraceMinimap, useTaskTrace } from "./TaskTrace";

const resultIcon = { COMPLETED: CircleCheck, FAILED: CircleX, CANCELED: CircleX } as const;
const wh = (value: number) => `${displayNumber(value, 1)} Wh`;
const percent = (value: number) => `%${displayNumber(value, 0)}`;

/** Finished-task detail (C5 tasks tab, approved 3 Dec 2026). */
export function TaskDetail({ task, layout, mapFrame, onBack }: {
  task: Task; layout?: GridLayout; mapFrame: string; onBack: () => void;
}) {
  const ResultIcon = resultIcon[task.status as keyof typeof resultIcon] ?? CircleX;
  const status = labels[task.status] ?? task.status;
  // Unnamed poses (e.g. off-catalog) fall back to map coordinates rather than a blank.
  const where = (pose: Task["pickup"]) => pointName(pose, layout, mapFrame)
    ?? `${displayNumber(pose.x, 1)}; ${displayNumber(pose.y, 1)} m`;
  const pickup = where(task.pickup);
  const dropoff = where(task.dropoff);
  const assigned = task.first_assigned_sim_ns !== null || task.assigned_robot_id !== null;
  const { waiting, execution, total } = taskDurations(task);
  // A task canceled from the queue waited from creation to the cancel.
  const queued = assigned ? waiting : simSpanSeconds(task.created_sim_ns, task.finished_sim_ns);
  const spent = task.start_energy_wh !== null && task.end_energy_wh !== null && task.start_energy_wh >= task.end_energy_wh
    ? task.start_energy_wh - task.end_energy_wh : null;
  const trace = useTaskTrace(task.task_id, assigned);
  const travelled = trace.phase === "ready" && trace.trace.points.length > 1 ? trace.trace.distance_m : null;
  const perMetre = spent !== null && travelled ? spent / travelled : null;
  const waitShare = waiting !== null && execution !== null && waiting + execution > 0
    ? Math.round(waiting / (waiting + execution) * 100) : null;

  return <article className="task-detail" aria-labelledby="task-detail-heading" data-status={task.status.toLowerCase()}>
    <header className="task-detail-head">
      <button type="button" className="icon-button" onClick={onBack} aria-label="Geçmişe dön" title="Geçmişe dön" autoFocus>
        <ArrowLeft size={15} /></button>
      <h3 id="task-detail-heading" title={task.task_id}>{task.task_id.replace(/^web-/, "")}</h3>
      <span className="result-badge"><ResultIcon size={12} aria-hidden="true" />{status}</span>
      <span className={`priority-chip ${task.priority.toLowerCase()}`} title={`Öncelik: ${labels[task.priority]}`}>
        <PriorityBars level={{ LOW: 1, MEDIUM: 2, HIGH: 3 }[task.priority]} /><span className="sr-only">{labels[task.priority]}</span></span>
    </header>

    <dl className="task-detail-facts">
      <dt><Bot size={13} aria-label="Robot" /></dt>
      <dd>{task.assigned_robot_id ? <span className="robot-tag"><i style={{ background: robotIdentityColor(task.assigned_robot_id) }}
        aria-hidden="true" />{shortName(task.assigned_robot_id)}</span> : <span className="muted">Atanmadı</span>}</dd>
      <dt><Route size={13} aria-label="Alma ve bırakma" /></dt>
      <dd className="detail-route"><span className="pickup"><ArrowUpFromLine size={11} aria-label="Alma" />{pickup}</span>
        →<span className="dropoff"><ArrowDownToLine size={11} aria-label="Bırakma" />{dropoff}</span></dd>
      <dt><SkipForward size={13} aria-label="Kesilme" /></dt>
      <dd>{task.preemption_count ? `${task.preemption_count} kez kesildi` : "Kesilmedi"}</dd>
    </dl>

    {task.status === "FAILED" && <p className="detail-failure" role="note"><TriangleAlert size={13} aria-hidden="true" />
      <span><strong>Hata sebebi</strong>{task.failure_reason ?? "Executor sebep bildirmedi."}</span></p>}

    {!assigned ? <section className="detail-section">
      <h4><Clock size={12} aria-hidden="true" />Süre</h4>
      <p className="detail-note">Atanmadan iptal edildi. Kuyrukta {durationLabel(queued)} bekledi.</p>
    </section> : <>
      <section className="detail-section" aria-label="Süre">
        <h4><Clock size={12} aria-hidden="true" />Süre</h4>
        <p className="detail-big"><strong>{durationLabel(execution)}</strong> yürütme</p>
        {waitShare !== null && <div className="detail-bar" aria-hidden="true">
          <i className="wait" style={{ width: `${waitShare}%` }} /><i className="run" style={{ width: `${100 - waitShare}%` }} /></div>}
        <p className="detail-legend"><span><i className="dot wait" aria-hidden="true" />Bekleme {durationLabel(waiting)}</span>
          <span>Toplam {durationLabel(total)}</span></p>
      </section>

      <section className="detail-section" aria-label="Enerji">
        <h4><Zap size={12} aria-hidden="true" />Enerji</h4>
        <p className="detail-big"><strong>{spent === null ? "—" : wh(spent)}</strong> harcandı</p>
        {task.start_soc_percent !== null && task.end_soc_percent !== null && <>
          <div className="detail-soc" aria-hidden="true">
            <i className="left" style={{ width: `${Math.min(task.start_soc_percent, task.end_soc_percent)}%` }} />
            <i className="used" style={{ width: `${Math.max(task.start_soc_percent - task.end_soc_percent, 0)}%` }} /></div>
          <p className="detail-legend"><span>SoC {percent(task.start_soc_percent)} → {percent(task.end_soc_percent)}</span>
            {perMetre !== null && <span title="Harcanan enerji / kat edilen mesafe; yükleme ve bekleme tüketimi dahil">
              {displayNumber(perMetre, 3)} Wh/m</span>}</p>
        </>}
        {spent === null && <p className="detail-note">Battery Simulator ölçümü yok.</p>}
        {task.planned_transport_wh !== null && <p className="detail-plan"
          title="Fleet Manager'ın atamadaki Nav2 mesafesi × tüketim katsayısı. Şarja dönüş, güvenlik payı, yükleme ve bekleme tüketimi dahil değil.">
          <span>Taşıma tahmini <strong>{wh(task.planned_transport_wh)}</strong></span>
          <small>Kalibrasyonsuz tahmin · yükleme ve bekleme hariç</small></p>}
      </section>

      <section className="detail-section" aria-label="Rota">
        <h4><MapIcon size={12} aria-hidden="true" />İzlenen rota
          {travelled !== null && <span>{displayNumber(travelled, 1)} m</span>}</h4>
        {trace.phase === "loading" && <p className="detail-note" role="status">Rota yükleniyor…</p>}
        {trace.phase === "error" && <p className="detail-note" role="status">Rota alınamadı. Görev girişi kapalıysa rota sunulmaz.</p>}
        {trace.phase === "ready" && (trace.trace.points.length > 1 ? <>
          <TraceMinimap trace={trace.trace} task={task} layout={layout} />
          <p className="detail-legend trace-legend">
            <span><i className="trace-key unloaded" aria-hidden="true" />Alıma gidiş</span>
            <span><i className="trace-key loaded" aria-hidden="true" />Yüklü taşıma</span></p>
          {trace.trace.truncated && <p className="detail-note">Rota üst sınıra ulaştı; sonrası kaydedilmedi.</p>}
        </> : <p className="detail-note">Bu görev için rota kaydı yok.</p>)}
        {task.planned_distance_m !== null && <p className="detail-legend">
          <span>Planlanan {displayNumber(task.planned_distance_m, 1)} m</span>
          {travelled !== null && <span>Kat edilen {displayNumber(travelled, 1)} m</span>}</p>}
      </section>
    </>}
  </article>;
}
