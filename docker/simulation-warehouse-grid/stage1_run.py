"""Fresh isolated stage-1 world; no task injection, parameter overrides, or policy changes."""
import argparse
import json
import os
from pathlib import Path
import secrets
import signal
import sqlite3
import subprocess
import sys
import time

from fleet_config import load_config
from stage1_preflight import preflight


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--api-port', required=True)
    parser.add_argument('--scene-port', required=True)
    parser.add_argument('--origin', required=True)
    parser.add_argument('--ros-overlay', type=Path,
                        help='Isolated colcon install prefix containing fleet_perception and fleet_interfaces')
    parser.add_argument("--preflight-only", action="store_true")
    parser.add_argument("--peer-awareness-experiment", action="store_true",
                        help="Isolated candidate only; preserve all existing safety gates")
    parser.add_argument("--warehouse-escape", action="store_true")
    parser.add_argument("--demo-battery-soc", action="store_true")
    args = parser.parse_args()
    args.profile = args.profile.resolve()
    args.output = args.output.resolve()
    if args.ros_overlay is not None:
        setup = args.ros_overlay.resolve() / 'local_setup.bash'
        if not setup.is_file():
            raise FileNotFoundError(f'ROS overlay setup unavailable: {setup}')
        # Source the Humble underlay first; all children inherit the plugin index,
        # shared-library paths and generated message bindings from this overlay.
        environment = subprocess.check_output([
            'bash', '-ec',
            'source /opt/ros/humble/setup.bash; source "$1"; env -0',
            'stage1-overlay', str(setup)])
        os.environ.update(os.fsdecode(entry).split('=', 1)
                          for entry in environment.split(b'\0') if entry)
        subprocess.run(['ros2', 'pkg', 'prefix', 'fleet_perception'], check=True)
    cfg = load_config(args.profile)
    args.output.mkdir(parents=True,exist_ok=True)
    database=Path('/var/lib/fleet')/(args.output.name+'.sqlite3')
    database.parent.mkdir(parents=True,exist_ok=True)
    if database.exists():
        raise FileExistsError('A fresh database is required')
    if any((args.output/name).exists() for name in ('reset-verified.json', 'startup-readiness.json')):
        raise FileExistsError('Fresh reset and startup-readiness evidence is required')
    children = []
    stop = False
    def stopping(*_):
        nonlocal stop
        stop = True
    signal.signal(signal.SIGTERM, stopping)
    signal.signal(signal.SIGINT, stopping)
    def launch(name, cmd):
        log = (args.output/(name+'.log')).open('w')
        child_env = demo_battery_env if name == 'api' or name.startswith('battery_') else None
        child = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                                 env=child_env)
        log.close()
        children.append((name,child))
    commands = []
    def plan(name, cmd):
        commands.append((name, cmd))
    plan('simulation',[sys.executable,'docker/simulation-warehouse-grid/serve.py',str(args.profile),
                             str(args.output/'generated'),'routes'] +
                             (['--peer-awareness-experiment'] if args.peer_awareness_experiment else []) +
                             (['--warehouse-escape'] if args.warehouse_escape else []))
    plan('observer',[sys.executable,'docker/simulation-warehouse-grid/stage1_observer.py',str(args.profile),str(args.output),
                           '--database',str(database)])
    settings=json.loads(Path('config/simulation-c3-3-3.json').read_text())
    for robot in cfg.robots:
        plan('battery_'+robot.id,[sys.executable,'-c','from fleet_battery_simulator.node import main; main()',
                   '--fleet-config',str(args.profile),'--robot-id',robot.id])
        plan('executor_'+robot.id,[sys.executable,'docker/simulation-c4-2/executor_test_entry.py',
                   '--ros-args','-r','__node:=executor_'+robot.id,'-r','__ns:='+robot.namespace,
                   '-p','fleet_config_path:='+str(args.profile),'-p','robot_id:='+robot.id,
                   '-p','use_sim_time:=true','-p','duplicate_record_capacity:='+str(settings['executor_duplicate_record_capacity'])])
    plan('scene',[sys.executable,'fleet-visualizer/bridge/run.py','--fleet',str(args.profile),
                        '--schema',str(Path('config/fleet.schema.json').resolve()),
                        '--bind','127.0.0.1','--port',args.scene_port,'--origin','http://scene','--observed-nav2-plans'])
    plan('manager',[sys.executable,'-m','backend.dashboard.runtime','--fleet',str(args.profile),
                          '--database',str(database),'--snapshot','/tmp/stage1/latest.json','--ros-monitor'])
    plan('api',[sys.executable,'-m','backend.dashboard.api','--fleet',str(args.profile),
                      '--schema',str(Path('config/fleet.schema.json').resolve()),
                      '--snapshot','/tmp/stage1/latest.json','--task-socket','/tmp/stage1/latest.tasks.sock',
                      '--ros-socket','/tmp/stage1/latest.ros.sock',
                      '--container-bind','--port',args.api_port,'--origin',args.origin,'--scene-port',args.scene_port]
         + (['--demo-battery-soc'] if args.demo_battery_soc else []))
    preflight(args, commands)
    if args.preflight_only:
        return
    demo_battery_env = None
    if args.demo_battery_soc:
        demo_battery_env = {**os.environ, 'FLEET_SIM_BATTERY_CONTROL': '1',
                            'FLEET_SIM_BATTERY_TOKEN': secrets.token_urlsafe(32)}
    try:
        for name, cmd in commands[:2]:
            launch(name, cmd)
        deadline = time.monotonic()+160
        while not (args.output/'reset-verified.json').exists():
            if stop or time.monotonic()>deadline or any(p.poll() is not None for _,p in children):
                raise RuntimeError('Reset gate unavailable')
            time.sleep(.1)
        # Preserve the physical reset gate before starting robot-facing nodes.
        robot_commands = [(name, cmd) for name, cmd in commands[2:] if name.startswith(('battery_', 'executor_'))]
        for name, cmd in robot_commands:
            launch(name, cmd)
        scene_command = next((cmd for name, cmd in commands if name == 'scene'), None)
        if scene_command is None:
            raise RuntimeError('Scene bridge command missing')
        launch('scene', scene_command)
        readiness_path = args.output/'startup-readiness.json'
        readiness_deadline = time.monotonic()+90
        while True:
            if readiness_path.exists():
                try:
                    readiness = json.loads(readiness_path.read_text())
                except (OSError, json.JSONDecodeError):
                    readiness = {}
                expected = {robot.id for robot in cfg.robots}
                phases = readiness.get('robots', {})
                phase_names = set(readiness.get('required_phases', []))
                phases_ready = (phase_names == {'amcl', 'nav2', 'tf'} and
                                set(phases) == expected and
                                all(phases[robot].get(phase, {}).get('ready') is True
                                    for robot in expected for phase in phase_names))
                if (readiness.get('status') == 'READY' and
                        readiness.get('current_status') == 'READY' and phases_ready):
                    break
            if stop or time.monotonic() >= readiness_deadline:
                raise RuntimeError('Bounded AMCL/Nav2/map-to-odom-to-base_link readiness unavailable')
            failed = [name for name, child in children if child.poll() is not None]
            if failed:
                raise RuntimeError(f'Startup prerequisite exited before TF readiness: {failed}')
            time.sleep(.1)
        for name in ('manager', 'api'):
            command = next((cmd for command_name, cmd in commands if command_name == name), None)
            if command is None:
                raise RuntimeError(f'{name} command missing')
            launch(name, command)
        while not stop:
            for name, child in children:
                if child.poll() is not None:
                    raise RuntimeError(f'{name} exited {child.returncode}')
            if (args.output/'unsafe-contact').exists():
                raise RuntimeError('Contact safety stop')
            time.sleep(.1)
    finally:
        exits={}
        # Finish the manager/API before the robots; the world supervisor owns Nav2 shutdown.
        order=['api','manager','scene']+[n for n,_ in children if n.startswith(('executor_','battery_'))]+['observer','simulation']
        forced = []
        for name in order:
            for current, child in children:
                if name != current:
                    continue
                # The API server and manager both install explicit SIGINT
                # handlers. The simulation wrapper owns SIGTERM for its ordered
                # Nav2/Gazebo shutdown.
                shutdown_signal = signal.SIGTERM if name == 'simulation' else signal.SIGINT
                child.send_signal(shutdown_signal)
                try:
                    timeout = 45 if name == 'simulation' else 20 if name == 'manager' else 10
                    child.wait(timeout=timeout)
                except subprocess.TimeoutExpired:
                    forced.append(name)
                    os.killpg(child.pid,signal.SIGKILL)
                    child.wait()
                exits[name]=child.returncode
        (args.output/'shutdown.json').write_text(json.dumps(exits,indent=2))
        if database.exists():
            with sqlite3.connect(database) as source, sqlite3.connect(args.output/'fleet.sqlite3') as target:
                source.backup(target)
        unclean = {name: code for name, code in exits.items() if code != 0}
        if forced or unclean:
            raise RuntimeError(f'Unclean shutdown; forced={forced}, nonzero_exits={unclean}')


if __name__ == '__main__':
    main()
