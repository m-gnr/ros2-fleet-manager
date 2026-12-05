"""Local ASGI surface for the fleet feed and dashboard controls."""
import argparse
import os
import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path
import json
import time
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .models import MAX_BYTES, SOURCE_TTL_NS, SourceSnapshot, WireSnapshot
from .scene_stream import PROTOCOL, send_operations

POLL_SEC = 0.10
SEND_TIMEOUT_SEC = 1.0
MAX_CLIENTS = 16


def read_source(path):
    try:
        with path.open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
        if len(data) <= MAX_BYTES:
            return SourceSnapshot.model_validate_json(data)
    except (OSError, ValidationError):
        pass
    return None


class Feed:
    def __init__(self, path, *, clock=time.monotonic_ns):
        self.path = Path(path)
        self.session = str(uuid4())
        self.clock = clock
        self.captured_ns = 0
        self.snapshot = None
        self.payload = None

    def update(self, source):
        if source is None or not 0 <= self.clock() - source.captured_monotonic_ns <= SOURCE_TTL_NS:
            return
        previous = self.snapshot
        fleet = source.fleet
        if source.captured_monotonic_ns <= self.captured_ns or (
            previous is not None and previous.source_session_id == fleet.source_session_id
            and previous.sequence >= fleet.sequence
        ):
            return
        self.snapshot = WireSnapshot(**fleet.model_dump(), backend_session_id=self.session)
        self.payload = self.snapshot.model_dump_json()
        self.captured_ns = source.captured_monotonic_ns

    def current(self):
        if self.snapshot is not None and 0 <= self.clock() - self.captured_ns <= SOURCE_TTL_NS:
            return self.snapshot
        return None

    async def run(self):
        while True:
            self.update(await asyncio.to_thread(read_source, self.path))
            await asyncio.sleep(POLL_SEC)


async def send_latest(socket, feed, *, poll_sec=POLL_SEC):
    receiver = asyncio.create_task(socket.receive())
    last = None
    close_code = None
    try:
        while True:
            current = feed.current()
            if current is None or (last and current.source_session_id != last.source_session_id):
                close_code = 1013
                break
            if current is not last:
                await asyncio.wait_for(socket.send_text(feed.payload), SEND_TIMEOUT_SEC)
                last = current
            done, _ = await asyncio.wait((receiver,), timeout=poll_sec)
            if done:
                if receiver.result()["type"] != "websocket.disconnect":
                    close_code = 1008
                break
    except asyncio.TimeoutError:
        close_code = 1013
    except (WebSocketDisconnect, OSError):
        return
    finally:
        receiver.cancel()
        with suppress(asyncio.CancelledError, WebSocketDisconnect, OSError):
            await receiver
    if close_code is not None:
        with suppress(asyncio.TimeoutError, WebSocketDisconnect, OSError):
            await asyncio.wait_for(socket.close(close_code), SEND_TIMEOUT_SEC)


ECHO_CLIENTS = 2
ECHO_IDLE_SEC = 120.0


async def relay_echo(socket, path, topic, *, limit, idle_sec=None):
    """Forward the runtime's echo lines; the browser may only send keepalives, and silence ends the view."""
    idle_sec = ECHO_IDLE_SEC if idle_sec is None else idle_sec
    close_code = 1000
    try:
        reader, writer = await asyncio.wait_for(asyncio.open_unix_connection(str(path), limit=limit), timeout=2)
    except (OSError, asyncio.TimeoutError):
        with suppress(WebSocketDisconnect, OSError, RuntimeError):
            await socket.close(1013)
        return
    receiver = asyncio.create_task(socket.receive())
    line = None
    touched = time.monotonic()
    try:
        writer.write(json.dumps({"action": "echo", "topic": topic}).encode() + b"\n")
        await writer.drain()
        line = asyncio.create_task(reader.readline())
        while True:
            remaining = idle_sec - (time.monotonic() - touched)
            if remaining <= 0:
                close_code = 4000  # released after two minutes without interaction
                break
            done, _ = await asyncio.wait((receiver, line), timeout=remaining, return_when=asyncio.FIRST_COMPLETED)
            if receiver in done:
                message = receiver.result()
                if message["type"] == "websocket.disconnect":
                    return
                if message.get("text") != '{"type":"keepalive"}':
                    close_code = 1008
                    break
                touched = time.monotonic()
                receiver = asyncio.create_task(socket.receive())
            if line in done:
                raw = line.result()
                if not raw:
                    close_code = 1013
                    break
                await asyncio.wait_for(socket.send_text(raw.decode().rstrip("\n")), SEND_TIMEOUT_SEC)
                if json.loads(raw).get("type") == "error":
                    close_code = 1008
                    break
                line = asyncio.create_task(reader.readline())
    except (asyncio.TimeoutError, ValueError, asyncio.LimitOverrunError, OSError):
        close_code = 1013
    except WebSocketDisconnect:
        return
    finally:
        for task in (receiver, line):
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError, WebSocketDisconnect, OSError, ValueError):
                    await task
        writer.close()
        with suppress(OSError):
            await writer.wait_closed()
    with suppress(asyncio.TimeoutError, WebSocketDisconnect, OSError, RuntimeError):
        await asyncio.wait_for(socket.close(close_code), SEND_TIMEOUT_SEC)


