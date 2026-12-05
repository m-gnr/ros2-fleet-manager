"""Demo-only access to the per-robot Nav2 FollowPath speed parameters."""
import asyncio
import math
import time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

SPEED_PARAMETERS = ("FollowPath.max_vel_x", "FollowPath.max_speed_xy", "FollowPath.min_speed_theta")
SERVICE_TIMEOUT_SEC = 1.5


class SpeedChange(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    source_session_id: str = Field(min_length=1, max_length=128)
    speed_m_s: float = Field(gt=0)


class SpeedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    action: Literal["speed"]
    source_session_id: str = Field(min_length=1, max_length=128)
    robot_id: str = Field(min_length=1, max_length=128)
    speed_m_s: float | None = Field(default=None, gt=0)


async def call(client, request):
    if not client.service_is_ready():
        raise RuntimeError("Nav2 parameter service unavailable")
    future = client.call_async(request)
    try:
        deadline = time.monotonic() + SERVICE_TIMEOUT_SEC
        while not future.done():
            if time.monotonic() >= deadline:
                raise TimeoutError("Nav2 parameter response unavailable")
            await asyncio.sleep(0.02)
        return future.result()
    finally:
        if not future.done():
            client.remove_pending_request(future)
            future.cancel()


class Nav2SpeedControl:
    def __init__(self, node, config):
        from rcl_interfaces.srv import GetParameters, SetParametersAtomically

        self.bounds = config.fleet.warehouse_robot
        self.get, self.set = GetParameters, SetParametersAtomically
        self.clients = {
            robot.id: (
                node.create_client(self.get, robot.namespace + "/controller_server/get_parameters"),
                node.create_client(self.set, robot.namespace + "/controller_server/set_parameters_atomically"),
                asyncio.Lock(),
            )
            for robot in config.robots
        }

    async def _read(self, client):
        from rcl_interfaces.msg import ParameterType

        response = await call(client, self.get.Request(names=list(SPEED_PARAMETERS)))
        if len(response.values) != len(SPEED_PARAMETERS) or any(
            item.type != ParameterType.PARAMETER_DOUBLE or not math.isfinite(item.double_value)
            for item in response.values
        ):
            raise RuntimeError("Nav2 FollowPath parameters unavailable")
        return tuple(item.double_value for item in response.values)

    async def handle(self, command, session):
        from rclpy.parameter import Parameter

        if command.source_session_id != session:
            return {"error": "SESSION_CHANGED"}
        if command.robot_id not in self.clients:
            return {"error": "UNKNOWN_ROBOT"}
        speed = command.speed_m_s
        bounds = self.bounds
        if speed is not None and not bounds.min_speed_m_s <= speed <= bounds.max_speed_m_s:
            return {"error": "OUT_OF_RANGE"}

        reader, writer, lock = self.clients[command.robot_id]
        if lock.locked():
            return {"error": "BUSY"}
        try:
            async with lock:
                max_x, max_xy, min_theta = await self._read(reader)
                if speed is not None and (max_x != speed or max_xy != speed):
                    # Humble DWB refreshes its squared speed bound when processing min_speed_theta.
                    values = (speed, speed, min_theta)
                    parameters = [Parameter(name, value=value).to_parameter_msg()
                                  for name, value in zip(SPEED_PARAMETERS, values, strict=True)]
                    response = await call(writer, self.set.Request(parameters=parameters))
                    if not response.result.successful:
                        return {"error": "REJECTED"}
                    max_x, max_xy, _ = await self._read(reader)
                    if max_x != speed or max_xy != speed:
                        return {"error": "UNVERIFIED"}
                if max_x != max_xy or not bounds.min_speed_m_s <= max_x <= bounds.max_speed_m_s:
                    return {"error": "UNVERIFIED"}
        except (RuntimeError, TimeoutError):
            return {"error": "UNVERIFIED"}
        return {"robot_id": command.robot_id, "source_session_id": session, "speed_m_s": max_x,
                "min_speed_m_s": bounds.min_speed_m_s, "max_speed_m_s": bounds.max_speed_m_s}
