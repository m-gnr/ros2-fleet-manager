"""Display-only task route trace for the C5 task detail minimap (docs/design/c5-3d-operations.md)."""
import asyncio
from contextlib import closing
from tempfile import TemporaryDirectory
from pathlib import Path
from uuid import uuid4

import httpx

from backend.dashboard.api import create_app
from backend.dashboard.publisher import publish_fleet
from backend.fleet_manager.builder import build_fleet_manager_from_config
from backend.fleet_manager.domain import Pose2D
from backend.fleet_manager.event_loop import FleetEventLoop
from backend.fleet_manager.persistence import SQLiteStore
from backend.fleet_manager.persistence.trace import TRACE_MAX_POINTS, read_trace
from fleet_config import load_config
from tests.test_fleet_manager_outbox import action, assign, rows, runtime, status  # noqa: F401

PROFILE = Path('config/fleet.warehouse-30x18.yaml').resolve()
ORIGIN = 'http://127.0.0.1:19943'


def moved(seq, x, y=0.0, loaded=False, frame="map"):
    event = status(seq=seq, epoch=1, task="t1", state=2, phase=1, pose=Pose2D(x, y, 0.0, frame), pose_sample_ns=seq)
    event.payload["is_loaded"] = loaded
    return event


def trace_rows(loop):
    return [(r["seq"], r["x"], r["loaded"]) for r in rows(loop, "task_traces")]


def test_active_task_poses_are_sampled_every_quarter_metre_with_load(runtime):
    async def scenario():
        runtime.enable_dashboard_sampling()
        await runtime.start()
        await assign(runtime)
        for seq, x, loaded in ((2, 0.0, False), (3, 0.1, False), (4, 0.3, False), (5, 0.6, True), (6, 0.7, True)):
            assert await runtime.submit(moved(seq, x, loaded=loaded)) == "APPLIED"
        # Odom-frame poses are not map positions and are never traced.
        assert await runtime.submit(moved(7, 5.0, frame="odom")) == "APPLIED"
        assert trace_rows(runtime) == [(1, 0.0, 0), (2, 0.3, 0), (3, 0.6, 1)]
        # An open task has no trace yet: the detail is for finished tasks only.
        assert read_trace(runtime.store.connection, "t1") is None
        await runtime.submit(action(runtime))
        trace = read_trace(runtime.store.connection, "t1")
        assert trace["points"] == [[0.0, 0.0, 0], [0.3, 0.0, 0], [0.6, 0.0, 1]]
        assert (trace["robot_id"], trace["distance_m"], trace["truncated"]) == ("r1", 0.6, False)
        await runtime.close()
    asyncio.run(scenario())


def test_without_dashboard_sampling_nothing_is_traced(runtime):
    async def scenario():
        await runtime.start()
        await assign(runtime)
        await runtime.submit(moved(2, 1.0))
        assert trace_rows(runtime) == []
        await runtime.close()
    asyncio.run(scenario())


def test_a_trace_write_failure_never_rolls_back_the_status_event(runtime, monkeypatch):
    async def scenario():
        runtime.enable_dashboard_sampling()
        await runtime.start()
        await assign(runtime)

        def broken(core, payload):
            raise RuntimeError("disk full")
        monkeypatch.setattr(runtime._task_traces, "observe", broken)
        assert await runtime.submit(moved(2, 1.0)) == "APPLIED"
        assert runtime.core.tracker.get_robot("r1").pose.x == 1.0
        assert runtime._task_traces is None
        assert await runtime.submit(moved(3, 2.0)) == "APPLIED"
        await runtime.close()
    asyncio.run(scenario())


def test_trace_is_capped_and_reports_truncation(tmp_path):
    with closing(SQLiteStore(tmp_path / "cap.db")) as store:
        db = store.connection
        db.execute("INSERT INTO tasks VALUES ('t', 'COMPLETED', NULL, 4, 'g', '{\"assigned_robot_id\": \"r9\"}')")
        db.executemany("INSERT INTO task_traces VALUES ('t', 4, ?, ?, 0, 0, 1)",
                       [(i + 1, float(i)) for i in range(TRACE_MAX_POINTS)])
        db.execute("INSERT INTO task_traces VALUES ('t', 3, 1, 99, 99, 0, 1)")  # an earlier attempt is ignored
        trace = read_trace(db, "t")
        assert trace["truncated"] and len(trace["points"]) == TRACE_MAX_POINTS
        assert trace["robot_id"] == "r9" and trace["distance_m"] == TRACE_MAX_POINTS - 1


def test_trace_api_serves_finished_tasks_only():
    async def scenario(folder):
        config = load_config(PROFILE)
        core, _ = build_fleet_manager_from_config(PROFILE)
        snapshot = folder / 'latest.json'
        with closing(SQLiteStore(folder / 'fleet.sqlite3')) as store:
            consumer = FleetEventLoop(store, core)
            await consumer.start()
            try:
                async with publish_fleet(consumer, snapshot, fleet_config=config):
                    app = create_app(snapshot, origins={ORIGIN}, fleet_config=config,
                                     task_socket=snapshot.with_suffix('.tasks.sock'))
                    async with app.router.lifespan_context(app):
                        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ORIGIN) as client:
                            for _ in range(100):
                                catalog = await client.get('/api/task-catalog')
                                if catalog.status_code == 200:
                                    break
                                await asyncio.sleep(.02)
                            body = catalog.json()
                            headers = {'Origin': ORIGIN}
                            created = await client.post('/api/tasks', headers=headers, json=dict(
                                request_id=str(uuid4()), source_session_id=body['source_session_id'],
                                profile_digest=body['profile_digest'], pickup_id='pick_A1',
                                dropoff_id='packing_1', priority='LOW'))
                            task_id = created.json()['task_id']
                            assert (await client.get(f'/api/tasks/{task_id}/trace')).status_code == 404
                            done = await client.post(f'/api/tasks/{task_id}/cancel', headers=headers, json=dict(
                                request_id=str(uuid4()), source_session_id=body['source_session_id']))
                            assert done.json()['outcome'] == 'CANCELED'
                            trace = await client.get(f'/api/tasks/{task_id}/trace')
                            assert trace.status_code == 200, trace.text
                            assert trace.json() | {'task_id': None} == dict(
                                task_id=None, status='CANCELED', robot_id=None, frame_id='map',
                                points=[], distance_m=0, truncated=False)
                            assert (await client.get('/api/tasks/unknown/trace')).status_code == 404
                            assert (await client.get(f"/api/tasks/{'x' * 200}/trace")).status_code == 422
            finally:
                await consumer.close()

    with TemporaryDirectory(dir='/tmp') as folder:
        asyncio.run(scenario(Path(folder)))
