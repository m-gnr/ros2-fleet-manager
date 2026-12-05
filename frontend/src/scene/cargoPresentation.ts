import type { Fleet, Pose } from '../fleet'
import { byFinishedDesc } from '../presentation'
import { padKey, type CargoShelf } from './cargoShelves'

type StationCarton = { shelf: CargoShelf; mode: 'staged' | 'delivered' }
export type TransferCarton = { key: string; shelf: CargoShelf; robotId: string; mode: 'loading' | 'unloading' }
export type CargoScene = { stationary: StationCarton[]; transferring: TransferCarton[]; hideOnRobot: Set<string> }

export function describeCargo(fleet: Fleet | null, connected: boolean, shelves: ReadonlyMap<string, CargoShelf>): CargoScene {
  if (!fleet || !connected) return { stationary: [], transferring: [], hideOnRobot: new Set() }
  const shelfAt = (point: Pose) => point.frame_id === fleet.map_frame ? shelves.get(padKey(point)) : undefined
  const activeTasks = new Map(fleet.tasks
    .filter(task => task.status === 'ASSIGNED' || task.status === 'EXECUTING')
    .map(task => [task.task_id, task]))
  const stationary = new Map<string, StationCarton>()
  const occupied = new Set<string>()
  const hideOnRobot = new Set<string>()
  const transferring: TransferCarton[] = []
  for (const robot of fleet.robots) {
    if (robot.telemetry !== 'LIVE') continue
    const { cargo_phase: phase, loaded } = robot
    if (phase === 'UNLOADED') hideOnRobot.add(robot.robot_id)
    const task = activeTasks.get(robot.active_task_id ?? '')
    if (!task || task.assigned_robot_id !== robot.robot_id) continue

    const pickup = shelfAt(task.pickup), dropoff = shelfAt(task.dropoff)
    if (pickup) {
      if (phase === 'MOVING_TO_PICKUP' && loaded === false) {
        stationary.set(pickup.key, { shelf: pickup, mode: 'staged' })
      }
      if (loaded === true || phase === 'LOADING') occupied.add(pickup.key)
    }
    if (phase === 'LOADING' && loaded === false && pickup) {
      hideOnRobot.add(robot.robot_id)
      transferring.push({ key: task.task_id, shelf: pickup, robotId: robot.robot_id, mode: 'loading' })
    } else if (phase === 'UNLOADING' && loaded === true && dropoff) {
      hideOnRobot.add(robot.robot_id)
      occupied.add(dropoff.key)
      transferring.push({ key: task.task_id, shelf: dropoff, robotId: robot.robot_id, mode: 'unloading' })
    } else if (phase === 'UNLOADED' && dropoff) {
      stationary.set(dropoff.key, { shelf: dropoff, mode: 'delivered' })
    }
  }

  // Show one representative carton per point. A more recent completed pickup consumes the older display.
  for (const task of fleet.tasks.filter(task => task.status === 'COMPLETED').sort(byFinishedDesc)) {
    const pickup = shelfAt(task.pickup), dropoff = shelfAt(task.dropoff)
    if (dropoff && !occupied.has(dropoff.key) && !stationary.has(dropoff.key)) {
      stationary.set(dropoff.key, { shelf: dropoff, mode: 'delivered' })
    }
    if (pickup) occupied.add(pickup.key)
  }
  const transferringShelves = new Set(transferring.map(crate => crate.shelf.key))
  return { stationary: [...stationary.values()].filter(crate => !transferringShelves.has(crate.shelf.key)),
    transferring, hideOnRobot }
}
