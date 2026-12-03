"""Domain models for ROS 2 Fleet Manager core.

These models are completely decoupled from ROS 2 middleware and UI dependencies,
allowing pure Python verification, deterministic test execution, and strict
conformance to DOC-ARCH-2026-10-23-FINAL and C3 decisions.
"""

from dataclasses import dataclass, field
import math
from typing import Optional

from .constants import (
    BATTERY_TELEMETRY_TIMEOUT_SEC,
    DEFAULT_DEPARTURE_MARGIN_M,
    DEFAULT_STATION_TOLERANCE_RADIUS_M,
    MAX_PREEMPTIONS,
    ROBOT_STATUS_STALE_TIMEOUT_SEC,
    ReservationState,
    RobotState,
    StationType,
    TaskPhase,
    TaskPriority,
    TaskStatus,
)


@dataclass(frozen=True)
class Pose2D:
    """Planar 2D pose in map coordinate frame."""

    x: float = 0.0
    y: float = 0.0
    yaw: float = 0.0
    frame_id: str = "map"

    def distance_to(self, other: "Pose2D") -> float:
        """Calculate Euclidean straight-line distance (for departure/proximity only)."""
        return math.hypot(self.x - other.x, self.y - other.y)

    def has_finite_coordinates(self) -> bool:
        try:
            return all(type(value) in (float, int) and math.isfinite(value)
                       for value in (self.x, self.y, self.yaw))
        except OverflowError:
            return False


@dataclass
class Task:
    """Fleet transport task representation."""

    task_id: str
    pickup_pose: Pose2D
    dropoff_pose: Pose2D
    priority: int = TaskPriority.PRIORITY_LOW
    created_at: float = 0.0
    status: TaskStatus = TaskStatus.QUEUED
    preemption_count: int = 0
    # Operator cancel in flight (C5 operator cancel decision); its PREEMPTED result ends as CANCELED.
    operator_cancel_requested: bool = False
    assigned_robot_id: Optional[str] = None
    assignment_epoch: Optional[int] = None
    goal_uuid: Optional[str] = None
    # Display-only lifecycle record for the C5 tasks tab, in Gazebo /clock nanoseconds.
    # None when no sim clock is bound or it was reset. Never read by dispatch, preemption or energy rules.
    created_sim_ns: Optional[int] = None
    first_assigned_sim_ns: Optional[int] = None
    assigned_sim_ns: Optional[int] = None
    started_sim_ns: Optional[int] = None
    finished_sim_ns: Optional[int] = None
    # Battery Simulator readings seen by the FM at the latest assignment and at the terminal result.
    start_energy_wh: Optional[float] = None
    start_soc_percent: Optional[float] = None
    end_energy_wh: Optional[float] = None
    end_soc_percent: Optional[float] = None
    # Latest attempt's plan from the assigning scheduler pass: Nav2 d_pickup + d_delivery and k * that distance.
    # Transport only: no escape leg, safety margin or standby (P * t) consumption.
    planned_distance_m: Optional[float] = None
    planned_transport_wh: Optional[float] = None
    # Executor error_reason of a FAILED result, kept for the operator task detail.
    failure_reason: Optional[str] = None

    def can_be_preempted(self) -> bool:
        """Check whether task can be preempted under safe preemption rules.
        
        Rules:
        - Only LOW and MEDIUM tasks can be preempted.
        - HIGH tasks can NEVER be preempted.
        - If preemption_count >= MAX_PREEMPTIONS (N=2), task is protected!
        """
        if self.priority == TaskPriority.PRIORITY_HIGH:
            return False
        if self.preemption_count >= MAX_PREEMPTIONS:
            return False
        return True


@dataclass(frozen=True)
class RobotBatterySpecs:
    """Robot physical battery characteristics from fleet.yaml."""

    usable_capacity_wh: float = 100.0
    consumption_wh_per_meter: float = 0.20
    idle_power_w: float = 2.0
    charge_power_w: float = 20.0


