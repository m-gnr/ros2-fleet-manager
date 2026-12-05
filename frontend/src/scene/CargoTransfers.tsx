import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import { MathUtils, Vector3, type Group } from 'three'
import type { CargoScene, TransferCarton } from './cargoPresentation'
import type { CargoShelf } from './cargoShelves'
import { carrierSurfaceY, cartonHeight, Carton } from './Burger'

function cartonPosition({ position: [x, surfaceY, z] }: CargoShelf, scale: number): [number, number, number] {
  return [x, surfaceY + cartonHeight * scale / 2, z]
}

function MovingCarton({ crate, robots, scale }: {
  crate: TransferCarton; robots: ReadonlyMap<string, Group>; scale: number
}) {
  const root = useRef<Group>(null)
  const progress = useRef(0)
  const board = useRef(new Vector3()).current
  const { shelf } = crate
  const [x, y, z] = cartonPosition(shelf, scale)
  const loading = crate.mode === 'loading'
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useFrame(({ invalidate }, delta) => {
    const group = root.current
    if (!group) return
    const robot = robots.get(crate.robotId)
    const carrier = robot?.getObjectByName('robot-carrier')
    if (!robot?.visible || !carrier) {
      group.visible = loading
      group.position.set(x, y, z)
      group.rotation.y = shelf.yaw
      return
    }
    progress.current = reduceMotion ? 1 : Math.min(1, progress.current + Math.min(delta, 0.05) / 0.85)
    const fraction = loading ? progress.current : 1 - progress.current
    const slide = MathUtils.smoothstep(fraction, 0, 1)
    // Clear the shelf edge before lowering and reach shelf height before sliding back in.
    const lift = MathUtils.smoothstep(fraction, 0.34, 0.88)
    carrier.localToWorld(board.set(0, carrierSurfaceY + cartonHeight / 2, 0))
    group.position.set(MathUtils.lerp(x, board.x, slide),
      MathUtils.lerp(y, board.y, lift), MathUtils.lerp(z, board.z, slide))
    const yawDelta = robot.rotation.y - shelf.yaw
    group.rotation.y = shelf.yaw + Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta)) * slide
    group.visible = true
    group.userData.progress = progress.current
    if (progress.current < 1) invalidate()
  })
  return <group ref={root} name="station-carton" userData={{ mode: crate.mode, key: crate.key, shelf: shelf.key }}
    scale={scale} visible={false}>
    <Carton />
  </group>
}

export function CargoTransfers({ cargo, robots, scale }: {
  cargo: CargoScene; robots: ReadonlyMap<string, Group>; scale: number
}) {
  return <group name="station-cargo">
    {cargo.stationary.map(({ shelf, mode }) => <group key={shelf.key} name="station-carton"
      position={cartonPosition(shelf, scale)} rotation-y={shelf.yaw} scale={scale}
      userData={{ mode, shelf: shelf.key, rackId: shelf.rack?.id }}>
      <Carton />
    </group>)}
    {cargo.transferring.map(crate => <MovingCarton key={`${crate.key}/${crate.mode}/${crate.robotId}`}
      crate={crate} robots={robots} scale={scale} />)}
  </group>
}