def create_app(path, *, origins, max_clients=MAX_CLIENTS, bridge_url=None, scene_topics=None, fleet_config=None,
               task_socket=None, costmap_path=None, battery_gateway=None, battery_token=None, ros_socket=None,
               demo_battery_soc=False):
    origins = frozenset(origins)
    for origin in origins:
        url = urlsplit(origin)
        if (url.scheme not in ("http", "https") or url.hostname not in ("127.0.0.1", "localhost")
                or url.username is not None or url.path or url.query or url.fragment
                or origin != f"{url.scheme}://{url.netloc}"):
            raise ValueError("C5 requires an exact loopback browser origin")
    if not origins:
        raise ValueError("C5 requires at least one browser origin")
    feed = Feed(path)
    clients = 0
    battery_controls = None
    if battery_gateway is not None:
        from .battery_control import BatteryControls
        if fleet_config is None or not battery_token:
            raise ValueError("Battery controls require authoritative fleet config and authentication")
        battery_controls = BatteryControls(fleet_config, battery_gateway)
    if demo_battery_soc and (battery_controls is None or fleet_config.warehouse is None):
        raise ValueError("Demo SoC control requires a warehouse profile and Battery Simulator gateway")

    @asynccontextmanager
    async def lifespan(_app):
        worker = asyncio.create_task(feed.run())
        try:
            yield
        finally:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    app.add_middleware(CORSMiddleware, allow_origins=list(origins), allow_methods=["GET", "POST"] if task_socket or battery_controls else ["GET"],
                       allow_headers=["Content-Type", "Authorization"])

    if battery_controls:
        from .battery_control import install_routes
        install_routes(app, battery_controls, battery_token, origins)

    @app.middleware("http")
    async def prevent_cache(request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    def current():
        snapshot = feed.current()
        if snapshot is None:
            raise HTTPException(503, "Fleet data unavailable")
        return snapshot

    if demo_battery_soc:
        from .battery_control import install_demo_soc_routes
        install_demo_soc_routes(app, battery_controls, current, origins)

    def envelope(snapshot, key, data):
        return {**snapshot.model_dump(include={"schema_version", "source_session_id",
                                               "backend_session_id", "sequence", "generated_at_utc"}),
                key: data}

    @app.get("/api/health")
    async def health():
        return {"schema_version": 1, "backend_session_id": feed.session,
                "source": "LIVE" if feed.current() else "UNAVAILABLE"}

    @app.get("/api/fleet", response_model=WireSnapshot)
    async def fleet():
        return current()

    @app.get("/api/robots")
    async def robots():
        snapshot = current()
        return envelope(snapshot, "robots", snapshot.robots)

    @app.get("/api/robots/{robot_id}")
    async def robot(robot_id: str):
        snapshot = current()
        for record in snapshot.robots:
            if record.robot_id == robot_id:
                return envelope(snapshot, "robot", record)
        raise HTTPException(404, "Robot unavailable")

    @app.get("/api/tasks")
    async def tasks():
        snapshot = current()
        return {**envelope(snapshot, "tasks", snapshot.tasks), "task_counts": snapshot.task_counts}

    @app.get("/api/stations")
    async def stations():
        snapshot = current()
        return envelope(snapshot, "stations", snapshot.stations)

    def warehouse_payload():
        from fleet_config.occupancy import profile_digest

        if fleet_config is None or fleet_config.warehouse is None:
            return {"layout": None}
        snapshot = current()
        groups = (
            ("CHARGING", fleet_config.stations.charging_stations),
            ("PARKING", fleet_config.stations.parking_stations),
            ("SAFE_WAITING", fleet_config.stations.safe_waiting_areas),
        )
        expected = {(item.id, kind, item.pose.x, item.pose.y, item.pose.yaw)
                    for kind, stations in groups for item in stations}
        actual = {(item.station_id, item.station_type, item.pose.x, item.pose.y, item.pose.yaw)
                  for item in snapshot.stations if item.pose and item.pose.frame_id == "map"}
        compatible = (snapshot.map_frame == fleet_config.warehouse.frame_id
                      and len(snapshot.stations) == len(expected) and actual == expected
                      and {robot.robot_id for robot in snapshot.robots} == {robot.id for robot in fleet_config.robots})
        return {**envelope(snapshot, "layout", fleet_config.warehouse_scene_payload() if compatible else None),
                "profile_mismatch": not compatible, "profile_digest": profile_digest(fleet_config)}

    @app.get("/api/warehouse-layout")
    async def warehouse_layout():
        return warehouse_payload()

    @app.get("/api/task-catalog")
    async def task_catalog():
        payload = warehouse_payload()
        layout = payload["layout"]
        return {**payload, "enabled": bool(layout and task_socket and Path(task_socket).is_socket()),
                "demo_battery_soc": bool(layout and demo_battery_soc)}

    async def submit_task(request: Request):
        from .task_ingress import MAX_REQUEST_BYTES, TaskRequest, endpoints, send_task

        if request.headers.get("origin") not in origins or request.headers.get("content-type") != "application/json":
            raise HTTPException(403, "Exact browser origin and JSON content type required")
        payload = warehouse_payload()
        if payload["layout"] is None or task_socket is None:
            raise HTTPException(503, "Task ingress unavailable")
        raw = bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw) > MAX_REQUEST_BYTES:
                raise HTTPException(413, "Task request too large")
        try:
            command = TaskRequest.model_validate_json(bytes(raw))
            if (command.source_session_id != payload["source_session_id"] or
                    command.profile_digest != payload["profile_digest"]):
                raise HTTPException(409, "Fleet session changed")
            endpoints(fleet_config, command)
        except (ValueError, ValidationError) as error:
            raise HTTPException(422, "Invalid task endpoints, roles or request") from error
        try:
            response = await asyncio.wait_for(send_task(task_socket, command), timeout=6)
        except (OSError, ValueError, asyncio.TimeoutError) as error:
            raise HTTPException(503, "Task acknowledgement unavailable. Retry with the same request ID") from error
        if "error" in response:
            raise HTTPException(409, response["error"])
        return JSONResponse(response, status_code=200 if response["outcome"] == "DUPLICATE" else 201)

    async def cancel_task(task_id: str, request: Request):
        from .task_ingress import MAX_REQUEST_BYTES, CancelRequest, send_task

        if request.headers.get("origin") not in origins or request.headers.get("content-type") != "application/json":
            raise HTTPException(403, "Exact browser origin and JSON content type required")
        payload = warehouse_payload()
        if task_socket is None or payload.get("source_session_id") is None:
            raise HTTPException(503, "Task ingress unavailable")
        raw = await request.body()
        if len(raw) > MAX_REQUEST_BYTES:
            raise HTTPException(413, "Cancel request too large")
        try:
            body = json.loads(raw)
            command = CancelRequest.model_validate({**body, "action": "cancel", "task_id": task_id})
        except (TypeError, ValueError, ValidationError) as error:
            raise HTTPException(422, "Invalid cancel request") from error
        if command.source_session_id != payload["source_session_id"]:
            raise HTTPException(409, "Fleet session changed")
        try:
            response = await asyncio.wait_for(send_task(task_socket, command), timeout=6)
        except (OSError, ValueError, asyncio.TimeoutError) as error:
            raise HTTPException(503, "Cancel acknowledgement unavailable. Retry with the same request ID") from error
        if "error" in response:
            raise HTTPException(409, response["error"])
        return JSONResponse(response, status_code=200 if response["outcome"] == "DUPLICATE" else 202
                            if response["outcome"] == "CANCEL_REQUESTED" else 200)

    async def task_trace(task_id: str):
        """Read-only route trace of a finished task; served by the FM owner loop over the task socket."""
        from .task_ingress import MAX_TRACE_RESPONSE_BYTES, TraceRequest, send_task

        if not Path(task_socket).is_socket():
            raise HTTPException(503, "Route trace unavailable")
        try:
            request = TraceRequest(action="trace", task_id=task_id)
        except ValidationError as error:
            raise HTTPException(422, "Invalid task id") from error
        try:
            response = await asyncio.wait_for(
                send_task(task_socket, request, limit=MAX_TRACE_RESPONSE_BYTES), timeout=6)
        except (OSError, ValueError, asyncio.TimeoutError) as error:
            raise HTTPException(503, "Route trace unavailable") from error
        if "error" in response:
            raise HTTPException(404, "Finished task not found")
        return response

    if task_socket is not None:
        app.add_api_route("/api/tasks", submit_task, methods=["POST"])
        app.add_api_route("/api/tasks/{task_id}/cancel", cancel_task, methods=["POST"])
        app.add_api_route("/api/tasks/{task_id}/trace", task_trace, methods=["GET"])

    if task_socket is not None and fleet_config is not None and fleet_config.fleet.warehouse_robot is not None:
        from .speed_control import SpeedChange, SpeedRequest
        from .task_ingress import send_task

        async def robot_speed(robot_id, change=None):
            snapshot = current()
            robot = next((record for record in snapshot.robots if record.robot_id == robot_id), None)
            if robot is None:
                raise HTTPException(404, "Unknown robot")
            if change is not None and (change.source_session_id != snapshot.source_session_id
                                       or robot.telemetry != "LIVE"):
                raise HTTPException(409, "Robot or fleet session unavailable")
            command = SpeedRequest(action="speed", robot_id=robot_id, source_session_id=snapshot.source_session_id,
                                   speed_m_s=change.speed_m_s if change else None)
            try:
                answer = await asyncio.wait_for(send_task(task_socket, command), timeout=5.5)
            except (OSError, ValueError, asyncio.TimeoutError) as error:
                raise HTTPException(503, "Nav2 speed limit unavailable") from error
            if "error" in answer:
                status = {"UNKNOWN_ROBOT": 404, "OUT_OF_RANGE": 422, "SESSION_CHANGED": 409,
                          "BUSY": 409, "REJECTED": 409}.get(answer["error"], 503)
                raise HTTPException(status, answer["error"])
            if (answer.get("source_session_id") != current().source_session_id
                    or answer.get("robot_id") != robot_id):
                raise HTTPException(409, "Fleet session changed")
            return answer

        @app.get("/api/robots/{robot_id}/speed")
        async def get_robot_speed(robot_id: str):
            return await robot_speed(robot_id)

        @app.post("/api/robots/{robot_id}/speed")
        async def set_robot_speed(robot_id: str, request: Request):
            if request.headers.get("origin") not in origins or request.headers.get("content-type") != "application/json":
                raise HTTPException(403, "Exact browser origin and JSON content type required")
            raw = bytearray()
            async for chunk in request.stream():
                raw.extend(chunk)
                if len(raw) > 512:
                    raise HTTPException(413, "Speed request too large")
            try:
                change = SpeedChange.model_validate_json(bytes(raw))
            except ValidationError as error:
                raise HTTPException(422, "Invalid speed request") from error
            return await robot_speed(robot_id, change)

    ros_topics = {}
    echo_clients = 0
    if ros_socket is not None:
        from .ros_monitor import topic_allowlist
        if fleet_config is None:
            raise ValueError("ROS tab requires the authoritative fleet config")
        ros_topics = topic_allowlist(fleet_config)

    async def ros_status():
        """Read-only ROS graph view served by the FM runtime monitor; 503 without it."""
        from .ros_monitor import MAX_STATUS_BYTES

        if not Path(ros_socket).is_socket():
            raise HTTPException(503, "ROS monitor unavailable")
        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_unix_connection(str(ros_socket), limit=MAX_STATUS_BYTES + 1), timeout=2)
            try:
                writer.write(b'{"action":"status"}\n')
                await writer.drain()
                status = json.loads(await asyncio.wait_for(reader.readline(), timeout=3))
            finally:
                writer.close()
                with suppress(OSError):
                    await writer.wait_closed()
        except (OSError, ValueError, asyncio.TimeoutError, asyncio.LimitOverrunError) as error:
            raise HTTPException(503, "ROS monitor unavailable") from error
        if "error" in status:
            raise HTTPException(503, "ROS monitor unavailable")
        return status

    async def ros_echo(socket: WebSocket):
        """One allowlisted topic, at most 2 messages/s, separate from /ws/fleet and its snapshot limits."""
        from .ros_monitor import ECHO_MAX_BYTES

        nonlocal echo_clients
        topic = socket.query_params.get("topic", "")
        if (socket.headers.get("origin") not in origins or topic not in ros_topics or echo_clients >= ECHO_CLIENTS
                or not Path(ros_socket).is_socket()):
            await socket.close(1008)
            return
        echo_clients += 1
        try:
            await socket.accept()
            await relay_echo(socket, ros_socket, topic, limit=ECHO_MAX_BYTES + 1024)
        finally:
            echo_clients -= 1

    if ros_socket is not None:
        app.add_api_route("/api/ros", ros_status, methods=["GET"])
        app.add_api_websocket_route("/ws/ros/echo", ros_echo)

    @app.get("/api/warehouse-costmap")
    async def warehouse_costmap():
        from fleet_config.occupancy import encode_grid, profile_digest, raster

        if warehouse_payload()["layout"] is None:
            raise HTTPException(503, "Warehouse profile unavailable")
        digest = profile_digest(fleet_config)
        if costmap_path is not None:
            try:
                if Path(costmap_path).stat().st_size > 16_000_000:
                    raise ValueError("Costmap capture exceeds size limit")
                recorded = json.loads(Path(costmap_path).read_text())
                if recorded["profile_digest"] != digest or recorded["source"] != "nav2_recorded":
                    raise ValueError("Costmap profile mismatch")
                return recorded
            except (OSError, ValueError, KeyError) as error:
                raise HTTPException(503, "Recorded costmap unavailable or profile mismatch") from error
        metadata, cells = raster(fleet_config.warehouse)
        return {**encode_grid(metadata, cells, "generated_occupancy"), "profile_digest": digest}

    @app.websocket("/ws/fleet")
    async def stream(socket: WebSocket):
        nonlocal clients
        if socket.headers.get("origin") not in origins or clients >= max_clients:
            await socket.close(1008)
            return
        clients += 1
        try:
            if PROTOCOL in socket.scope["subprotocols"]:
                await socket.accept(subprotocol=PROTOCOL)
                await send_operations(socket, feed, bridge_url=bridge_url, topics=scene_topics,
                                      poll_sec=POLL_SEC, send_timeout=SEND_TIMEOUT_SEC)
            else:
                await socket.accept()
                await send_latest(socket, feed)
        finally:
            clients -= 1

    return app


