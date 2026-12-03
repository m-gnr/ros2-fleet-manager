"""Display-only task route trace (C5 task detail minimap).

Points live in their own append-only table, never in the Task record: the consumer deep-copies the core and
rewrites every task on each applied event, so traces inside tasks would grow that cost for the whole scenario.
"""
import json
from math import hypot, isfinite

from ..domain import Pose2D

MAP_FRAME = "map"
TRACE_SPACING_M = 0.25
TRACE_MAX_POINTS = 4000
FINISHED = ("COMPLETED", "FAILED", "CANCELED")


class TaskTraceRecorder:
    """Owner-loop only. Samples committed RobotStatus poses of robots that own an active task."""

    def __init__(self, store):
        self.store = store
        self._last = {}  # robot_id -> ((task_id, epoch), x, y, count)

    def observe(self, core, payload):
        robot_id = payload["robot_id"]
        task = core._active_tasks_by_robot.get(robot_id)
        pose = payload.get("pose")
        if (task is None or task.assignment_epoch is None or not isinstance(pose, Pose2D)
                or pose.frame_id != MAP_FRAME or not (isfinite(pose.x) and isfinite(pose.y))):
            return
        key = (task.task_id, task.assignment_epoch)
        last = self._last.get(robot_id)
        if last is not None and last[0] == key:
            _, x, y, count = last
            if count >= TRACE_MAX_POINTS or hypot(pose.x - x, pose.y - y) < TRACE_SPACING_M:
                return
        else:
            count = 0
        count += 1
        with self.store.transaction():
            self.store.connection.execute(
                "INSERT OR IGNORE INTO task_traces VALUES (?,?,?,?,?,?,?)",
                (task.task_id, task.assignment_epoch, count, pose.x, pose.y,
                 int(bool(payload.get("is_loaded"))), int(payload.get("pose_sample_ns") or 0)),
            )
        self._last[robot_id] = (key, pose.x, pose.y, count)


def read_trace(connection, task_id):
    """The latest attempt's trace of a finished task, or None when the task is unknown or still open."""
    row = connection.execute("SELECT status, robot_id, assignment_epoch, snapshot FROM tasks WHERE task_id=?",
                             (task_id,)).fetchone()
    if row is None or row[0] not in FINISHED:
        return None
    status, robot_id, epoch, snapshot = row
    robot_id = robot_id or json.loads(snapshot).get("assigned_robot_id")
    points = [] if epoch is None else connection.execute(
        "SELECT x, y, loaded FROM task_traces WHERE task_id=? AND assignment_epoch=? ORDER BY seq",
        (task_id, epoch)).fetchall()
    distance = sum(hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(points, points[1:]))
    return dict(task_id=task_id, status=status, robot_id=robot_id, frame_id=MAP_FRAME,
                points=[[round(x, 2), round(y, 2), int(loaded)] for x, y, loaded in points],
                distance_m=round(distance, 2), truncated=len(points) >= TRACE_MAX_POINTS)
