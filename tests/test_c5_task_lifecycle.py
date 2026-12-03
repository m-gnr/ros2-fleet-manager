"""Display-only task lifecycle record for the C5 tasks tab (docs/design/c5-3d-operations.md)."""
import asyncio
from datetime import datetime, timezone
import json

import pytest

from backend.dashboard import publisher
from backend.fleet_manager.domain import FleetManagerCore, Pose2D, TaskStatus
from backend.fleet_manager.domain.models import RobotRecord
from tests.test_fleet_manager_outbox import Routes, action, assign, rows, runtime, submit  # noqa: F401
from tests.test_operator_cancel import cancel


def test_sim_time_stamps_follow_assignment_start_and_result(runtime):
    sim = [5_000_000_000]
    runtime.bind_battery_clock(lambda: sim[0])

    async def scenario():
        await runtime.start()
        await assign(runtime)
        task = runtime.core._active_tasks["t1"]
        assert task.created_sim_ns == task.assigned_sim_ns == task.first_assigned_sim_ns == 5_000_000_000
        assert task.started_sim_ns is None and task.finished_sim_ns is None
        sim[0] = 6_000_000_000
        assert await runtime.submit(action(runtime, "ACTION_FEEDBACK")) == "APPLIED"
        task = runtime.core._active_tasks["t1"]  # the consumer swaps in a new core copy per event
        assert task.status == TaskStatus.EXECUTING and task.started_sim_ns == 6_000_000_000
        sim[0] = 9_500_000_000
        assert await runtime.submit(action(runtime)) == "APPLIED"
        done = runtime.core._completed_tasks["t1"]
        assert done.finished_sim_ns == 9_500_000_000
        # Robots without battery telemetry have no measured energy; defaults are not reported.
        assert done.start_energy_wh is None and done.end_energy_wh is None
        saved = json.loads(next(r for r in rows(runtime, "tasks") if r["task_id"] == "t1")["snapshot"])
        assert saved["finished_sim_ns"] == 9_500_000_000
        fleet = publisher.project((runtime.core, {}, 0.0, None), "s", 1, datetime.now(timezone.utc))
        shown = next(t for t in fleet.tasks if t.task_id == "t1")
        assert (shown.created_sim_ns, shown.assigned_sim_ns, shown.started_sim_ns, shown.finished_sim_ns) == (
            "5000000000", "5000000000", "6000000000", "9500000000")
        assert shown.preemption_count == 0
        await runtime.close()
    asyncio.run(scenario())


def test_without_a_sim_clock_the_record_stays_empty(runtime):
    async def scenario():
        await runtime.start()
        await assign(runtime)
        task = runtime.core._active_tasks["t1"]
        assert (task.created_sim_ns, task.assigned_sim_ns, task.first_assigned_sim_ns) == (None, None, None)
        await runtime.submit(action(runtime))
        assert runtime.core._completed_tasks["t1"].finished_sim_ns is None
        await runtime.close()
    asyncio.run(scenario())


def test_reset_clock_is_not_recorded_and_queued_cancel_has_no_energy(runtime):
    sim = [0]
    runtime.bind_battery_clock(lambda: sim[0])

    async def scenario():
        await runtime.start()
        await runtime.submit(submit("q", created_at=1))
        assert runtime.core.queue.get("q").created_sim_ns is None
        sim[0] = 7_000_000_000
        assert await runtime.submit(cancel("q")) == "APPLIED"
        canceled = runtime.core._canceled_tasks["q"]
        assert canceled.finished_sim_ns == 7_000_000_000
        assert canceled.first_assigned_sim_ns is None and canceled.end_energy_wh is None
        await runtime.close()
    asyncio.run(scenario())


def test_reassignment_keeps_first_assignment_and_resets_the_attempt():
    sim = [3_000_000_000]
    core = FleetManagerCore(Routes(), Pose2D())
    core.scheduler.battery_clock_ns = lambda: sim[0]
    robot = core.register_robot("r1")
    task = core.submit_task("t1", Pose2D(1, 0), Pose2D(2, 0))
    core.queue.remove("t1")
    core._dispatch_assignment(robot, task, 0.0)
    task.started_sim_ns, task.finished_sim_ns = 3_500_000_000, 4_000_000_000
    core._active_tasks.pop("t1")
    core.queue.requeue_preempted(task)
    sim[0] = 8_000_000_000
    core.queue.remove("t1")
    core._dispatch_assignment(robot, task, 0.0)
    assert (task.first_assigned_sim_ns, task.assigned_sim_ns) == (3_000_000_000, 8_000_000_000)
    assert task.started_sim_ns is None and task.finished_sim_ns is None


def test_battery_reading_reports_only_measurements():
    reading = FleetManagerCore._battery_reading
    robot = RobotRecord(robot_id="r1")
    assert reading(robot) == (None, None)
    robot.requires_battery_telemetry = True
    assert reading(robot) == (None, None)
    robot.battery_sample_ns, robot.battery_energy_wh, robot.battery_soc_percent = 1, 42.5, 61.0
    assert reading(robot) == (42.5, 61.0)
    assert reading(None) == (None, None)


def test_assignment_keeps_the_transport_plan_and_failure_keeps_the_reason(runtime):
    async def scenario():
        await runtime.start()
        await assign(runtime)
        task = runtime.core._active_tasks["t1"]
        # The test route provider answers 1 m per leg: d_pickup + d_delivery = 2 m, k = 0.20 Wh/m.
        assert task.planned_distance_m == 2.0
        assert task.planned_transport_wh == pytest.approx(0.4)
        assert await runtime.submit(action(runtime, result_status=2, error_reason="nav2 aborted")) == "APPLIED"
        failed = runtime.core._failed_tasks["t1"]
        assert failed.status == TaskStatus.FAILED and failed.failure_reason == "nav2 aborted"
        fleet = publisher.project((runtime.core, {}, 0.0, None), "s", 1, datetime.now(timezone.utc))
        shown = next(t for t in fleet.tasks if t.task_id == "t1")
        assert (shown.failure_reason, shown.planned_distance_m) == ("nav2 aborted", 2.0)
        await runtime.close()
    asyncio.run(scenario())


def test_a_new_attempt_drops_the_previous_plan_and_reason():
    core = FleetManagerCore(Routes(), Pose2D())
    robot = core.register_robot("r1")
    task = core.submit_task("t1", Pose2D(1, 0), Pose2D(2, 0))
    task.planned_distance_m, task.planned_transport_wh, task.failure_reason = 9.0, 1.8, "old"
    core.queue.remove("t1")
    core._dispatch_assignment(robot, task, 0.0)
    assert (task.planned_distance_m, task.planned_transport_wh, task.failure_reason) == (None, None, None)
