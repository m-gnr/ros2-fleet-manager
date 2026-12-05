import { memo, useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { DataTexture, LinearFilter, MathUtils, Mesh, MeshStandardMaterial, RGBAFormat } from 'three'
import type { Group } from 'three'

// Visual envelope in metres, based on the ROBOTIS Burger dimensions.
export const burgerSize = { length: 0.138, width: 0.178, height: 0.192 } as const
export const robotVisualScale = 1.30
export const frontMarkerX = 0.27
export const carrierSurfaceY = 0.220
export const cartonHeight = 0.09
const wheelRadius = 0.033
const wheelWidth = 0.024
const carrierX = -0.004
const transferDurationSec = 0.42

function ContactShadow() {
  const mesh = useRef<Mesh>(null)
  useLayoutEffect(() => {
    const size = 32
    const pixels = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const radius = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2)
        pixels[(y * size + x) * 4 + 3] = Math.round(190 * Math.max(0, 1 - radius) ** 2)
      }
    }
    const texture = new DataTexture(pixels, size, size, RGBAFormat)
    texture.magFilter = LinearFilter
    texture.minFilter = LinearFilter
    texture.needsUpdate = true
    const material = mesh.current!.material
    if (Array.isArray(material) || !('map' in material)) return
    material.map = texture
    material.needsUpdate = true
    return () => { texture.dispose() }
  }, [])

  return <mesh ref={mesh} position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]}>
    <planeGeometry args={[0.58, 0.58]} />
    <meshBasicMaterial transparent depthWrite={false} />
  </mesh>
}

// The robot body casts onto the floor; its blob contact shadow stays for the low-quality mode.
const castAll = (group: Group | null) => group?.traverse(object => { object.castShadow = true })

const plate = '#24272a'
const metal = '#c3c9cb'

function Carrier({ color }: { color: string }) {
  return <group name="robot-carrier" position={[carrierX, 0, 0]}>
    {[-0.048, 0.048].flatMap(x => [-0.048, 0.048].map(z =>
      <mesh key={x + ':' + z} position={[x, 0.174, z]}>
        <cylinderGeometry args={[0.004, 0.004, 0.068, 8]} />
        <meshStandardMaterial color={metal} metalness={0.35} roughness={0.46} />
      </mesh>))}
    <mesh receiveShadow position={[0, 0.212, 0]}>
      <boxGeometry args={[0.146, 0.008, 0.141]} />
      <meshStandardMaterial color="#3e484f" roughness={0.58} metalness={0.32} />
    </mesh>
    {[-0.049, -0.0245, 0, 0.0245, 0.049].map(z =>
      <mesh key={z} position={[0, 0.218, z]}>
        <boxGeometry args={[0.132, 0.004, 0.009]} />
        <meshStandardMaterial color="#252e34" roughness={0.88} />
      </mesh>)}
    {[-1, 1].map(side =>
      <mesh key={side} position={[0, 0.212, side * 0.071]}>
        <boxGeometry args={[0.14, 0.004, 0.002]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.12} roughness={0.46} />
      </mesh>)}
  </group>
}

function drawCargo(cargo: Group, progress: number, hidden: boolean) {
  const eased = MathUtils.smoothstep(progress, 0, 1)
  const opacity = MathUtils.smoothstep(progress, 0, 0.38)
  cargo.userData.transferProgress = progress
  cargo.visible = progress > 0 && !hidden
  cargo.position.set(carrierX - (1 - eased) * 0.116, carrierSurfaceY + cartonHeight / 2, 0)
  for (const object of cargo.children) {
    if (object instanceof Mesh && object.material instanceof MeshStandardMaterial) {
      object.material.opacity = opacity
      object.material.depthWrite = opacity === 1
      object.castShadow = opacity === 1
    }
  }
}

function Cargo({ loaded, hidden }: { loaded: boolean | null; hidden: boolean }) {
  const group = useRef<Group>(null)
  const previous = useRef(loaded)
  const wasHidden = useRef(hidden)
  const target = loaded === true ? 1 : 0
  const progress = useRef(target)
  const invalidate = useThree(state => state.invalidate)
  useLayoutEffect(() => {
    // A world-space transfer owns the carton until it hands back to the carrier.
    if (hidden || wasHidden.current || previous.current === null || loaded === null ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      progress.current = target
    }
    previous.current = loaded
    wasHidden.current = hidden
    if (group.current) drawCargo(group.current, progress.current, hidden)
    invalidate()
  }, [loaded, target, hidden, invalidate])
  useFrame((_, delta) => {
    if (hidden || !group.current || progress.current === target) return
    // Demand rendering can have a long first frame after a stationary interval.
    const step = Math.min(delta, 0.05) / transferDurationSec
    progress.current = target === 1 ? Math.min(1, progress.current + step) : Math.max(0, progress.current - step)
    drawCargo(group.current, progress.current, hidden)
    if (progress.current !== target) invalidate()
  })
  return <group ref={group} name="robot-cargo">
    <Carton transparent />
  </group>
}

export function Carton({ transparent = false }: { transparent?: boolean }) {
  return <>
    <mesh castShadow>
      <boxGeometry args={[0.122, cartonHeight, 0.118]} />
      <meshStandardMaterial color="#b98a55" roughness={0.85} transparent={transparent} />
    </mesh>
    <mesh position={[0, cartonHeight / 2 + 0.0005, 0]}>
      <boxGeometry args={[0.124, 0.002, 0.022]} />
      <meshStandardMaterial color="#d6b47c" roughness={0.5} transparent={transparent} />
    </mesh>
    <mesh position={[0.0615, 0.008, 0.02]}>
      <boxGeometry args={[0.001, 0.03, 0.04]} />
      <meshStandardMaterial color="#f2efe6" roughness={0.7} transparent={transparent} />
    </mesh>
  </>
}

