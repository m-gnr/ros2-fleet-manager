"""Read-only ROS graph monitor and single-topic echo for the C5 ROS tab (approved 3 Dec 2026).

The monitor lives in the Fleet Manager runtime because that process already owns an rclpy node;
the panel never joins DDS. Nothing here publishes, sends goals or changes parameters: it only
reads the graph, asks lifecycle nodes for their state, reads three AMCL frame parameters and the
lifecycle managers' node list, and subscribes to config-derived topics while the tab is open.
"""
import array
import asyncio
from collections import deque
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import threading
import time
from uuid import uuid4

SCHEMA_VERSION = 1
POLL_SEC = 2.0
DEMAND_SEC = 15.0           # subscriptions and lifecycle queries stop this long after the last status request
RATE_WINDOW_SEC = 5.0
RPC_TIMEOUT_SEC = 1.5
ECHO_PERIOD_SEC = 0.5       # at most 2 messages per second to the browser
ECHO_HEARTBEAT_SEC = 2.0
ECHO_MAX_BYTES = 4096
ECHO_ITEMS = 16
ECHO_STRING = 256
MAX_STATUS_BYTES = 256 * 1024
MAX_REQUEST_BYTES = 512
STATUS_CACHE_SEC = 1.0
# Expectation approved by the user for colour; every other rate is an uncoloured measurement.
EXPECTED_HZ = {"robot_status": 5.0}
LIFECYCLE_MANAGERS = ("lifecycle_manager_localization", "lifecycle_manager_navigation")
ACTIVE_GOAL_STATES = (1, 2, 3)  # ACCEPTED, EXECUTING, CANCELING

# (suffix, ROS type, light) per robot. Light topics get a rate subscription while the tab is open;
# heavy ones only show their publisher count. Every listed topic may be echoed.
ROBOT_TOPICS = (
    ("robot_status", "fleet_interfaces/msg/RobotStatus", True),
    ("battery_state", "fleet_interfaces/msg/BatteryState", True),
    ("amcl_pose", "geometry_msgs/msg/PoseWithCovarianceStamped", True),
    ("odom", "nav_msgs/msg/Odometry", False),
    ("scan", "sensor_msgs/msg/LaserScan", False),
    ("plan", "nav_msgs/msg/Path", False),
    ("cmd_vel", "geometry_msgs/msg/Twist", False),
)
# /clock can run at the physics step rate; it stays a publisher count plus the node's ROS time.
COMMON_TOPICS = (("/clock", "rosgraph_msgs/msg/Clock", False),)
TRANSIENT_TOPICS = {"amcl_pose"}


def topic_allowlist(config):
    """Config-derived topics the panel may inspect, keyed by fully qualified name."""
    topics = {name: dict(name=name, type=kind, light=light, robot_id=None, expected_hz=None)
              for name, kind, light in COMMON_TOPICS}
    for robot in config.robots:
        for suffix, kind, light in ROBOT_TOPICS:
            name = f"{robot.namespace}/{suffix}"
            topics[name] = dict(name=name, type=kind, light=light, robot_id=robot.id,
                                expected_hz=EXPECTED_HZ.get(suffix), transient=suffix in TRANSIENT_TOPICS)
    return topics


def robot_actions(robot):
    return ((f"{robot.namespace}/execute_task", "fleet_interfaces/action/ExecuteTask"),
            (robot.nav2_action_name, "nav2_msgs/action/NavigateToPose"))