@dataclass
class RobotRecord:
    """Fleet Manager's internal replica of robot state and telemetry.
    
    The physical robot state authority belongs strictly to Robot Executor.
    Fleet Manager stores this record as an updated reflection of RobotStatus messages.
    """

    robot_id: str
    specs: RobotBatterySpecs = field(default_factory=RobotBatterySpecs)
    state: int = RobotState.STATE_IDLE
    current_phase: int = TaskPhase.PHASE_NONE
    is_loaded: bool = False
    pose: Pose2D = field(default_factory=Pose2D)
    battery_soc_percent: float = 100.0
    battery_energy_wh: float = 100.0
    current_epoch: int = 0
    current_task_id: Optional[str] = None
    active_goal_uuid: Optional[str] = None
    last_status_received_at: float = 0.0
    last_pose_sample_ns: int = 0
    station_pose_valid_until: float = 0.0
    route_pose_valid_until: float = 0.0
    idle_start_timestamp: float = 0.0
    session_id: Optional[str] = None
    session_blocked: bool = False
    initial_status_verified: bool = False
    requires_battery_telemetry: bool = False
    battery_sample_ns: int = 0
    battery_control_requests: list = field(default_factory=list)
    battery_control_session_id: str = ""
    battery_valid_until: float = 0.0
    dock_station_id: str = ""
    charging_station_id: str = ""
    charge_request_order: int = 0

    def has_fresh_battery(self, current_time: float, sim_ns: Optional[int] = None) -> bool:
        if not self.requires_battery_telemetry:
            return True
        return (self.battery_sample_ns > 0 and self.battery_valid_until > 0
                and 0.0 <= self.battery_valid_until - current_time <= BATTERY_TELEMETRY_TIMEOUT_SEC
                and (sim_ns is None
                     or 0 <= sim_ns - self.battery_sample_ns <= BATTERY_TELEMETRY_TIMEOUT_SEC * 10**9))

    def is_stale(self, current_time: float, threshold: float = ROBOT_STATUS_STALE_TIMEOUT_SEC) -> bool:
        """Return True if robot status has not been updated within threshold seconds (C3-DEC-01)."""
        if self.last_status_received_at <= 0.0:
            return True
        return (current_time - self.last_status_received_at) > threshold

    def idle_duration(self, current_time: float) -> float:
        """Return elapsed seconds robot has been continuously in STATE_IDLE."""
        if self.state != RobotState.STATE_IDLE or self.idle_start_timestamp <= 0.0:
            return 0.0
        return max(0.0, current_time - self.idle_start_timestamp)

    def is_eligible_for_new_assignment(self, current_time: float) -> bool:
        """Basic operational eligibility check before route and energy evaluations."""
        if self.session_blocked:
            return False
        if not self.initial_status_verified:
            return False
        if self.is_stale(current_time) or not self.has_fresh_battery(current_time):
            return False
        if self.state == RobotState.STATE_ERROR:
            return False
        if self.is_loaded or self.current_task_id:
            return False
        # Can be assigned if IDLE or RETURNING_TO_PARK
        if self.state in (RobotState.STATE_IDLE, RobotState.STATE_RETURNING_TO_PARK):
            return True
        return self.state == RobotState.STATE_CHARGING and bool(self.dock_station_id)


@dataclass
class StationRecord:
    """Charging station or parking slot reservation tracking."""

    station_id: str
    station_type: StationType
    pose: Pose2D
    tolerance_radius: float = DEFAULT_STATION_TOLERANCE_RADIUS_M
    departure_margin: float = DEFAULT_DEPARTURE_MARGIN_M
    state: ReservationState = ReservationState.FREE
    reserved_by_robot_id: Optional[str] = None
    occupied_by_robot_id: Optional[str] = None
    blocked_session_id: Optional[str] = None
    blocked_after_ns: int = 0
    departure_after_ns: int = 0

    def has_owner(self, robot_id: str) -> bool:
        owners = {self.reserved_by_robot_id, self.occupied_by_robot_id} - {None}
        return owners == {robot_id}

    def _distance_to_pose(self, robot_pose: Optional[Pose2D]) -> float:
        if (not isinstance(robot_pose, Pose2D) or not robot_pose.frame_id
                or robot_pose.frame_id != self.pose.frame_id
                or not robot_pose.has_finite_coordinates()):
            return math.nan
        return self.pose.distance_to(robot_pose)

    def is_physically_occupied(self, robot_pose: Pose2D) -> bool:
        """Check whether robot is within tolerance radius plus margin of the station."""
        return self._distance_to_pose(robot_pose) <= self.tolerance_radius + self.departure_margin

    def is_physically_departed(self, robot_pose: Optional[Pose2D]) -> bool:
        distance = self._distance_to_pose(robot_pose)
        return math.isfinite(distance) and distance > self.tolerance_radius + self.departure_margin


@dataclass(frozen=True)
class Assignment:
    """Represents a dispatch assignment contract between FM and Executor."""

    task_id: str
    robot_id: str
    assignment_epoch: int
    goal_uuid: str
    pickup_pose: Pose2D
    dropoff_pose: Pose2D
    priority: int
    assigned_at: float


@dataclass(frozen=True)
class PreemptionDecision:
    """Represents a preemption action decision."""

    high_task: Task
    victim_task: Task
    robot_id: str
    victim_goal_uuid: str
    target_epoch: int
    reason: str
