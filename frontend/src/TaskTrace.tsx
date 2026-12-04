import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import type { Task } from "./fleet";
import type { GridLayout, MapBounds } from "./scene/gridLayout";
import { t } from "./i18n";

const traceSchema = z.object({
  task_id: z.string(), robot_id: z.string().nullable(), frame_id: z.literal("map"),
  points: z.array(z.tuple([z.number(), z.number(), z.union([z.literal(0), z.literal(1)])])).max(4000),
  distance_m: z.number().nonnegative(), truncated: z.boolean(),
});
export type TaskTrace = z.infer<typeof traceSchema>;
export type TraceState = { phase: "loading" } | { phase: "error" } | { phase: "skipped" } | { phase: "ready"; trace: TaskTrace };

/** Fetched once when a finished task's detail opens (decision A: no live trace); never for unassigned tasks. */
export function useTaskTrace(taskId: string, enabled: boolean): TraceState {
  const [state, setState] = useState<TraceState>({ phase: enabled ? "loading" : "skipped" });
  useEffect(() => {
    if (!enabled) return setState({ phase: "skipped" });
    const controller = new AbortController();
    setState({ phase: "loading" });
    fetch(`/api/tasks/${encodeURIComponent(taskId)}/trace`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) })
      .then(response => response.ok ? response.json() : Promise.reject(new Error(String(response.status))))
      .then(body => setState({ phase: "ready", trace: traceSchema.parse(body) }))
      .catch(() => { if (!controller.signal.aborted) setState({ phase: "error" }); });
    return () => controller.abort();
  }, [taskId, enabled]);
  return state;
}

/** Consecutive points with the same load state, sharing their boundary point so the line stays continuous. */
function legs(points: TaskTrace["points"]) {
  const runs: { loaded: boolean; points: [number, number][] }[] = [];
  for (const [x, y, loaded] of points) {
    const last = runs.at(-1);
    if (last && last.loaded === !!loaded) last.points.push([x, y]);
    else runs.push({ loaded: !!loaded, points: last ? [last.points.at(-1)!, [x, y]] : [[x, y]] });
  }
  return runs;
}

const PAD = 0.6;

type Project = { sx: (x: number) => number; sy: (y: number) => number };

/** Top-down warehouse frame (floor, zones, racks) shared by the task trace and station minimaps. */
export function WarehouseMinimap({ layout, points, label, className = "trace-minimap", children }: {
  layout?: GridLayout; points: [number, number][]; label: string; className?: string; children: (project: Project) => ReactNode;
}) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const box: MapBounds = layout?.bounds ?? { x_min: Math.min(...xs), x_max: Math.max(...xs), y_min: Math.min(...ys), y_max: Math.max(...ys) };
  const x0 = box.x_min - PAD;
  const width = box.x_max - box.x_min + 2 * PAD, height = box.y_max - box.y_min + 2 * PAD;
  // Map y grows north; SVG y grows down.
  const sx = (x: number) => x - x0, sy = (y: number) => box.y_max + PAD - y;
  const rect = (b: MapBounds) => ({ x: sx(b.x_min), y: sy(b.y_max), width: b.x_max - b.x_min, height: b.y_max - b.y_min });
  return <svg className={className} viewBox={`0 0 ${width.toFixed(2)} ${height.toFixed(2)}`} role="img" aria-label={label}>
    {layout && <>
      <rect {...rect(layout.bounds)} className="floor" />
      {layout.zones.map(zone => <rect key={zone.id} {...rect(zone.bounds)} className="zone" />)}
      {layout.racks.map(rack => <rect key={rack.id} {...rect(rack.bounds)} className="rack" />)}
    </>}
    {children({ sx, sy })}
  </svg>;
}

export function TraceMinimap({ trace, task, layout }: { trace: TaskTrace; task: Task; layout?: GridLayout }) {
  const points = trace.points.map(p => [p[0], p[1]] as [number, number])
    .concat([[task.pickup.x, task.pickup.y], [task.dropoff.x, task.dropoff.y]]);
  const start = trace.points[0];
  const pad = 0.5;
  return <WarehouseMinimap layout={layout} points={points}
    label={t("Depo üstten görünüm; robotun izlediği {n} noktalık yol", { n: trace.points.length })}>
    {({ sx, sy }) => {
      const line = (run: [number, number][]) => run.map(([x, y]) => `${sx(x).toFixed(2)},${sy(y).toFixed(2)}`).join(" ");
      return <>
        {legs(trace.points).map((run, index) => <polyline key={index} points={line(run.points)}
          className={run.loaded ? "leg loaded" : "leg unloaded"} data-loaded={run.loaded} />)}
        {start && <circle cx={sx(start[0])} cy={sy(start[1])} r={0.3} className="start" />}
        <rect x={sx(task.pickup.x) - pad / 2} y={sy(task.pickup.y) - pad / 2} width={pad} height={pad} className="pickup" />
        <rect x={sx(task.dropoff.x) - pad / 2} y={sy(task.dropoff.y) - pad / 2} width={pad} height={pad} className="dropoff" />
      </>;
    }}
  </WarehouseMinimap>;
}