class RateWindow:
    """Receipt times on the monotonic clock; never message stamps."""

    def __init__(self, window=RATE_WINDOW_SEC):
        self.window = window
        self.times = deque()
        self.lock = threading.Lock()

    def tick(self, now=None):
        with self.lock:
            self.times.append(time.monotonic() if now is None else now)

    def read(self, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            while self.times and self.times[0] < now - self.window:
                self.times.popleft()
            times = list(self.times)
        last = times[-1] if times else None
        hz = (len(times) - 1) / (times[-1] - times[0]) if len(times) > 1 and times[-1] > times[0] else None
        return hz, (None if last is None else now - last)


def _plain(value, items, text):
    if hasattr(value, "get_fields_and_field_types"):
        return {field: _plain(getattr(value, field), items, text) for field in value.get_fields_and_field_types()}
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, str):
        return value if len(value) <= text else value[:text] + f"…(+{len(value) - text})"
    if isinstance(value, (bytes, bytearray)):
        value = list(value)
    if isinstance(value, (list, tuple, array.array)) or type(value).__name__ == "ndarray":
        sequence = list(value)
        kept = [_plain(item, items, text) for item in sequence[:items]]
        return kept + [f"…(+{len(sequence) - items})"] if len(sequence) > items else kept
    if hasattr(value, "item") and not isinstance(value, (int, bool)):
        return _plain(value.item(), items, text)
    return value


def encode_message(message, *, limit=ECHO_MAX_BYTES):
    """Short JSON view of a ROS message: long arrays and strings cut, total size bounded."""
    for items in (ECHO_ITEMS, 4):
        data = _plain(message, items, ECHO_STRING)
        raw = json.dumps(data, ensure_ascii=False, allow_nan=False)
        if len(raw.encode()) <= limit:
            return data, items < ECHO_ITEMS
    return None, True


def _stamp_ns(stamp):
    return stamp.sec * 1_000_000_000 + stamp.nanosec


