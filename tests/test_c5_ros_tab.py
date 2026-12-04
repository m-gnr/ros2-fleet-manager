"""Read-only ROS tab: config allowlist, bounded echo and API channel (docs/design/c5-3d-operations.md)."""
import asyncio
from contextlib import contextmanager
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.dashboard import api as api_module
from backend.dashboard.api import create_app
from backend.dashboard.ros_monitor import (ECHO_MAX_BYTES, EchoBuffer, RateWindow, encode_message, ros_server,
                                           stream_echo, topic_allowlist)
from fleet_config import load_config

PROFILE = Path('config/fleet.warehouse-30x18.yaml').resolve()
ORIGIN = 'http://127.0.0.1:19944'
# The WebSocket test client sends Host: testserver unless told otherwise.
HEADERS = {'Origin': ORIGIN, 'Host': '127.0.0.1:19944'}


class Msg:
    """Stands in for a generated ROS message: ordered fields, nested messages and sequences."""

    def __init__(self, **fields):
        self._fields = fields
        for key, value in fields.items():
            setattr(self, key, value)

    def get_fields_and_field_types(self):
        return {key: 'x' for key in self._fields}


def test_allowlist_comes_from_fleet_config():
    config = load_config(PROFILE)
    topics = topic_allowlist(config)
    for robot in config.robots:
        assert topics[f'{robot.namespace}/robot_status']['expected_hz'] == 5.0
        assert topics[f'{robot.namespace}/robot_status']['light']
        assert not topics[f'{robot.namespace}/scan']['light']
        assert topics[f'{robot.namespace}/amcl_pose']['transient']
    assert '/clock' in topics and not topics['/clock']['light']
    assert len(topics) == 1 + 7 * len(config.robots)
    # No other expectation is invented: only robot_status is coloured.
    assert {t['expected_hz'] for t in topics.values()} == {None, 5.0}


def test_encode_message_cuts_arrays_strings_and_nonfinite_values():
    message = Msg(header=Msg(frame_id='map'), ranges=[float(i) for i in range(100)], name='a' * 400,
                  bad=float('nan'), data=bytes(range(20)), flag=True)
    data, cut = encode_message(message)
    assert not cut
    assert data['header'] == {'frame_id': 'map'}
    assert data['ranges'][:16] == [float(i) for i in range(16)] and data['ranges'][16] == '…(+84)'
    assert data['name'].endswith('…(+144)') and len(data['name']) < 300
    assert data['bad'] == 'nan' and data['flag'] is True
    assert data['data'][-1] == '…(+4)'
    big = Msg(points=[Msg(x=1.0, y=2.0, z=3.0, label='p' * 250) for _ in range(40)])
    data, cut = encode_message(big)
    assert cut and len(data['points']) == 5
    assert len(json.dumps(data, ensure_ascii=False).encode()) <= ECHO_MAX_BYTES
    huge = Msg(**{f'f{i}': 'x' * 250 for i in range(40)})
    assert encode_message(huge) == (None, True)


def test_rate_window_uses_receipt_times():
    window = RateWindow(window=5)
    assert window.read(now=10) == (None, None)
    for at in (10.0, 10.2, 10.4, 10.6, 10.8):
        window.tick(now=at)
    hz, age = window.read(now=11.0)
    assert hz == pytest.approx(5.0) and age == pytest.approx(0.2)
    assert window.read(now=20.0) == (None, None)


def test_echo_sends_at_most_two_per_second_and_counts_skipped():
    async def scenario():
        buffer, closed = EchoBuffer(), asyncio.Event()
        lines = []

        class Writer:
            def write(self, data):
                lines.append(json.loads(data))

            async def drain(self):
                pass

        sender = asyncio.create_task(stream_echo(buffer, Writer(), closed, period=0.05, heartbeat=10))
        for value in range(7):
            buffer(Msg(value=value))
        await asyncio.sleep(0.08)
        buffer(Msg(value=99))
        await asyncio.sleep(0.08)
        closed.set()
        await sender
        return lines

    lines = asyncio.run(scenario())
    assert [line['data'] for line in lines] == [{'value': 6}, {'value': 99}]
    assert [line['skipped'] for line in lines] == [6, 0]


