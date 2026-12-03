"""Operator task cancel (docs/decisions/c5-operator-task-cancel-2026-12-03.md)."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx
import pytest

from backend.dashboard.api import create_app
from backend.dashboard.publisher import publish_fleet
from backend.fleet_manager.builder import build_fleet_manager_from_config
from backend.fleet_manager.domain import TaskResultStatus, TaskStatus
from backend.fleet_manager.event_loop import Event, FleetEventLoop
from backend.fleet_manager.persistence import SQLiteStore
from fleet_config import load_config
from tests.test_fleet_manager_outbox import action, assign, rows, runtime, status, submit  # noqa: F401

PROFILE = Path('config/fleet.warehouse-30x18.yaml').resolve()
ORIGIN = 'http://127.0.0.1:19942'


def cancel(task='t1', event_id=None):
    return Event('OPERATOR_CANCEL', {'task_id': task}, event_id=event_id or f'cancel-{uuid4()}')


async def on_pickup_leg(loop, loaded=False, phase=1):
    await assign(loop)
    moving = status(seq=2, epoch=1, task='t1', state=2, phase=phase)
    moving.payload['is_loaded'] = loaded
    await loop.submit(moving)


def cancel_commands(loop):
    return [r for r in rows(loop, 'outbox_events') if r['kind'] == 'CANCEL_TASK']


def test_queued_task_cancels_at_once_and_high_is_refused(runtime):
    async def scenario():
        await runtime.start()
        await runtime.submit(submit('low', priority=3))
        await runtime.submit(submit('high', priority=1))
        assert runtime.core.operator_cancel_block('low') is None
        assert await runtime.submit(cancel('low')) == 'APPLIED'
        assert runtime.core.queue.get('low') is None
        assert runtime.core._canceled_tasks['low'].status == TaskStatus.CANCELED
        assert await runtime.submit(cancel('high')) == 'REJECTED'
        assert runtime.core.operator_cancel_block('high') == 'HIGH_PRIORITY'
        assert runtime.core.queue.get('high') is not None
        assert await runtime.submit(cancel('low')) == 'REJECTED'
        assert not cancel_commands(runtime)
        saved = {r['task_id']: r['status'] for r in rows(runtime, 'tasks')}
        assert saved['low'] == 'CANCELED'
        await runtime.close()
    asyncio.run(scenario())


@pytest.mark.parametrize('loaded,phase,reason', [
    (False, 0, 'NOT_PICKUP_LEG'), (False, 2, 'NOT_PICKUP_LEG'), (True, 1, 'LOADED'),
], ids=['not-started', 'loading', 'loaded'])
def test_active_task_outside_unloaded_pickup_leg_is_refused(runtime, loaded, phase, reason):
    async def scenario():
        await runtime.start()
        await on_pickup_leg(runtime, loaded=loaded, phase=phase)
        assert runtime.core.operator_cancel_block('t1') == reason
        assert await runtime.submit(cancel()) == 'REJECTED'
        assert not runtime.core._active_tasks['t1'].operator_cancel_requested
        assert not cancel_commands(runtime)
        await runtime.close()
    asyncio.run(scenario())


def test_confirmed_stop_ends_canceled_without_requeue_or_counter(runtime):
    async def scenario():
        await runtime.start()
        await on_pickup_leg(runtime)
        assert await runtime.submit(cancel()) == 'APPLIED'
        assert runtime.core._active_tasks['t1'].operator_cancel_requested
        assert len(cancel_commands(runtime)) == 1
        assert runtime.core.operator_cancel_block('t1') == 'CANCEL_PENDING'
        assert await runtime.submit(cancel()) == 'REJECTED'
        assert len(cancel_commands(runtime)) == 1
        # Acceptance alone must not end the task.
        assert await runtime.submit(action(runtime, 'CANCEL_RESPONSE')) == 'APPLIED'
        assert 't1' in runtime.core._active_tasks
        terminal = action(runtime, result_status=TaskResultStatus.STATUS_PREEMPTED)
        assert await runtime.submit(terminal) == 'APPLIED'
        task = runtime.core._canceled_tasks['t1']
        assert (task.status, task.preemption_count) == (TaskStatus.CANCELED, 0)
        assert runtime.core.queue.get('t1') is None and not runtime.core._active_tasks
        robot = runtime.core.tracker.get_robot('r1')
        assert robot.current_task_id is None and robot.active_goal_uuid is None
        await runtime.submit(status(seq=3, epoch=1))
        await runtime.submit(Event('TICK', {'current_time': 10}))
        assert not runtime.core._active_tasks
        await runtime.close()
    asyncio.run(scenario())


def test_declined_cancel_keeps_the_task_and_natural_result_wins(runtime):
    async def scenario():
        await runtime.start()
        await on_pickup_leg(runtime)
        await runtime.submit(cancel())
        assert await runtime.submit(action(runtime, 'CANCEL_RESPONSE', accepted=False)) == 'APPLIED'
        task = runtime.core._active_tasks['t1']
        assert not task.operator_cancel_requested
        assert await runtime.submit(cancel()) == 'APPLIED'
        assert len(cancel_commands(runtime)) == 2
        # The robot reached pickup anyway: the real success is kept.
        assert await runtime.submit(action(runtime)) == 'APPLIED'
        assert runtime.core._completed_tasks['t1'].status == TaskStatus.COMPLETED
        assert 't1' not in runtime.core._canceled_tasks
        await runtime.close()
    asyncio.run(scenario())


def test_robot_with_operator_cancel_is_not_a_preemption_victim(runtime):
    async def scenario():
        await runtime.start()
        await on_pickup_leg(runtime)
        await runtime.submit(cancel())
        await runtime.submit(submit('high', priority=1))
        await runtime.submit(Event('TICK', {'current_time': 10}))
        assert not runtime.core._pending_preemption_assignments
        assert runtime.core.queue.get('high') is not None
        await runtime.close()
    asyncio.run(scenario())


def test_web_cancel_is_session_fenced_idempotent_and_published(tmp_path):
    async def scenario(folder):
        config = load_config(PROFILE)
        core, _ = build_fleet_manager_from_config(PROFILE)
        snapshot = folder/'latest.json'
        with closing(SQLiteStore(tmp_path/'fleet.sqlite3')) as store:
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
                            ids = {}
                            for priority in ('LOW', 'HIGH'):
                                created = await client.post('/api/tasks', headers=headers, json=dict(
                                    request_id=str(uuid4()), source_session_id=body['source_session_id'],
                                    profile_digest=body['profile_digest'], pickup_id='pick_A1',
                                    dropoff_id='packing_1', priority=priority))
                                assert created.status_code == 201, created.text
                                ids[priority] = created.json()['task_id']

                            async def published(task_id):
                                for _ in range(100):
                                    fleet = (await client.get('/api/tasks')).json()
                                    match = [t for t in fleet['tasks'] if t['task_id'] == task_id]
                                    if match:
                                        return match[0]
                                    await asyncio.sleep(.02)
                                raise AssertionError(task_id)

                            low = await published(ids['LOW'])
                            assert (low['cancellable'], low['cancel_pending']) == (True, False)
                            assert (await published(ids['HIGH']))['cancellable'] is False
                            request = dict(request_id=str(uuid4()), source_session_id=body['source_session_id'])
                            path = f"/api/tasks/{ids['LOW']}/cancel"
                            assert (await client.post(path, json=request)).status_code == 403
                            stale = await client.post(path, headers=headers, json={**request, 'source_session_id': 'old'})
                            assert stale.status_code == 409
                            done = await client.post(path, headers=headers, json=request)
                            assert done.status_code == 200 and done.json()['outcome'] == 'CANCELED', done.text
                            again = await client.post(path, headers=headers, json=request)
                            assert again.status_code == 200 and again.json()['outcome'] == 'DUPLICATE'
                            refused = await client.post(f"/api/tasks/{ids['HIGH']}/cancel", headers=headers,
                                                        json=dict(request, request_id=str(uuid4())))
                            assert refused.status_code == 409 and 'Yüksek öncelikli' in refused.json()['detail']
                            for _ in range(100):
                                if (await published(ids['LOW']))['status'] == 'CANCELED':
                                    break
                                await asyncio.sleep(.02)
                            assert (await published(ids['LOW']))['status'] == 'CANCELED'
                            saved = dict(store.connection.execute('SELECT task_id, status FROM tasks').fetchall())
                            assert saved == {ids['LOW']: 'CANCELED', ids['HIGH']: 'QUEUED'}
                            assert json.loads(store.connection.execute(
                                'SELECT snapshot FROM tasks WHERE task_id=?', (ids['LOW'],)).fetchone()[0]
                            )['preemption_count'] == 0
            finally:
                await consumer.close()
    with TemporaryDirectory(prefix='fleet-cancel-', dir='/tmp') as folder:
        asyncio.run(scenario(Path(folder)))