class RosMonitor:
    """All rclpy calls are non-blocking; results land through futures and subscription callbacks."""

    def __init__(self, node, config, *, clock=time.monotonic):
        self.node = node
        self.config = config
        self.clock = clock
        self.session = str(uuid4())
        self.topics = topic_allowlist(config)
        self.lock = threading.Lock()
        self.demand_at = None
        self.subscriptions = {}
        self.rates = {}
        self.goals = {}
        self.edges = {}
        self.frames = {}
        self.node_names = {}
        self.states = {}
        self.clients = {}
        self.pending = {}
        self.cache = None

    # ------------------------------------------------------------------ demand
    def touch(self):
        self.demand_at = self.clock()

    def wanted(self):
        return self.demand_at is not None and self.clock() - self.demand_at <= DEMAND_SEC

    def poll(self):
        """Run on the owner asyncio loop every POLL_SEC."""
        if not self.wanted():
            self._release()
            return
        self._subscribe()
        self._query()

    # ----------------------------------------------------------- subscriptions
    def _qos(self, transient=False):
        from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
        if transient:
            return QoSProfile(depth=1, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.TRANSIENT_LOCAL)
        # Best effort reads from both reliable and best-effort publishers.
        return QoSProfile(depth=5, reliability=ReliabilityPolicy.BEST_EFFORT)

    def _subscribe(self):
        if self.subscriptions:
            return
        from action_msgs.msg import GoalStatusArray
        from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
        from rosidl_runtime_py.utilities import get_message
        from tf2_msgs.msg import TFMessage

        for name, topic in self.topics.items():
            if not topic["light"]:
                continue
            window = self.rates[name] = RateWindow()
            # raw=True: count receipts without deserializing.
            self.subscriptions[name] = self.node.create_subscription(
                get_message(topic["type"]), name, lambda _msg, window=window: window.tick(),
                self._qos(topic.get("transient", False)), raw=True)
        status_qos = QoSProfile(depth=1, reliability=ReliabilityPolicy.RELIABLE, durability=DurabilityPolicy.TRANSIENT_LOCAL)
        for robot in self.config.robots:
            for action, _kind in robot_actions(robot):
                self.subscriptions["goal:" + action] = self.node.create_subscription(
                    GoalStatusArray, action + "/_action/status",
                    lambda msg, action=action: self._goals(action, msg), status_qos)
            for suffix, static in (("tf", False), ("tf_static", True)):
                qos = QoSProfile(depth=20, reliability=ReliabilityPolicy.RELIABLE,
                                 durability=DurabilityPolicy.TRANSIENT_LOCAL) if static else self._qos()
                self.subscriptions[f"{suffix}:{robot.id}"] = self.node.create_subscription(
                    TFMessage, f"{robot.namespace}/{suffix}",
                    lambda msg, rid=robot.id, static=static: self._transforms(rid, msg, static), qos)

    def _release(self):
        for subscription in self.subscriptions.values():
            with suppress(Exception):
                self.node.destroy_subscription(subscription)
        with self.lock:
            self.subscriptions.clear()
            self.rates.clear()
            self.goals.clear()
            self.edges.clear()

    def _goals(self, action, msg):
        active = [status for status in msg.status_list if status.status in ACTIVE_GOAL_STATES]
        with self.lock:
            self.goals[action] = [bytes(status.goal_info.goal_id.uuid).hex() for status in active]

    def _transforms(self, robot_id, msg, static):
        now = time.monotonic()
        with self.lock:
            for transform in msg.transforms:
                key = (robot_id, transform.header.frame_id.lstrip("/"), transform.child_frame_id.lstrip("/"))
                self.edges[key] = (now, static)

    # --------------------------------------------------------------- services
    def _client(self, kind, name):
        if name not in self.clients:
            if kind == "state":
                from lifecycle_msgs.srv import GetState as service
            else:
                from rcl_interfaces.srv import GetParameters as service
            self.clients[name] = self.node.create_client(service, name)
        return self.clients[name]

    def _call(self, key, kind, service, request_fields, on_result):
        pending = self.pending.get(key)
        now = self.clock()
        if pending is not None:
            future, started, client = pending
            if not future.done() and now - started < RPC_TIMEOUT_SEC:
                return
            del self.pending[key]
            if future.done() and future.exception() is None:
                on_result(future.result())
            else:
                on_result(None)
                with suppress(Exception):
                    client.remove_pending_request(future)
            return
        client = self._client(kind, service)
        if not client.service_is_ready():
            on_result(False)
            return
        request = client.srv_type.Request(**request_fields)
        self.pending[key] = (client.call_async(request), now, client)

    def _query(self):
        for robot in self.config.robots:
            ns = robot.namespace
            for manager in LIFECYCLE_MANAGERS:
                def names(result, rid=robot.id, manager=manager):
                    if result:
                        values = result.values[0].string_array_value if result.values else []
                        self.node_names[(rid, manager)] = list(values)
                    elif result is False and (rid, manager) not in self.node_names:
                        self.node_names[(rid, manager)] = None
                self._call(("names", robot.id, manager), "params", f"{ns}/{manager}/get_parameters",
                           dict(names=["node_names"]), names)
                for node_name in self.node_names.get((robot.id, manager)) or ():
                    def state(result, rid=robot.id, node_name=node_name):
                        self.states[(rid, node_name)] = (
                            result.current_state.label if result else "unavailable" if result is False else "timeout")
                    self._call(("state", robot.id, node_name), "state", f"{ns}/{node_name}/get_state", {}, state)

            def frames(result, rid=robot.id):
                if result and len(result.values) == 3:
                    values = [value.string_value.lstrip("/") for value in result.values]
                    if all(values):
                        self.frames[rid] = dict(zip(("map", "odom", "base"), values))
            if robot.id not in self.frames:
                self._call(("frames", robot.id), "params", f"{ns}/amcl/get_parameters",
                           dict(names=["global_frame_id", "odom_frame_id", "base_frame_id"]), frames)

    # ------------------------------------------------------------------ graph
    def _collect(self):
        """Graph snapshot built on demand; the cache keeps repeated GETs cheap."""
        now = self.clock()
        if self.cache is not None and now - self.cache[0] < STATUS_CACHE_SEC:
            return self.cache[1]
        node = self.node
        names = {(ns.rstrip("/") + "/" + name) if ns != "/" else "/" + name
                 for name, ns in node.get_node_names_and_namespaces()}
        types = dict(node.get_topic_names_and_types())

        def publishers(topic):
            return sorted({(info.node_namespace.rstrip("/") + "/" + info.node_name)
                           for info in node.get_publishers_info_by_topic(topic)})

        def topic_row(topic):
            row = dict(name=topic["name"], type=topic["type"], light=topic["light"],
                       publishers=len(node.get_publishers_info_by_topic(topic["name"])),
                       advertised=types.get(topic["name"], []), hz=None, last_age_sec=None,
                       expected_hz=topic["expected_hz"])
            window = self.rates.get(topic["name"])
            if window is not None:
                row["hz"], row["last_age_sec"] = window.read()
            return row

        mono = time.monotonic()
        with self.lock:
            goals = {key: list(value) for key, value in self.goals.items()}
            edges = dict(self.edges)
        robots = []
        for robot in self.config.robots:
            lifecycle = []
            for manager in LIFECYCLE_MANAGERS:
                listed = self.node_names.get((robot.id, manager))
                for node_name in listed or ():
                    lifecycle.append(dict(node=f"{robot.namespace}/{node_name}", manager=manager.removeprefix("lifecycle_manager_"),
                                          state=self.states.get((robot.id, node_name))))
            managers = {manager.removeprefix("lifecycle_manager_"): f"{robot.namespace}/{manager}" in names
                        for manager in LIFECYCLE_MANAGERS}
            actions = []
            for action, kind in robot_actions(robot):
                servers = publishers(action + "/_action/status")
                actions.append(dict(name=action, type=kind, servers=servers,
                                    active_goals=goals.get(action) if self.subscriptions else None))
            frames = self.frames.get(robot.id)
            chain = []
            if frames:
                for parent, child in ((frames["map"], frames["odom"]), (frames["odom"], frames["base"])):
                    seen = edges.get((robot.id, parent, child))
                    chain.append(dict(parent=parent, child=child, static=bool(seen and seen[1]),
                                      age_sec=None if seen is None else mono - seen[0]))
            robots.append(dict(
                robot_id=robot.id, namespace=robot.namespace, managers=managers, lifecycle=lifecycle,
                actions=actions, battery_publishers=publishers(f"{robot.namespace}/battery_state"),
                status_publishers=publishers(f"{robot.namespace}/robot_status"),
                topics=[topic_row(topic) for topic in self.topics.values() if topic["robot_id"] == robot.id],
                tf=dict(frames=frames, chain=chain)))
        sim_ns = node.get_clock().now().nanoseconds
        status = dict(
            schema_version=SCHEMA_VERSION, monitor_session_id=self.session,
            generated_at_utc=datetime.now(timezone.utc).isoformat(), measuring=bool(self.subscriptions),
            sim_time_ns=str(sim_ns) if sim_ns > 0 else None, node_count=len(names),
            common=dict(fleet_manager=node.get_fully_qualified_name(), clock_publishers=publishers("/clock"),
                        topics=[topic_row(topic) for topic in self.topics.values() if topic["robot_id"] is None]),
            robots=robots)
        self.cache = (now, status)
        return status

    def status(self):
        self.touch()
        return self._collect()

    # ------------------------------------------------------------------- echo
    def echo(self, topic_name, sink):
        """Subscribe to one allowlisted topic; returns a handle whose close() destroys the subscription."""
        from rosidl_runtime_py.utilities import get_message

        topic = self.topics.get(topic_name)
        if topic is None:
            raise KeyError("Topic is not in the config-derived list")
        advertised = dict(self.node.get_topic_names_and_types()).get(topic_name, [])
        if advertised and advertised != [topic["type"]]:
            raise ValueError("Topic type differs from the expected contract")
        subscription = self.node.create_subscription(
            get_message(topic["type"]), topic_name, sink, self._qos(topic.get("transient", False)))
        node = self.node

        class Handle:
            def close(self):
                with suppress(Exception):
                    node.destroy_subscription(subscription)
        return topic, Handle()