class FakeMonitor:
    def __init__(self, config):
        self.topics = topic_allowlist(config)
        self.sinks, self.closed = [], 0

    def poll(self):
        pass

    def _release(self):
        pass

    def status(self):
        return {'schema_version': 1, 'robots': []}

    def echo(self, name, sink):
        if name not in self.topics:
            raise KeyError('Topic is not in the config-derived list')
        self.sinks.append(sink)
        monitor = self

        class Handle:
            def close(self):
                monitor.closed += 1
        return self.topics[name], Handle()


@contextmanager
def runtime_socket(monitor, path):
    """Run the FM-side socket on its own loop, as the runtime does."""
    loop = asyncio.new_event_loop()
    ready, stop = threading.Event(), None

    async def main():
        nonlocal stop
        stop = asyncio.Event()
        async with ros_server(monitor, path):
            ready.set()
            await stop.wait()

    thread = threading.Thread(target=loop.run_until_complete, args=(main(),), daemon=True)
    thread.start()
    assert ready.wait(5)
    try:
        yield
    finally:
        loop.call_soon_threadsafe(stop.set)
        thread.join(5)


def test_api_serves_status_and_relays_one_allowlisted_topic(monkeypatch):
    config = load_config(PROFILE)
    robot = config.robots[0]
    topic = f'{robot.namespace}/robot_status'
    with TemporaryDirectory(dir='/tmp') as folder:
        sock = Path(folder) / 'latest.ros.sock'
        app = create_app(Path(folder) / 'latest.json', origins={ORIGIN}, fleet_config=config, ros_socket=sock)
        with TestClient(app, base_url=ORIGIN) as client:
            assert client.get('/api/ros').status_code == 503
            monitor = FakeMonitor(config)
            with runtime_socket(monitor, sock):
                assert client.get('/api/ros').json() == {'schema_version': 1, 'robots': []}
                for bad in ('/rosout', f'{robot.namespace}/cmd_vel_raw', ''):
                    with pytest.raises(WebSocketDisconnect) as error:
                        with client.websocket_connect(f'/ws/ros/echo?topic={bad}', headers=HEADERS) as ws:
                            ws.receive_text()
                    # Refused before the handshake completes: no subscription is ever requested.
                    assert error.value.code == 1008
                assert monitor.sinks == []
                with pytest.raises(WebSocketDisconnect):
                    with client.websocket_connect(f'/ws/ros/echo?topic={topic}', headers={**HEADERS, 'Origin': 'http://evil'}) as ws:
                        ws.receive_text()
                with client.websocket_connect(f'/ws/ros/echo?topic={topic}', headers=HEADERS) as ws:
                    meta = json.loads(ws.receive_text())
                    assert meta['type'] == 'meta' and meta['msg_type'] == 'fleet_interfaces/msg/RobotStatus'
                    monitor.sinks[-1](Msg(robot_id=robot.id, status_seq=7))
                    message = json.loads(ws.receive_text())
                    assert message['type'] == 'message' and message['data'] == {'robot_id': robot.id, 'status_seq': 7}
                    ws.send_text('{"type":"keepalive"}')
                    monitor.sinks[-1](Msg(robot_id=robot.id, status_seq=8))
                    assert json.loads(ws.receive_text())['data']['status_seq'] == 8
                    # Anything but a keepalive ends the view: the channel carries no commands.
                    ws.send_text('{"type":"publish"}')
                    with pytest.raises(WebSocketDisconnect) as error:
                        while True:
                            ws.receive_text()
                    assert error.value.code == 1008
                deadline = time.monotonic() + 3
                while monitor.closed < 1 and time.monotonic() < deadline:
                    time.sleep(.02)
                assert monitor.closed == 1, 'subscription must be released when the viewer closes'
                monkeypatch.setattr(api_module, 'ECHO_IDLE_SEC', 0.3)
                with client.websocket_connect(f'/ws/ros/echo?topic={topic}', headers=HEADERS) as ws:
                    assert json.loads(ws.receive_text())['type'] == 'meta'
                    with pytest.raises(WebSocketDisconnect) as error:
                        while True:
                            ws.receive_text()
                    assert error.value.code == 4000
        assert not sock.exists()