def main():
    import uvicorn

    parser = argparse.ArgumentParser(description="Read-only local fleet dashboard API")
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--origin", action="append", required=True)
    parser.add_argument("--container-bind", action="store_true")
    parser.add_argument("--scene-port", type=int)
    parser.add_argument("--scene-host", default="scene")
    parser.add_argument("--fleet", type=Path)
    parser.add_argument("--schema", type=Path, help="Existing fleet JSON schema path")
    parser.add_argument("--task-socket", type=Path)
    parser.add_argument("--costmap", type=Path)
    parser.add_argument("--ros-socket", type=Path, help="FM runtime ROS monitor socket (read-only ROS tab)")
    parser.add_argument("--demo-battery-soc", action="store_true", help="Enable local demo SoC control per robot")
    args = parser.parse_args()
    bridge_url = None
    topics = None
    config = None
    if args.fleet is not None:
        from fleet_config import load_config

        config = load_config(args.fleet, schema_path=args.schema)
    if args.scene_port is not None:
        if config is None or not 1 <= args.scene_port <= 65535:
            parser.error("--scene-port requires a valid port and --fleet")
        topics = {robot.id: robot.namespace + "/plan" for robot in config.robots}
        bridge_url = f"ws://{args.scene_host}:{args.scene_port}/telemetry/fleet"
    gateway = None
    token = os.environ.get("FLEET_SIM_BATTERY_TOKEN")
    if os.environ.get("FLEET_SIM_BATTERY_CONTROL") == "1":
        if config is None or not token or len(token) < 32:
            parser.error("Simulation battery controls require --fleet and FLEET_SIM_BATTERY_TOKEN (32+ chars)")
        from .battery_ros import BatteryROSGateway
        gateway = BatteryROSGateway(config)
    try:
        uvicorn.run(
            create_app(args.snapshot, origins=frozenset(args.origin), bridge_url=bridge_url, scene_topics=topics,
                       fleet_config=config, task_socket=args.task_socket, costmap_path=args.costmap,
                       battery_gateway=gateway, battery_token=token, ros_socket=args.ros_socket,
                       demo_battery_soc=args.demo_battery_soc),
            host="0.0.0.0" if args.container_bind else "127.0.0.1", port=args.port,
            proxy_headers=False, server_header=False, ws="websockets", ws_max_size=1024, ws_max_queue=1,
            ws_per_message_deflate=False, limit_concurrency=64, timeout_graceful_shutdown=3,
        )
    finally:
        if gateway:
            gateway.close()


if __name__ == "__main__":
    main()