class EchoBuffer:
    """Latest message only; the sender counts what it skipped between sends."""

    def __init__(self):
        self.lock = threading.Lock()
        self.latest = None
        self.received = 0
        self.at = None

    def __call__(self, message):
        with self.lock:
            self.latest = message
            self.received += 1
            self.at = time.monotonic()

    def take(self):
        with self.lock:
            return self.latest, self.received, self.at


async def stream_echo(buffer, writer, closed, *, period=ECHO_PERIOD_SEC, heartbeat=ECHO_HEARTBEAT_SEC):
    sent_count = 0
    last_line = time.monotonic()
    while not closed.is_set():
        message, received, at = buffer.take()
        now = time.monotonic()
        line = None
        if received > sent_count:
            data, cut = encode_message(message)
            line = dict(type="message", received=received, skipped=received - sent_count - 1,
                        received_at_utc=datetime.now(timezone.utc).isoformat(), data=data,
                        truncated=cut, oversize=data is None)
            sent_count = received
        elif now - last_line >= heartbeat:
            line = dict(type="heartbeat", received=received, last_age_sec=None if at is None else now - at)
        if line is not None:
            writer.write(json.dumps(line, ensure_ascii=False, allow_nan=False).encode() + b"\n")
            await writer.drain()
            last_line = now
        with suppress(asyncio.TimeoutError):
            await asyncio.wait_for(closed.wait(), period)