def test_ros_endpoints_need_the_fleet_config():
    with pytest.raises(ValueError):
        create_app(Path('/tmp/none.json'), origins={ORIGIN}, ros_socket=Path('/tmp/none.ros.sock'))


class FakeNode:
    """Graph answers only; RosMonitor._collect needs no rclpy import."""

    def __init__(self, config):
        robot = config.robots[0]
        self.pubs = {'/clock': [('ros_gz_bridge', '/')], f'{robot.namespace}/robot_status': [('executor_' + robot.id, robot.namespace)],
                     f'{robot.namespace}/execute_task/_action/status': [('executor_' + robot.id, robot.namespace)]}
        self.robot = robot

    def get_node_names_and_namespaces(self):
        return [('fleet_manager', '/'), ('lifecycle_manager_navigation', self.robot.namespace)]

    def get_topic_names_and_types(self):
        return [(name, ['x']) for name in self.pubs]

    def get_publishers_info_by_topic(self, topic):
        class Info:
            def __init__(self, name, ns):
                self.node_name, self.node_namespace = name, ns
        return [Info(*pub) for pub in self.pubs.get(topic, [])]

    def get_fully_qualified_name(self):
        return '/fleet_manager'

    def get_clock(self):
        class Now:
            nanoseconds = 12_500_000_000

        class Clock:
            def now(self):
                return Now()
        return Clock()


def test_monitor_status_reports_graph_lifecycle_actions_and_tf():
    from backend.dashboard.ros_monitor import RosMonitor

    config = load_config(PROFILE)
    node = FakeNode(config)
    robot = node.robot
    monitor = RosMonitor(node, config, clock=lambda: 100.0)
    monitor.node_names[(robot.id, 'lifecycle_manager_navigation')] = ['planner_server', 'bt_navigator']
    monitor.states[(robot.id, 'planner_server')] = 'active'
    monitor.states[(robot.id, 'bt_navigator')] = 'inactive'
    monitor.frames[robot.id] = dict(map='map', odom='odom', base='base_footprint')
    monitor.edges[(robot.id, 'map', 'odom')] = (time.monotonic() - 0.5, False)
    status = monitor.status()
    assert monitor.wanted() and status['sim_time_ns'] == '12500000000'
    assert status['common']['clock_publishers'] == ['/ros_gz_bridge']
    first = status['robots'][0]
    assert first['lifecycle'] == [
        dict(node=f'{robot.namespace}/planner_server', manager='navigation', state='active'),
        dict(node=f'{robot.namespace}/bt_navigator', manager='navigation', state='inactive')]
    assert first['managers'] == {'localization': False, 'navigation': True}
    assert [a['servers'] for a in first['actions']] == [[f'{robot.namespace}/executor_{robot.id}'], []]
    # Goal counts are unknown (None) while no status subscription exists, never an invented zero.
    assert all(a['active_goals'] is None for a in first['actions'])
    status_row = next(t for t in first['topics'] if t['name'].endswith('/robot_status'))
    assert status_row['publishers'] == 1 and status_row['expected_hz'] == 5.0 and status_row['hz'] is None
    chain = first['tf']['chain']
    assert chain[0]['parent'] == 'map' and 0.4 < chain[0]['age_sec'] < 2
    assert chain[1] == dict(parent='odom', child='base_footprint', static=False, age_sec=None)
    assert status['robots'][1]['tf'] == dict(frames=None, chain=[])
    json.dumps(status, allow_nan=False)
