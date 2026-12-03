import { memo, useEffect, useState } from 'react'
import { BufferGeometry, CanvasTexture, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export type Sign = { text: string; x: number; z: number; width: number; height?: number; yaw?: number; wallY?: number }

const floorSigns: Sign[] = [
  { text: 'A01  /  DEPOLAMA', x: -.16, z: -4.16, width: 2.75 },
  { text: 'RAF GEÇİDİ', x: 1.40, z: -3.40, width: 1.48 },
  { text: 'ANA KORİDOR', x: -.04, z: -.87, width: 2.40, yaw: Math.PI / 2 },
  { text: 'TESLİM HAZIRLIK', x: 2.81, z: 3.47, width: 2.40 },
  { text: 'YÜKLEME', x: 4.52, z: -4.14, width: 1.48 },
  { text: 'ORTAK OPERASYON', x: -3.03, z: -2.45, width: 2.42 },
]

const doorSigns: Sign[] = [
  { text: 'GİRİŞ / YÜKLEME', x: 4.75, z: -5.25, width: 1.36, wallY: 2.07 },
]

export const FloorSigns = memo(function FloorSigns({ loadingDoor = false, custom }: { loadingDoor?: boolean; custom?: Sign[] }) {
  const [signage, setSignage] = useState<{ geometry: BufferGeometry; material: MeshBasicMaterial }>()
  useEffect(() => {
    const signs = custom ?? (loadingDoor ? doorSigns : floorSigns)
    if (!signs.length) { setSignage(undefined); return }
    // One row per sign. Text keeps its natural aspect: the plane follows the drawn text
    // instead of stretching it to a fixed width, which made the old signs look squashed.
    const canvas = document.createElement('canvas')
    canvas.width = 1024
    const rowPx = 96
    canvas.height = signs.length * rowPx
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = loadingDoor ? '#f5fbfb' : '#8a9ba2'
    ctx.font = loadingDoor ? '800 60px system-ui' : '600 60px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const spacing = loadingDoor ? 0 : 6
    const planes = signs.map(({ text, x, z, width, height = .42, yaw = 0, wallY }, index) => {
      const letters = [...text]
      const natural = letters.reduce((sum, letter) => sum + ctx.measureText(letter).width, 0) + spacing * (letters.length - 1)
      const fit = Math.min(1, 1000 / natural)
      const drawn = natural * fit
      ctx.save()
      ctx.translate((canvas.width - drawn) / 2, rowPx * (index + .5))
      ctx.scale(fit, fit)
      ctx.textAlign = 'left'
      let cursor = 0
      for (const letter of letters) {
        ctx.fillText(letter, cursor, 0)
        cursor += ctx.measureText(letter).width + spacing
      }
      ctx.restore()
      const rowHeight = loadingDoor ? .24 : height
      const shrink = Math.min(1, width / (rowHeight * drawn / rowPx))
      const plane = new PlaneGeometry(rowHeight * drawn / rowPx * shrink, rowHeight * shrink)
      const u0 = (canvas.width - drawn) / 2 / canvas.width
      const uv = plane.getAttribute('uv')
      for (let i = 0; i < uv.count; i++) {
        uv.setX(i, u0 + uv.getX(i) * (1 - 2 * u0))
        uv.setY(i, (signs.length - index - 1 + uv.getY(i)) / signs.length)
      }
      if (wallY !== undefined) return plane.translate(x, wallY, z)
      return plane.rotateX(-Math.PI / 2).rotateY(yaw).translate(x, -.011, z)
    })
    const geometry = mergeGeometries(planes)!
    for (const plane of planes) plane.dispose()
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    const material = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false })
    setSignage({ geometry, material })
    return () => {
      geometry.dispose()
      texture.dispose()
      material.dispose()
    }
  }, [loadingDoor, custom])
  return signage && <mesh name={loadingDoor ? 'loading-door-sign' : 'warehouse-signs'} {...signage} dispose={null} />
})
