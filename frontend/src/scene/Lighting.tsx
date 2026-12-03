import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { CanvasTexture, SRGBColorSpace, type DirectionalLight } from 'three'

/** Daylight for the warehouse: a warm sun with soft shadows over the 30 x 18 m hall and a cool sky fill. */
export function Lighting({ shadows }: { shadows: boolean }) {
  const sun = useRef<DirectionalLight>(null)
  const invalidate = useThree(state => state.invalidate)
  useLayoutEffect(() => {
    const light = sun.current
    if (!light) return
    const camera = light.shadow.camera
    Object.assign(camera, { left: -24, right: 24, top: 18, bottom: -18, near: 1, far: 80 })
    camera.updateProjectionMatrix()
    light.shadow.mapSize.set(2048, 2048)
    light.shadow.bias = -0.0004
    light.shadow.normalBias = .025
    light.shadow.radius = 4
    light.shadow.needsUpdate = true
    invalidate()
  }, [invalidate])
  return <>
    <hemisphereLight name="warehouse-hemisphere" args={['#e6eef6', '#b9b1a3', .95]} />
    <directionalLight ref={sun} name="warehouse-key-light" position={[-14, 24, 11]} intensity={1.9}
      color="#fff3e0" castShadow={shadows} />
    <directionalLight name="warehouse-fill-light" position={[12, 9, -10]} intensity={.35} color="#dce8f5" />
  </>
}

/** Screen-space sky gradient behind the site; a flat neutral tone when the exterior is hidden. */
export function SkyBackground({ exterior }: { exterior: boolean }) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 4
    canvas.height = 256
    const ctx = canvas.getContext('2d')!
    const gradient = ctx.createLinearGradient(0, 0, 0, 256)
    gradient.addColorStop(0, '#a9c4dc')
    gradient.addColorStop(.55, '#d7e3ea')
    gradient.addColorStop(1, '#e9ece6')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 4, 256)
    const value = new CanvasTexture(canvas)
    value.colorSpace = SRGBColorSpace
    return value
  }, [])
  useEffect(() => () => texture.dispose(), [texture])
  return exterior ? <primitive attach="background" object={texture} key="sky" />
    : <color attach="background" args={['#eff4f5']} />
}
