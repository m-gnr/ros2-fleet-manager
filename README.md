# ROS 2 Fleet Manager

**English** · [Türkçe](README.tr.md)

A fleet management system for multiple autonomous mobile robots in a headless ROS 2 simulation. It accepts pickup → dropoff transport tasks and assigns them by priority, route length and battery energy. It sends robots to charging or parking on their own, and shows the whole fleet live in a 3D web panel.

![Three robots carrying out transport tasks in the 30 × 18 m warehouse. Observed Nav2 routes are drawn in each robot's colour.](assets/screenshots/tasks-routes-en.png)

> Screenshots in this README come from a live run of `./scripts/start_demo.sh` on 4 December 2026: three TurtleBot3 robots, Gazebo Fortress, Nav2/AMCL, and eight tasks submitted through the task API. The record is in [README screenshot run](docs/validation/c5/readme-screenshots-2026-12-04.md).

## Contents

- [Highlights](#highlights)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [How the layers communicate](#how-the-layers-communicate)
- [Algorithms](#algorithms)
- [Technology stack](#technology-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Project status](#project-status)
- [Tests and validation](#tests-and-validation)
- [Scope and limitations](#scope-and-limitations)
- [Roadmap](#roadmap)
- [Documentation](#documentation)

## Highlights

**Implemented and tested in live simulation**

- **Config-driven fleet:** one file ([`config/fleet.yaml`](config/fleet.yaml) or a profile next to it) defines robots, namespaces, poses, map, Nav2 parameters, battery models and stations. JSON Schema and Pydantic check it, and robot nodes are generated from it. Adding a robot is only a config change.
- **Task queue:** HIGH → MEDIUM → LOW priority. Within a class, tasks that can be assigned run in first-in, first-out order. A task with no suitable robot is skipped for that round and does not block the queue.
- **Robot selection:** the robot with the shortest real Nav2 path to the pickup wins. Ties go to the robot that has been idle longest, then to robot ID. A robot is only chosen when its battery energy (Wh) covers the whole trip plus the way to a charger.
- **Safe preemption:** a new HIGH task can interrupt a LOW/MEDIUM task only before pickup, while the robot is empty, and at most twice per task. The interruption counts only when Nav2 confirms the cancel, the odometry is fresh and the robot has stopped.
- **Robot Executor per robot:** carries out pickup → loading → dropoff → unloading through `NavigateToPose`. Its `RobotStatus` is the only authority on the robot's physical state.
- **Battery Simulator per robot:** uses simulation time. Driving costs energy per metre, and waiting and loading cost energy per second. Charging needs the robot to be docked, stopped and in contact with the dock.
- **Charging and parking:** robots with low energy go to a charger, and the charging queue serves the lowest battery first. Other robots return to the nearest free reserved parking spot. Each station has one owner, and it is released only after the robot has physically left.
- **Transactional SQLite Outbox:** a single consumer applies state changes, reservations, processed events and outgoing commands in one transaction. Network sends happen after the commit.
- **Navigation recovery:** after a temporary `FollowPath` abort, the robot waits and replans, then makes at most one short, checked escape move. Other robots appear as obstacles in each robot's costmaps through `PeerRobotLayer`.
- **3D operations panel:** React + Three.js. It shows a live warehouse scene with ROS TF poses, observed Nav2 routes, an optional costmap layer, and tabs for tasks, robots, stations, system health, ROS, setup and settings. The panel is available in English and Turkish.

**Partial or planned:** the final three-service deployment (`simulation` / `backend` / `frontend`) through one root Compose file, a config Apply API, hot-adding a third robot live, and robot-to-robot swaps. See [Project status](#project-status).

## Screenshots

| Fleet overview during tasks | Costmap layer (top view) |
|---|---|
| ![Overview tab with robot cards, station slots, active tasks and recent results](assets/screenshots/overview-en.png) | ![Top view with the generated static map and inflation layer](assets/screenshots/costmap-en.png) |
| **System health** | **Startup: three robots idle in parking** |
| ![System tab with WebSocket link, latency, snapshot size, real-time factor and per-robot link state](assets/screenshots/system-en.png) | ![Initial state with three robots parked and the task composer](assets/screenshots/idle-start-en.png) |

Side panels (from the same run):

| Task detail | Robots | Stations | ROS | System | Setup | Settings |
|---|---|---|---|---|---|---|
| ![Completed task: 3 min 19 s, 9.3 Wh, route followed](assets/screenshots/panel-task-detail-en.png) | ![Robot list with battery and state](assets/screenshots/panel-robots-en.png) | ![Charging docks and parking reservations](assets/screenshots/panel-stations-en.png) | ![ROS nodes, action servers and topics](assets/screenshots/panel-ros-en.png) | ![Link health and latency](assets/screenshots/panel-system-en.png) | ![Browser-only robot draft form](assets/screenshots/panel-setup-en.png) | ![Language, theme, scene and about](assets/screenshots/panel-settings-en.png) |

- **Task detail** shows the actual duration, the energy used (Wh and SoC), the uncalibrated transport estimate, and the route the robot took next to the planned length.
- **Setup** is a browser-only preview. It never writes to `fleet.yaml` or sends anything to the Fleet Manager.
- A Turkish UI screenshot is in [README.tr.md](README.tr.md).

## Architecture

The approved target is **three services**. Robot nodes are generated per robot from config. There is no Compose service per robot.

```mermaid
flowchart LR
  subgraph FE["frontend"]
    UI["React + Three.js<br/>3D operations panel"]
  end
  subgraph BE["backend"]
    API["FastAPI<br/>REST + WebSocket"]
    FM["Fleet Manager<br/>single consumer"]
    DB[("SQLite<br/>state + Outbox")]
    BR["Read-only TF / Path bridge"]
  end
  subgraph SIM["simulation (per robot, generated from config)"]
    EX["Robot Executor"]
    NAV["Nav2 + AMCL"]
    BAT["Battery Simulator"]
    GZ["Gazebo Fortress (headless)<br/>bridge + Map Server"]
  end
  UI <-->|"HTTP / WebSocket"| API
  API -->|"task submit / cancel<br/>(local socket)"| FM
  FM -->|"snapshot after commit"| API
  FM <--> DB
  FM <-->|"ROS 2 / DDS<br/>actions, topics, services"| EX
  FM -->|"ComputePathToPose"| NAV
  EX -->|"NavigateToPose"| NAV
  NAV <--> GZ
  GZ -->|"/clock, odometry, dock contact"| BAT
  BAT -->|"BatteryState"| EX
  NAV -->|"TF, plan"| BR
  BR --> API
```

| Layer | Owns | Does not own |
|---|---|---|
| **Fleet Manager** ([`backend/fleet_manager`](backend/fleet_manager)) | Task queue, robot selection, ownership, station reservations, preemption, SQLite + Outbox | Driving the robot; a second physical robot state machine |
| **Robot Executor** ([`ros2_ws/src/fleet_robot_executor`](ros2_ws/src/fleet_robot_executor)) | Pickup/loading/dropoff/unloading through Nav2, physical `RobotStatus`, cancel confirmation | Task choice or resource ownership |
| **Battery Simulator** ([`ros2_ws/src/fleet_battery_simulator`](ros2_ws/src/fleet_battery_simulator)) | Energy use and charging, the only battery authority | Charging without physical dock contact |
| **Nav2 extensions** ([`fleet_perception`](ros2_ws/src/fleet_perception), [`fleet_nav2_escape`](ros2_ws/src/fleet_nav2_escape)) | `PeerRobotLayer` costmap plugin, wait/replan/escape behaviour tree nodes | Fleet-wide traffic control |
| **Dashboard backend** ([`backend/dashboard`](backend/dashboard)) | Read-only snapshot, WebSocket stream, validated task ingress, ROS monitor | Domain decisions or SQLite writes |
| **Panel** ([`frontend`](frontend)) | 3D scene, operator views, task composer | DDS access: it talks only HTTP/WS |
| **Config** ([`fleet_config`](fleet_config), [`config`](config)) | Schema, Pydantic models, file and semantic checks | Runtime state |

## How the layers communicate

### End-to-end task flow

```mermaid
sequenceDiagram
  autonumber
  participant UI as Panel
  participant API as FastAPI
  participant FM as Fleet Manager
  participant DB as SQLite / Outbox
  participant EX as Robot Executor
  participant NAV as Nav2
  participant BAT as Battery Simulator
  UI->>API: POST /api/tasks (pickup, dropoff, priority)
  API->>FM: SUBMIT_TASK over local socket
  FM->>DB: queue task (one transaction)
  FM->>NAV: ComputePathToPose (route length, cached)
  FM->>DB: assignment + epoch + Outbox command (same transaction)
  FM->>EX: ExecuteTask goal (task_id, epoch, UUID)
  EX->>NAV: NavigateToPose → pickup, then dropoff
  BAT-->>EX: BatteryState (Wh, SoC, stamp)
  EX-->>FM: RobotStatus (state, phase, seq, session) + feedback
  EX-->>FM: result (SUCCEEDED, completed_epoch)
  FM->>DB: COMPLETED + park or charge reservation + NavigateToStation
  FM-->>API: snapshot after commit
  API-->>UI: WebSocket update
```

### Interfaces

The ROS interfaces live in [`interfaces/fleet_interfaces`](interfaces/fleet_interfaces):

| Interface | Kind | Direction | Purpose |
|---|---|---|---|
| `ExecuteTask` | action | FM → Executor | Run one transport: `task_id`, `assignment_epoch`, pickup/dropoff poses, priority. The result carries the real `completed_epoch`. |
| `NavigateToStation` | action | FM → Executor | Drive to a reserved charger or parking spot. |
| `RobotStatus` | topic | Executor → FM | Physical state, phase, load, pose, battery Wh/SoC, `status_seq`, `publisher_session_id`. |
| `BatteryState` | topic | Battery Sim → Executor | Measured energy and its stamp. |
| `DockLease` | topic | FM → Battery Sim | Which robot owns which dock. Charging needs this lease. |
| `ClearRobotError` | service | FM → Executor | Explicit operator recovery with the expected epoch. |
| `ControlBattery` | service | panel test tool → Battery Sim | Optional, off by default ([design](docs/design/c5-battery-simulation-control.md)). |
| `NavigateToPose`, `ComputePathToPose` | Nav2 actions | Executor / FM → Nav2 | Driving and route-length queries. |

Web endpoints ([`backend/dashboard/api.py`](backend/dashboard/api.py)): `GET /api/fleet`, `/api/robots`, `/api/tasks`, `/api/stations`, `/api/task-catalog`, `/api/warehouse-layout`, `/api/warehouse-costmap`, `/api/ros`; `POST /api/tasks`, `POST /api/tasks/{id}/cancel`, `GET /api/tasks/{id}/trace`; WebSocket `/ws/fleet` and `/ws/ros/echo`. A write request must come from the panel's own origin as JSON and match the current fleet session.

### Safety rules between layers

- **Identity check:** a result counts only when `task_id`, `assignment_epoch`, goal UUID and the real `completed_epoch` all match. An old result cannot close a newer assignment.
- **Ordered status:** the publisher numbers `status_seq` from 1 in each session, and old or duplicate numbers are rejected. If `publisher_session_id` changes, new assignments and resource release are locked. A clean database is not proof of a physical reset.
- **Timeouts:** a `RobotStatus` older than 2 s is **stale**, and a warning is raised at 5 s. A communication timeout never marks a task FAILED by itself. Network timeouts use a monotonic clock, and physical durations use Gazebo `/clock`.

## Algorithms

The full catalogue has 18 core flows plus the experimental traffic flows, each with an editable Mermaid source, an SVG and an implementation status: [docs/diagrams](docs/diagrams/README.md).

### Task admission and robot selection

```mermaid
flowchart TD
  T["Tick or new task"] --> Q["Sort queue: HIGH → MEDIUM → LOW,<br/>then original created_at"]
  Q --> N{"Next task"}
  N --> I{"Idle robots with fresh<br/>telemetry?"}
  I -- yes --> R["Nav2 path length to pickup<br/>(async, cached)"]
  R --> E{"Usable Wh ≥ E_required?"}
  E -- yes --> P["Shortest path wins;<br/>tie → longest idle → robot ID"]
  P --> A["Assign + Outbox ExecuteTask<br/>in one transaction"]
  E -- "no / planner failed" --> S["Skip this round;<br/>task stays queued"]
  I -- no --> H{"Task is HIGH?"}
  H -- yes --> V["Look for a preemption victim"]
  H -- no --> S
  S --> N
```

- No aging and no weighted cost function. A planner failure has **no straight-line fallback**: the task stays in the queue.

### Energy model

All energy is in Wh, distance in m, consumption in Wh/m, power in W.

```text
E_required = k · (L(current → pickup) + L(pickup → dropoff))
           + k · L(dropoff → nearest safe charger)
           + E_margin

usable energy = remaining Wh − emergency reserve
```

- `k` is the robot model's consumption in Wh/m, and `L` is a real Nav2 path length.
- While driving, the Battery Simulator removes `k · Δs`. While waiting or loading, it removes `P · Δt / 3600`, timed by `/clock`.
- The sample battery values are **uncalibrated** ([C1 config doc](docs/configuration-c1.md)). In the screenshot run, one task used 9.3 Wh against a 9.4 Wh estimate. That is one observation, not a calibration.

### Safe preemption

```mermaid
flowchart LR
  H["New HIGH task,<br/>no idle robot"] --> C{"Victim LOW/MEDIUM,<br/>before pickup, empty,<br/>preempted < 2 times?"}
  C -- no --> W["HIGH waits in queue"]
  C -- yes --> X["Outbox CANCEL_TASK"]
  X --> K{"Nav2 STATUS_CANCELED<br/>+ fresh odometry<br/>+ zero velocity?"}
  K -- yes --> P["Result PREEMPTED →<br/>victim requeued (count +1),<br/>HIGH assigned"]
  K -- "natural success / abort" --> R["Keep the real result"]
  K -- unclear --> B["Blocked: no new assignment"]
```

- A running HIGH task is never interrupted, and neither are the loading or loaded phases.
- An operator can cancel a non-HIGH task before pickup through the same confirmed path. This does not increase the preemption count ([decision](docs/decisions/c5-operator-task-cancel-2026-12-03.md)).

### Robot states

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> EXECUTING_TASK: ExecuteTask
  state EXECUTING_TASK {
    [*] --> MOVING_TO_PICKUP
    MOVING_TO_PICKUP --> LOADING
    LOADING --> MOVING_TO_DROPOFF
    MOVING_TO_DROPOFF --> UNLOADING
  }
  EXECUTING_TASK --> RETURNING_TO_PARK: done, enough energy
  EXECUTING_TASK --> RETURNING_TO_CHARGE: done, low energy
  EXECUTING_TASK --> IDLE: preempted / canceled
  RETURNING_TO_PARK --> IDLE
  RETURNING_TO_CHARGE --> CHARGING: docked + stopped + contact
  CHARGING --> IDLE: 80% (or leaves early for a task it can afford)
  EXECUTING_TASK --> ERROR: terminal Nav2 failure
  ERROR --> IDLE: ClearRobotError (empty, stopped, right epoch)
```

### Charging, parking and failures

- **Charging queue:** the lowest battery goes first, then first come, first served. The normal target is 80 %. A robot is never pushed off a charger early to free it. A robot may leave early if its energy covers a waiting task, and with nobody waiting it may stay until 100 %.
- **After a task:** low energy sends the robot to a charger. Otherwise it goes to the nearest free reserved parking spot, then to a safe waiting area, and as a last resort it stops safely and raises an operator alarm. A park return can be interrupted by any task.
- **Failure:** a terminal Nav2 failure during transport makes the task FAILED and the robot ERROR. There is no automatic retry or reassignment. The occupied resource stays BLOCKED until an operator runs `ClearRobotError`.

### Navigation recovery and robot awareness

- **Wait and replan:** after an active `FollowPath` abort, the warehouse behaviour tree waits 3–5 s of simulation time, staggered by robot, then replans to the same goal, at most twice.
- **Escape:** if the robot is still stuck, it may make one short escape move. The move is checked against both costmaps, the robot's SDF footprint, other robots' Gazebo poses and stop confirmation. Then it replans to the original goal. ([Validation](docs/validation/c5/traffic-recovery-2026-11-26.md))
- **PeerRobotLayer:** a Nav2 costmap plugin that marks other robots' footprints in each robot's local and global costmaps. It is on in the demo launcher. This is awareness, not fleet-wide collision-free traffic control.

### SQLite Outbox and the single consumer

```mermaid
flowchart LR
  CB["ROS callbacks<br/>API ingress<br/>timers"] -->|"events"| Q["Event queue"]
  Q --> C["Single consumer"]
  C -->|"one transaction:<br/>state + reservation +<br/>processed event + Outbox"| DB[("SQLite WAL")]
  DB --> S["Outbox sender<br/>(after commit)"]
  S -->|"retry: same command, task,<br/>epoch, UUID and payload"| ROS["ROS 2 actions / services"]
```

- Delivery is at least once, with no exactly-once network guarantee. The Executor keeps duplicate records in memory for the scenario. A restart does not replay commands by itself. ([Outbox contract](docs/design/c3-2-sqlite-outbox.md))

## Technology stack

| Area | Technologies |
|---|---|
| Robotics | ROS 2 Humble (rclpy, C++ plugins), Nav2 + AMCL, Gazebo Fortress (headless, OGRE2/EGL software rendering), Cyclone DDS, TurtleBot3 model |
| Backend | Python 3, Pydantic, FastAPI, Uvicorn, WebSockets, SQLite (WAL) |
| Frontend | TypeScript 5.9, React 19, Three.js + React Three Fiber, Zod, Vite 7, Playwright |
| Config | YAML, JSON Schema, Pydantic validator and CLI |
| Runtime | Docker / Docker Compose (validation layers), Apple Silicon linux-arm64 containers for the recorded live runs |

## Repository layout

```text
backend/fleet_manager/   Domain core, single consumer, SQLite/Outbox, ROS 2 adapters
backend/dashboard/       Snapshot, REST/WebSocket, task ingress, ROS monitor
frontend/                React + Three.js operations panel (English and Turkish)
fleet-visualizer/bridge  Read-only ROS TF / Path bridge
fleet_config/            Shared fleet validator and CLI
ros2_ws/src/             Executor, Battery Simulator, Nav2 escape, perception, observer
interfaces/              Product IDL (fleet_interfaces) and a separate DDS probe package
config/                  fleet.yaml, warehouse profiles, schema, maps, BT XML
scripts/                 Demo launcher and live test runners
docker/                  Dockerfiles and validation Compose layers
tests/                   Host and ROS automated tests
docs/                    Decisions, designs, diagrams and dated validation reports
assets/                  README screenshots
```

## Getting started

### Prerequisites

- Docker Desktop with the project's ROS 2 Humble / Fortress validation image built (see the [Compose guide](docker/compose/README.md)).
- Python 3 with [`requirements-c1.txt`](requirements-c1.txt), ideally in `.venv` at the repo root.
- Node.js 20.19+ or 22.12+. Run `npm ci` in `frontend/` once.
- Google Chrome. The launcher opens the panel there when it is available.

### Run the three-robot warehouse demo

From the repository root:

```bash
./scripts/start_demo.sh
```

- The launcher picks a free ROS domain ID and free loopback ports, and starts one container with Gazebo, Nav2/AMCL, three Executors, three Battery Simulators, the Fleet Manager, the API and the bridge.
- Once AMCL, Nav2, TF, the API and Vite are ready, it prints `READY` and the panel URL.
- The robots start idle in parking. Submit tasks from the panel's task composer.
- `Ctrl+C` stops Vite and the container cleanly.
- The Python interpreter is chosen in this order: `C5_PYTHON`, then `.venv/bin/python`, then `python3`.
- Details: [launcher record](docs/validation/c5/start-demo-launcher-2026-11-17.md).

### Validate the config and run the host tests

```bash
export PYTHONPATH=.:backend:ros2_ws/src/fleet_robot_executor:ros2_ws/src/fleet_battery_simulator
```

```bash
python3 -m fleet_config config/fleet.warehouse-30x18.yaml
```

```bash
python3 -m pip install pytest -r requirements-c1.txt -r requirements-c5-test.txt
```

```bash
python3 -m pytest -q -rs tests/ ros2_ws/src/fleet_robot_executor/test
```

Tests that need ROS 2, Gazebo or a running panel are skipped on a plain host. A skip is not a pass. Live and ROS test commands are in each [validation report](docs/validation/README.md).

## Configuration

- The single editable fleet source is [`config/fleet.yaml`](config/fleet.yaml), and the demo uses the [`fleet.warehouse-30x18.yaml`](config/fleet.warehouse-30x18.yaml) profile.
- There is no separate `stations.yaml`.
- Fields and units are explained in [docs/configuration-c1.md](docs/configuration-c1.md). The [schema](config/fleet.schema.json), the [validator](fleet_config/) and that document change together.
- Ports and the DDS domain ID come from environment variables, not from the config.
- Validating a 1-, 2- or 3-robot config does not prove live hot-add or three-robot performance.

## Project status

| Stage | Code | Evidence and limits |
|---|---|---|
| C1 Config | Validator, schema, CLI | 1/2/3-robot contract tests; no Apply API yet |
| C2 Executor | Executor + product IDL | Historical single-robot live run, 7/7 scenarios |
| C3 Fleet Manager | Domain, Outbox, ROS adapters, two-robot harness | Historical live report 10/10; static review lists open gaps ([review](docs/validation/organization/organization-validation-2026-10-26.md)) |
| C4 Battery and stations | Consumption, telemetry, charger/park routing, physical charging | Two-robot end-to-end acceptance ([C4 checklist](docs/validation/c4/c4-acceptance-2026-11-06.md)) |
| C5 Panel and demo | FastAPI/WebSocket, 3D panel, task ingress, operator cancel, eight panel tabs, three-robot launcher | Live three-robot runs and fixture browser tests; several tabs are tested with fixtures only ([index](docs/validation/README.md)) |
| Experimental traffic | Permit protocol, native zero-velocity gate, health veto | Off by default; braking under motion not accepted ([T3C-2A](docs/validation/c5/c5-t3c2a-preparation-2026-11-25.md)) |
| Final deployment | Three-service root Compose | **Planned**, not tested |

## Tests and validation

Current and final records, with commands and limits, are in [docs/validation](docs/validation/README.md). Earlier stage reports and raw evidence (C1–C4.4, DDS, simulation stages, intermediate C5 and experimental traffic runs) are kept unchanged in the [archive](docs/archive/validation/README.md). Some highlights:

- **C4.5** combined real Wh-based assignment, a battery telemetry outage, two robots handing over one dock, and real HIGH preemption after charging ([report](docs/validation/c4/c4-5-validation-2026-11-06.md)).
- **FollowPath escape:** in a live Beta–Gamma encounter, Gamma moved 0.271 m away, replanned and finished the same loaded task with zero Gazebo contacts ([report](docs/validation/c5/followpath-clearance-2026-11-26.md)).
- **Wait and replan:** a controlled stall was followed by a wait, a replan and completion of the same task ([report](docs/validation/c5/traffic-recovery-2026-11-26.md)).
- **README screenshot run (4 Dec 2026):** eight tasks (two HIGH, one MEDIUM, five LOW) were submitted in two rounds through the task API. All eight were `COMPLETED` with no preemption or failure, and the robots returned to parking ([record](docs/validation/c5/readme-screenshots-2026-12-04.md)).

These results are historical, and some failed runs are kept on purpose: the AMCL offset test is 1 passed / 1 failed. Two- and three-robot runs do not prove scaling beyond that, deadlock-free narrow corridors or the final three-service deployment.

## Scope and limitations

- **MVP:** at least two robots, independent Nav2/AMCL, an Executor and Battery Simulator per robot, task/charge/park management, the SQLite Outbox, and the web panel. No video is streamed: the panel draws ROS data.
- **Extended scope:** hot-adding a third robot live, starting scenarios from the web, and swaps between two robots.
- **Out of scope:** physical robots, global collision-free traffic or narrow-corridor solving, automatic pallets, electrical charging faults, multiple active Fleet Managers, and automatic continuation after a live manager crash. A scenario reset is the expected recovery.

## Roadmap

1. Live end-to-end acceptance of the catalogue task flow with Executor and Battery together.
2. Final three-service Compose deployment (`simulation`, `backend`, `frontend`).
3. Config lifecycle: `running_revision` / `desired_revision` / `pending_revision` and `POST /api/config/apply`.
4. Extended scope: dynamic third robot and robot swaps.

## Documentation

- [Documentation map](docs/README.md) · [Project context](docs/project-context.md) · [Agent rules](AGENTS.md)
- [Final architecture decisions (PDF)](docs/ROS2_Fleet_Manager_Nihai_Mimari_Kararlar_2026-10-23.pdf) · [Decision records](docs/decisions/README.md) · [Technical designs](docs/design/README.md)
- [Diagram catalogue](docs/diagrams/README.md) · [Validation reports](docs/validation/README.md) · [Archived reports](docs/archive/validation/README.md)

Project documentation is mostly in Turkish. This README and [README.tr.md](README.tr.md) give the same overview in English and Turkish.

## License

[Apache-2.0](LICENSE)
