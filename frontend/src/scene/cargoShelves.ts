import { toScene } from './coordinates'
import { rectangle, type GridLayout } from './gridLayout'

export const rackShelfLevel = 0.34
export const serviceShelfSize = { length: 0.32, width: 0.52, height: 0.37 }

export type CargoShelf = {
  key: string
  position: [x: number, surfaceY: number, z: number]
  yaw: number
  rack?: { id: string; bay: number }
}

export const padKey = ({ x, y }: { x: number; y: number }) => `${x}/${y}`

export function cargoShelves(layout?: GridLayout): ReadonlyMap<string, CargoShelf> {
  const shelves = new Map<string, CargoShelf>()
  if (!layout) return shelves
  const racks = new Map(layout.racks.map(rack => [rack.id, rack]))
  for (const point of layout.transfer_points) {
    const [x, z, yaw] = toScene(point.pose)
    const key = padKey(point.pose)
    const rack = point.rack_id ? racks.get(point.rack_id) : undefined
    if (rack) {
      const rect = rectangle(rack.bounds)
      const left = rack.bounds.x_min
      const bayWidth = rect.width / rack.bays
      const bay = Math.max(0, Math.min(rack.bays - 1, Math.floor((x - left) / bayWidth)))
      const depth = Math.max(0, rect.depth / 2 - 0.18)
      const faceZ = Math.max(rect.z - depth, Math.min(rect.z + depth, z))
      shelves.set(key, { key: `${rack.id}/${bay}`, yaw, rack: { id: rack.id, bay },
        position: [left + (bay + 0.5) * bayWidth, rack.height * rackShelfLevel, faceZ] })
    } else if (!point.rack_id) {
      const offset = 0.50
      shelves.set(key, { key: point.id, yaw, position: [
        x + Math.cos(yaw) * offset, serviceShelfSize.height, z - Math.sin(yaw) * offset,
      ] })
    }
  }
  return shelves
}
