import {
  ChevronUp, CircleAlert, CircleCheck, CircleX, ClipboardList, Clock, History, Package, PackageOpen, Plus, SkipForward, Timer, Truck,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Fleet } from "./fleet";
import type { GridLayout } from "./scene/gridLayout";
import { robotIdentityColor } from "./scene/robotIdentity";
import { durationLabel, isRequeued, labels, taskDurations } from "./presentation";
import { shortName, TaskRow, useTaskCancel } from "./Overview";
import { TaskDetail } from "./TaskDetail";

type Task = Fleet["tasks"][number];

// The Fleet Manager requeues a preempted task, so PREEMPTED is a waiting state, not a result.
const waiting = new Set(["QUEUED", "PREEMPTED"]);
const requeueNote = (task: Task) => <><SkipForward size={11} aria-hidden="true" />
  {`Kesildi${task.preemption_count > 1 ? ` (${task.preemption_count})` : ""}, yeniden kuyrukta`}</>;
const running = new Set(["ASSIGNED", "EXECUTING"]);
const finished = new Set(["COMPLETED", "FAILED", "CANCELED"]);
const historyFilters = [
  { id: "ALL", label: "Tümü" }, { id: "COMPLETED", label: "Tamamlanan" },
  { id: "FAILED", label: "Başarısız" }, { id: "CANCELED", label: "İptal" },
] as const;
type HistoryFilter = (typeof historyFilters)[number]["id"];

/** Execution time in the row; waiting and total in the tooltip (C5 tasks tab decision C). */
function Duration({ task }: { task: Task }) {
  const { waiting, execution, total } = taskDurations(task);
  const title = execution === null && total === null
    ? "Süre kaydı yok: görev simülasyon saati olmadan veya kayıt eklenmeden önce işlendi"
    : `Yürütme ${durationLabel(execution)} · Kuyrukta bekleme ${durationLabel(waiting)} · Toplam ${durationLabel(total)} · ROS zamanı`;
  return <span className="task-duration" data-known={execution !== null || undefined} title={title}>
    <Timer size={11} aria-hidden="true" />{durationLabel(execution)}</span>;
}

function RobotTag({ id }: { id: string }) {
  return <span className="robot-tag"><i style={{ background: robotIdentityColor(id) }} aria-hidden="true" />{shortName(id)}</span>;
}

function Section({ id, title, icon: Icon, count, children, tone }: {
  id: string; title: string; icon: typeof Clock; count: number; children: ReactNode; tone?: "attention";
}) {
  return <section className="tasks-section" aria-labelledby={id} data-tone={tone}>
    <h3 id={id}><Icon size={13} aria-hidden="true" />{title}<span>{count}</span></h3>
    {children}
  </section>;
}