@asynccontextmanager
async def ros_server(monitor, path):
    """Unix socket: {"action":"status"} → one JSON line; {"action":"echo","topic":...} → JSON lines until closed."""
    path = Path(path)
    if path.exists() or path.is_symlink():
        raise FileExistsError(f"ROS socket already exists: {path}")
    current = {"closed": None}

    async def poller():
        while True:
            with suppress(Exception):
                monitor.poll()
            await asyncio.sleep(POLL_SEC)

    async def handle(reader, writer):
        try:
            raw = await asyncio.wait_for(reader.readline(), timeout=3)
            request = json.loads(raw)
            if request.get("action") == "status":
                data = json.dumps(monitor.status(), ensure_ascii=False, allow_nan=False).encode()
                if len(data) > MAX_STATUS_BYTES:
                    data = json.dumps(dict(error="Status exceeds size limit")).encode()
                writer.write(data + b"\n")
                await writer.drain()
                return
            if request.get("action") != "echo":
                raise ValueError("Unknown action")
            buffer = EchoBuffer()
            topic, handle_ = monitor.echo(str(request.get("topic", "")), buffer)
            # One viewer at a time: a new echo replaces the previous one.
            if current["closed"] is not None:
                current["closed"].set()
            closed = current["closed"] = asyncio.Event()
            try:
                writer.write(json.dumps(dict(type="meta", topic=topic["name"], msg_type=topic["type"],
                                             period_sec=ECHO_PERIOD_SEC, max_bytes=ECHO_MAX_BYTES)).encode() + b"\n")
                await writer.drain()
                eof = asyncio.create_task(reader.read(1))
                sender = asyncio.create_task(stream_echo(buffer, writer, closed))
                done, _ = await asyncio.wait((eof, sender), return_when=asyncio.FIRST_COMPLETED)
                closed.set()
                for task in (eof, sender):
                    task.cancel()
                    with suppress(asyncio.CancelledError, ConnectionError, OSError):
                        await task
            finally:
                handle_.close()
                if current["closed"] is closed:
                    current["closed"] = None
        except (KeyError, ValueError, asyncio.TimeoutError) as error:
            with suppress(ConnectionError, OSError):
                writer.write(json.dumps(dict(type="error", error=str(error) or type(error).__name__)).encode() + b"\n")
                await writer.drain()
        except (ConnectionError, OSError):
            pass
        finally:
            writer.close()
            with suppress(ConnectionError, OSError):
                await writer.wait_closed()

    server = await asyncio.start_unix_server(handle, path=str(path), limit=MAX_REQUEST_BYTES)
    path.chmod(0o600)
    task = asyncio.create_task(poller())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        if current["closed"] is not None:
            current["closed"].set()
        server.close()
        await server.wait_closed()
        monitor._release()
        path.unlink(missing_ok=True)