export const Burger = memo(function Burger({ color, softShadows, loaded, hideCargo }: {
  color: string; softShadows: boolean; loaded: boolean | null; hideCargo: boolean
}) {
  return <>
    {softShadows && <ContactShadow />}
    <group name="burger-body" ref={castAll}>
      {/* Three waffle plates; the top one carries the robot's identity colour on its rim. */}
      {[0.032, 0.088, 0.136].map((y, index) => <group key={y} position={[0, y, 0]}>
        <mesh>
          <boxGeometry args={[burgerSize.length, 0.008, 0.128]} />
          <meshStandardMaterial color={plate} roughness={0.72} />
        </mesh>
        {index === 2 && [[0, 0.064, burgerSize.length + 0.004, 0.006], [0, -0.064, burgerSize.length + 0.004, 0.006],
          [burgerSize.length / 2, 0, 0.006, 0.128], [-burgerSize.length / 2, 0, 0.006, 0.128]].map(([x, z, w, d]) =>
          <mesh key={`${x}:${z}`} position={[x, 0, z]}>
            <boxGeometry args={[w, 0.011, d]} />
            <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} roughness={0.4} toneMapped={false} />
          </mesh>)}
      </group>)}
      {/* Li-Po battery and two Dynamixel drives on the bottom deck. */}
      <mesh position={[-0.03, 0.045, 0]}>
        <boxGeometry args={[0.06, 0.018, 0.034]} />
        <meshStandardMaterial color="#2c4a6e" roughness={0.5} />
      </mesh>
      <mesh position={[-0.03, 0.045, 0.0172]}>
        <boxGeometry args={[0.04, 0.012, 0.001]} />
        <meshStandardMaterial color="#e6c24a" />
      </mesh>
      {[-1, 1].map(side => <mesh key={side} position={[0.02, wheelRadius + 0.002, side * 0.052]}>
        <boxGeometry args={[0.036, 0.046, 0.034]} />
        <meshStandardMaterial color="#1b1d1f" roughness={0.55} />
      </mesh>)}
      {/* OpenCR controller and Raspberry Pi with connectors. */}
      <mesh position={[0, 0.098, 0]}>
        <boxGeometry args={[0.105, 0.012, 0.105]} />
        <meshStandardMaterial color="#1f6b3a" roughness={0.6} />
      </mesh>
      <mesh position={[0.012, 0.147, 0.01]}>
        <boxGeometry args={[0.085, 0.01, 0.056]} />
        <meshStandardMaterial color="#2e7d4a" roughness={0.6} />
      </mesh>
      {[-0.012, 0.012].map(z => <mesh key={z} position={[0.05, 0.156, 0.01 + z]}>
        <boxGeometry args={[0.016, 0.012, 0.014]} />
        <meshStandardMaterial color="#d7dbdc" metalness={0.5} roughness={0.35} />
      </mesh>)}
      {[-0.05, 0.05].flatMap(x => [-0.049, 0.049].map(z =>
        <mesh key={x + ':' + z} position={[x, 0.086, z]}>
          <cylinderGeometry args={[0.004, 0.004, 0.1, 8]} />
          <meshStandardMaterial color={metal} metalness={0.4} roughness={0.4} />
        </mesh>))}
      {[-1, 1].map(side => <group key={side}
        position={[0, wheelRadius, side * (burgerSize.width - wheelWidth) / 2]}
        rotation={[Math.PI / 2, 0, 0]}>
        <mesh>
          <cylinderGeometry args={[wheelRadius, wheelRadius, wheelWidth, 28]} />
          <meshStandardMaterial color="#141618" roughness={0.9} />
        </mesh>
        <mesh position={[0, side * 0.0125, 0]}>
          <cylinderGeometry args={[0.021, 0.021, 0.002, 20]} />
          <meshStandardMaterial color="#8a949a" metalness={0.3} roughness={0.45} />
        </mesh>
      </group>)}
      {/* Rear ball caster. */}
      <mesh position={[-0.058, 0.009, 0]}>
        <sphereGeometry args={[0.009, 12, 10]} />
        <meshStandardMaterial color="#d0d5d7" metalness={0.6} roughness={0.25} />
      </mesh>
      {/* LDS-01 LiDAR: base, scan window and turret with an identity band. */}
      <mesh position={[-0.014, 0.149, 0]}>
        <cylinderGeometry args={[0.036, 0.038, 0.018, 28]} />
        <meshStandardMaterial color="#1e2226" roughness={0.6} />
      </mesh>
      <mesh position={[-0.014, 0.164, 0]}>
        <cylinderGeometry args={[0.033, 0.033, 0.012, 28]} />
        <meshStandardMaterial color="#0d1013" roughness={0.2} metalness={0.3} />
      </mesh>
      <mesh position={[-0.014, burgerSize.height - 0.012, 0]}>
        <cylinderGeometry args={[0.032, 0.033, 0.02, 28]} />
        <meshStandardMaterial color="#2b3035" roughness={0.45} />
      </mesh>
      <mesh position={[-0.014, burgerSize.height - 0.006, 0]}>
        <cylinderGeometry args={[0.0335, 0.0335, 0.005, 28]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} toneMapped={false} />
      </mesh>
      <mesh position={[0.069, 0.136, 0]}>
        <boxGeometry args={[0.002, 0.007, 0.049]} />
        <meshBasicMaterial color="#ffd487" />
      </mesh>
      <Carrier color={color} />
      <Cargo loaded={loaded} hidden={hideCargo} />
    </group>
  </>
})
