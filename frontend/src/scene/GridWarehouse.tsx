import { memo, useEffect, useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { rackShelfLevel, serviceShelfSize, type CargoShelf } from './cargoShelves'
import { Boxes } from './Warehouse'
import { FloorSigns } from './FloorSigns'
import { rectangle, type GridLayout } from './gridLayout'
import { floorSignLayout } from './floorSignLayout'
import type { OperationPoint } from './operationPoints'
import { FloorGuideGrid, RackContactShadows } from './SurfaceTreatment'
import { shippingOpening, visualWallSections } from './exteriorLayout'
import type { DecorBox } from './warehouseLayout'

const safetyYellow = '#d4a62a'
// Operation zones: a lighter sealed-concrete patch outlined in safety yellow.
const finish = {
  pickup: ['#d2d6d4', safetyYellow],
  dropoff: ['#d2d6d4', safetyYellow],
  charging: ['#cfd8d4', '#6f9b8c'],
  parking: ['#d0d5d6', '#8c9ba1'],
} as const

// Selective pallet racking: blue uprights, orange beams, wooden pallets and mixed loads.
const rackColors = {
  upright: '#2f5d8a', beam: '#e07b24', deck: '#9aa7ad', pallet: '#b08457', palletSlat: '#8f6a43',
  loads: ['#c49a6c', '#b88b5c', '#d2ab7f', '#a97f53'], wrap: '#dfe4e6', label: '#f4f1e8',
}

// Deterministic 0..1 noise so every client draws the same stock.
function noise(a: number, b: number, c: number) {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453
  return v - Math.floor(v)
}

function rackBoxes(rack: GridLayout['racks'][number], rackIndex: number, transferBays?: ReadonlySet<number>): DecorBox[] {
  const { x, z, width, depth } = rectangle(rack.bounds)
  const { height, bays } = rack
  const boxes: DecorBox[] = []
  const bay = width / bays
  const upright = .07
  for (let i = 0; i <= bays; i++) {
    const ux = x - width / 2 + upright / 2 + i * (width - upright) / bays
    for (const side of [-1, 1]) boxes.push([ux, height / 2, z + side * (depth / 2 - upright / 2), upright, height, upright, rackColors.upright])
    // Diagonal-free cross tie between front and back upright.
    for (const level of [.3, .62, .94]) boxes.push([ux, level * height, z, .03, .03, depth - upright, rackColors.upright])
  }
  const levels = [0, rackShelfLevel, .67]
  for (const [li, level] of levels.entries()) {
    const floorLevel = li === 0
    const deckY = floorLevel ? .0 : level * height
    if (!floorLevel) {
      for (const side of [-1, 1]) boxes.push([x, deckY - .04, z + side * (depth / 2 - .05), width - upright, .08, .05, rackColors.beam])
    }
    for (let i = 0; i < bays; i++) {
      const px = x - width / 2 + (i + .5) * bay
      if (level === rackShelfLevel && transferBays?.has(i)) {
        boxes.push([px, deckY - .015, z, bay - upright, .03, depth * .94, rackColors.deck])
        continue
      }
      const seed = noise(rackIndex, i, li)
      if (seed < .16) continue // an empty slot now and then
      const palletW = bay * .82
      const palletD = depth * .84
      const palletH = .07
      boxes.push([px, deckY + palletH / 2, z, palletW, palletH, palletD, rackColors.pallet])
      for (const slat of [-1, 0, 1]) boxes.push([px, deckY + palletH + .006, z + slat * palletD * .38, palletW, .012, palletD * .12, rackColors.palletSlat])
      const loadTop = (floorLevel ? levels[1] * height : li === 1 ? levels[2] * height : height * .98) - deckY - .14
      const loadH = Math.max(.12, loadTop * (.62 + .3 * noise(i, rackIndex, li + 7)))
      const base = deckY + palletH + .012
      if (seed > .72) {
        // Stretch-wrapped unit load.
        boxes.push([px, base + loadH / 2, z, palletW * .96, loadH, palletD * .96, rackColors.wrap])
      } else {
        // Two or three stacked cartons with a little variation.
        const cartons = seed > .45 ? 3 : 2
        const ch = loadH / cartons
        for (let c = 0; c < cartons; c++) {
          for (const half of [-1, 1]) {
            const tone = rackColors.loads[Math.floor(noise(i + half, c, rackIndex + li) * rackColors.loads.length)]
            const inset = .03 * noise(c, i, li + half)
            boxes.push([px + half * palletW * .245, base + ch * (c + .5), z,
              palletW * (.47 - inset), ch * .93, palletD * (.92 - inset), tone])
          }
        }
        boxes.push([px, base + ch * .55, z + palletD * .46 + .002, palletW * .22, ch * .22, .004, rackColors.label])
      }
    }
  }
  return boxes
}

// Power-floated concrete: faint mottling plus saw-cut joints every 6 m, drawn once to a canvas.
function concreteTexture(width: number, depth: number) {
  const scale = 40
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(depth * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#c8ccca'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < 2600; i++) {
    const x = noise(i, 1, 3) * canvas.width
    const y = noise(i, 7, 2) * canvas.height
    const r = 6 + noise(i, 3, 9) * 40
    const tone = noise(i, 5, 1) > .5 ? 255 : 120
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, `rgba(${tone},${tone},${tone},0.035)`)
    glow.addColorStop(1, `rgba(${tone},${tone},${tone},0)`)
    ctx.fillStyle = glow
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  ctx.strokeStyle = 'rgba(96,104,108,0.28)'
  ctx.lineWidth = 1.5
  for (let at = 6; at < width; at += 6) { ctx.beginPath(); ctx.moveTo(at * scale, 0); ctx.lineTo(at * scale, canvas.height); ctx.stroke() }
  for (let at = 6; at < depth; at += 6) { ctx.beginPath(); ctx.moveTo(0, at * scale); ctx.lineTo(canvas.width, at * scale); ctx.stroke() }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

function warehouseGeometry(layout: GridLayout, shelves: ReadonlyMap<string, CargoShelf>) {
  const { x_min, x_max, y_min, y_max } = layout.bounds
  const { door, wall_height_m: h } = layout
  const sides = [
    { side: 'north', horizontal: true, edge: y_max, start: x_min, end: x_max },
    { side: 'south', horizontal: true, edge: y_min, start: x_min, end: x_max },
    { side: 'west', horizontal: false, edge: x_min, start: y_min, end: y_max },
    { side: 'east', horizontal: false, edge: x_max, start: y_min, end: y_max },
  ] as const
  const paint: DecorBox[] = []
  const deck = rectangle(layout.bounds)
  const doorSide = sides.find(side => side.side === door.side)!
  const inward = door.side === 'north' || door.side === 'east' ? -1 : 1
  const doorX = doorSide.horizontal ? door.center : doorSide.edge + inward * .62
  const doorZ = doorSide.horizontal ? -(doorSide.edge + inward * .62) : -door.center
  paint.push([doorX, -.023, doorZ, doorSide.horizontal ? door.width : 1.24, .008,
    doorSide.horizontal ? 1.24 : door.width, '#c9d3d9'])
  const walls = visualWallSections(layout).map(({ id, side, edge, bounds }) => {
    const { x, z, width, depth } = rectangle(bounds)
    const alongX = width >= depth
    const base: DecorBox[] = [[x, .05, z, width, .10, depth, '#7d8a90']]
    const panels: DecorBox[] = [
      [x, (h+.10)/2, z, width, h-.10, depth, '#c3ccd1'],
      [x, h-.035, z, width, .07, depth, '#7f8f98'],
    ]
    // Insulated sandwich panels: shallow vertical ribs on both faces, and a yellow kick guard inside.
    const span = alongX ? width : depth
    const thick = alongX ? depth : width
    for (let at = -span / 2 + .3; at < span / 2 - .1; at += .6) {
      for (const face of [-1, 1]) {
        const off = face * (thick / 2 + .008)
        panels.push(alongX ? [x + at, h / 2, z + off, .035, h - .2, .016, '#b3bec4']
          : [x + off, h / 2, z + at, .016, h - .2, .035, '#b3bec4'])
      }
    }
    for (const face of [-1, 1]) {
      const off = face * (thick / 2 + .01)
      base.push(alongX ? [x, .26, z + off, width, .16, .02, safetyYellow] : [x + off, .26, z, .02, .16, depth, safetyYellow])
    }
    return { id, side, edge, base, panels }
  })

  for (const aisle of layout.aisles) {
    const { x, z, width, depth } = rectangle(aisle.bounds)
    const alongX = aisle.axis === 'x'
    const pickupAccess = aisle.id === 'pickup_access' || aisle.id === 'pickup_entry'
    // Bare concrete lanes; main aisles get one solid safety line along each rack face.
    if (aisle.role === 'main' && alongX) {
      for (const side of [-1, 1]) paint.push([x, -.017, z + side * (depth / 2 - .07), width - .3, .005, .045, safetyYellow])
    }
    void pickupAccess
  }
  // Rack pick zones are marked by their transfer pad alone; named service zones keep one thin outline.
  const rackZones = new Set(layout.transfer_points.filter(point => point.rack_id).map(point => point.zone_id))
  for (const zone of layout.zones) {
    if (rackZones.has(zone.id)) continue
    const { x, z, width, depth } = rectangle(zone.bounds)
    const [color, border] = finish[zone.kind]
    paint.push([x, -.021, z, width - .12, .006, depth - .12, color])
    for (const side of [-1, 1]) {
      paint.push([x + side * (width / 2 - .06), -.015, z, .02, .006, depth - .12, border],
        [x, -.015, z + side * (depth / 2 - .06), width - .12, .006, .02, border])
    }
  }
  // The former service strip is only floor paint; it has no station or reservation.
  const parkingZone = layout.zones.find(zone => zone.kind === 'parking')
  if (parkingZone && parkingZone.bounds.x_min > 10) {
    paint.push([5.25, -.020, -6.625, 1.38, .006, 3.63, '#e3e9eb'])
  }
  const transferBays = new Map<string, Set<number>>()
  for (const shelf of shelves.values()) {
    if (!shelf.rack) continue
    const { id, bay } = shelf.rack
    if (!transferBays.has(id)) transferBays.set(id, new Set())
    transferBays.get(id)!.add(bay)
  }
  const racks = layout.racks.map((rack, index) => ({
    id: rack.id, boxes: rackBoxes(rack, index, transferBays.get(rack.id)),
  }))
  return { deck, walls, racks, paint }
}

const { length, width, height } = serviceShelfSize
const serviceShelfBoxes: DecorBox[] = [
  [0, height - .025, 0, length, .05, width, rackColors.deck],
  ...[-1, 1].flatMap(x => [-1, 1].map(z => [
    x * (length / 2 - .03), (height - .05) / 2, z * (width / 2 - .03),
    .045, height - .05, .045, rackColors.upright,
  ] as DecorBox)),
]

export const GridWarehouse = memo(function GridWarehouse({ layout, points, shelves, softShadows }: {
  layout: GridLayout; points: OperationPoint[]; shelves: ReadonlyMap<string, CargoShelf>; softShadows: boolean
}) {
  const { deck, walls, racks, paint } = useMemo(() => warehouseGeometry(layout, shelves), [layout, shelves])
  const concrete = useMemo(() => concreteTexture(deck.width, deck.depth), [deck.width, deck.depth])
  useEffect(() => () => concrete.dispose(), [concrete])
  const pointLocations = points.filter(point => point.kind === 'CHARGING' || point.kind === 'PARKING' ||
    point.kind === 'SAFE_WAITING').map(point => `${point.position[0]},${point.position[2]}`).join(';')
  const signs = useMemo(() => floorSignLayout(layout, points), [layout, pointLocations])
  const opening = shippingOpening(layout)
  const parkZone = layout.zones.find(zone => zone.kind === 'parking')
  const parkPoints = points.filter(point => point.kind === 'PARKING' && parkZone &&
    point.position[0] > parkZone.bounds.x_min && point.position[0] < parkZone.bounds.x_max &&
    -point.position[2] > parkZone.bounds.y_min && -point.position[2] < parkZone.bounds.y_max)
  const parkBays: DecorBox[] = parkPoints.flatMap(point => {
    const [x, , z] = point.position
    const border = '#9eafb7'
    return [
      [x - .75, -.008, z, .025, .005, 1, border],
      [x + .75, -.008, z, .025, .005, 1, border],
      [x, -.008, z - .5, 1.5, .005, .025, border],
      [x, -.008, z + .5, 1.5, .005, .025, border],
    ] as DecorBox[]
  })
  const waitingSign = parkZone && parkZone.bounds.x_min > 10
    ? [{ text: 'BEKLEME ALANI', x: 5.25, z: -6.625, width: 1.15, height: .20 }]
    : []
  return <group name="warehouse-environment">
    <group name="warehouse-grid">
      <mesh name="warehouse-floor" position={[deck.x, -.107, deck.z]} receiveShadow>
        <boxGeometry args={[deck.width, .15, deck.depth]} />
        <meshStandardMaterial color="#ffffff" map={concrete} roughness={.6} metalness={0} />
      </mesh>
      <FloorGuideGrid bounds={layout.bounds} />
      <Boxes name="grid-markings" boxes={paint} shadow />
      <Boxes name="parking-bays" boxes={parkBays} />
      {walls.map(({ id, side, edge, base, panels }) => <group key={id}>
        <Boxes name={id + '-base'} boxes={base} />
        <group name={id} userData={{ cutaway: true, side, edge }}>
          <Boxes name={id + '-panels'} boxes={panels} shadow />
        </group>
      </group>)}
      {opening && <group name="shipping-visual-opening" userData={{ presentationOnly: true,
        physicalWallUnchanged: true, center: opening.center, width: opening.width }}>
        <Boxes name="shipping-threshold" boxes={[[layout.bounds.x_max, .05, -opening.center,
          layout.wall_thickness_m, .1, opening.width, '#91a2ad']]} />
        <Boxes name="shipping-lintel" boxes={[[layout.bounds.x_max, layout.wall_height_m - .10, -opening.center,
          layout.wall_thickness_m, .20, opening.width, '#8297a4']]} />
      </group>}
      {softShadows && <RackContactShadows racks={layout.racks} />}
      {racks.map(({ id, boxes }) => <group name={id} key={id} userData={{ cutaway: true, gridRack: true }}>
        <Boxes name={id + '-structure'} boxes={boxes} shadow />
      </group>)}
      {[...shelves.values()].filter(shelf => !shelf.rack).map(({ key, position: [x, , z], yaw }) =>
        <group key={key} position={[x, 0, z]} rotation-y={yaw}>
          <Boxes name={`transfer-shelf:${key}`} boxes={serviceShelfBoxes} shadow />
        </group>)}
      <FloorSigns custom={[...signs, ...waitingSign]} />
    </group>
  </group>
})