export function TasksPanel({ fleet, connected, composer, layout, commands = false, drafting = false, onDiscardDraft }: {
  fleet: Fleet | null; connected: boolean; layout?: GridLayout; commands?: boolean;
  /** Renders the shared task form; the callback closes it after an accepted submission. */
  composer: (onAccepted: () => void) => ReactNode;
  /** A pickup/dropoff chosen elsewhere (overview tab) keeps the form open so the scene markers stay explained. */
  drafting?: boolean; onDiscardDraft?: () => void;
}) {
  const [cancelState, onCancel] = useTaskCancel(fleet);
  // Collapsed by default so the task lists get the panel height (C5 tasks tab decision A, 3 Dec 2026).
  const [composing, setComposing] = useState(drafting);
  const closeComposer = () => { setComposing(false); onDiscardDraft?.(); };
  const [filter, setFilter] = useState<HistoryFilter>("ALL");
  // Only finished tasks open a detail (decision A); a task that leaves the snapshot falls back to the list.
  const [detailId, setDetailId] = useState<string>();
  const tasks = fleet?.tasks ?? [];
  const robots = new Map((fleet?.robots ?? []).map(robot => [robot.robot_id, robot]));
  const attention = tasks.filter(task => task.review_hold || task.status === "FAILED");
  const active = tasks.filter(task => running.has(task.status));
  const queue = tasks.filter(task => waiting.has(task.status));
  const done = tasks.filter(task => finished.has(task.status));
  const shown = filter === "ALL" ? done : done.filter(task => task.status === filter);
  const detail = done.find(task => task.task_id === detailId);
  const completed = done.filter(task => task.status === "COMPLETED").length;
  const unsuccessful = done.length - completed;
  const byRobot = [...done.reduce((map, task) => {
    if (!task.assigned_robot_id) return map;
    const entry = map.get(task.assigned_robot_id) ?? { ok: 0, bad: 0 };
    entry[task.status === "COMPLETED" ? "ok" : "bad"]++;
    return map.set(task.assigned_robot_id, entry);
  }, new Map<string, { ok: number; bad: number }>())].sort(([a], [b]) => a.localeCompare(b));
  const row = (task: Task, extra?: ReactNode, cancellable = false) => <TaskRow key={task.task_id} task={task}
    layout={layout} mapFrame={fleet!.map_frame} extra={extra}
    onOpen={finished.has(task.status) ? () => setDetailId(task.task_id) : undefined}
    cancel={cancellable ? { enabled: connected && commands, state: cancelState?.taskId === task.task_id ? cancelState : undefined } : undefined}
    onCancel={cancellable ? onCancel(task.task_id) : undefined} />;
  const phase = (task: Task) => {
    const loaded = task.assigned_robot_id ? robots.get(task.assigned_robot_id)?.loaded : null;
    return <>{labels[task.status] ?? task.status}
      {loaded === true && <span className="task-load"><Package size={11} aria-hidden="true" />Yüklü</span>}
      {loaded === false && <span className="task-load"><PackageOpen size={11} aria-hidden="true" />Yüksüz</span>}</>;
  };
  const truncated = fleet ? Math.max(fleet.task_counts.total - tasks.length, 0) : 0;

  return <section className="card side-panel tasks-panel" aria-labelledby="tasks-panel-heading">
    <div className="side-heading"><h2 id="tasks-panel-heading"><ClipboardList size={15} aria-hidden="true" /> Görevler</h2>
      <span title={connected ? "Snapshot'taki toplam görev" : "Son eşitleme"}>{fleet?.task_counts.total ?? "—"}</span></div>
    <dl className="tasks-summary" aria-label="Görev özeti">
      <div data-tone="queued" title="Kuyrukta bekleyen (kesilip yeniden kuyruğa alınanlar dahil)"><dt><Clock size={13} aria-hidden="true" /><span className="sr-only">Kuyrukta</span></dt><dd>{fleet ? queue.length : "—"}</dd></div>
      <div data-tone="active" title="Atanmış veya yürütülen"><dt><Truck size={13} aria-hidden="true" /><span className="sr-only">Yürütülen</span></dt><dd>{fleet ? active.length : "—"}</dd></div>
      <div data-tone="good" title="Tamamlanan"><dt><CircleCheck size={13} aria-hidden="true" /><span className="sr-only">Tamamlanan</span></dt><dd>{fleet ? completed : "—"}</dd></div>
      <div data-tone="bad" title="Başarısız veya iptal edilen"><dt><CircleX size={13} aria-hidden="true" /><span className="sr-only">Başarısız veya iptal</span></dt><dd>{fleet ? unsuccessful : "—"}</dd></div>
    </dl>
    {composing ? <div className="composer-open" id="tasks-composer">
      <div className="composer-bar"><span><Plus size={13} aria-hidden="true" />Yeni görev</span>
        <button type="button" className="icon-button" aria-label="Formu kapat" title="Formu kapat" aria-controls="tasks-composer"
          aria-expanded="true" onClick={closeComposer}><ChevronUp size={15} /></button></div>
      {composer(() => setComposing(false))}
    </div> : <button type="button" className="composer-toggle" aria-expanded="false"
      onClick={() => setComposing(true)}><Plus size={14} aria-hidden="true" />Yeni görev</button>}
    <div className="tasks-scroll">
      {!fleet ? <p className="side-empty">Fleet Manager snapshot'ı bekleniyor</p> : detail
        ? <TaskDetail task={detail} layout={layout} mapFrame={fleet.map_frame} onBack={() => setDetailId(undefined)} /> : <>
        {attention.length > 0 && <Section id="tasks-attention" title="Dikkat" icon={CircleAlert} count={attention.length} tone="attention">
          <ul className="task-rows">{attention.map(task => row(task,
            task.review_hold ? "İnceleme bekliyor" : "Başarısız · kurtarma gerekir"))}</ul>
        </Section>}
        <Section id="tasks-active" title="Yürütülen" icon={Truck} count={active.length}>
          {active.length ? <ul className="task-rows with-cancel">{active.map(task => row(task, phase(task), true))}</ul>
            : <p className="side-empty">Yürütülen görev yok</p>}
        </Section>
        <Section id="tasks-queue" title="Kuyruk" icon={Clock} count={queue.length}>
          {queue.length ? <ul className="task-rows with-cancel">{queue.map(task => row(task, isRequeued(task) ? requeueNote(task) : undefined, true))}</ul>
            : <p className="side-empty">Kuyrukta görev yok</p>}
        </Section>
        <Section id="tasks-history" title="Geçmiş" icon={History} count={done.length}>
          {byRobot.length > 0 && <ul className="robot-results" aria-label="Robot başına sonuçlar">
            {byRobot.map(([id, { ok, bad }]) => <li key={id} title={`${id}: ${ok} tamamlanan, ${bad} tamamlanmayan`}>
              <RobotTag id={id} /><span className="ok"><CircleCheck size={11} aria-hidden="true" />{ok}</span>
              <span className="bad"><CircleX size={11} aria-hidden="true" />{bad}</span></li>)}
          </ul>}
          <div className="history-filter" role="group" aria-label="Sonuca göre süz">
            {historyFilters.map(({ id, label }) => <button type="button" key={id} aria-pressed={filter === id}
              onClick={() => setFilter(id)}>{label}</button>)}
          </div>
          {shown.length ? <ul className="task-rows">{shown.map(task => row(task, <>{!task.assigned_robot_id && "Atanmadan kapandı"}<Duration task={task} /></>))}</ul>
            : <p className="side-empty">Bu süzgeçte sonuç yok</p>}
        </Section>
        {truncated > 0 && <p className="tasks-note">Snapshot {fleet!.task_counts.total} görevin {tasks.length} tanesini taşıyor; {truncated} eski kayıt gösterilmiyor.</p>}
      </>}
    </div>
  </section>;
}
