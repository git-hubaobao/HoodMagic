import { useMemo } from 'react'
import { OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { SolidProp } from './agentic/editor/canvas/GeometryPrimitiveModel'

export default function SolidPreview({triangles, colors, color}: {
  triangles: number[]
  colors?: number[] | undefined
  color: string
}) {
  const bounds = useMemo(() => {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    triangles.forEach((value,i) => {
      const axis = i % 3
      low[axis] = Math.min(low[axis]!, value)
      high[axis] = Math.max(high[axis]!, value)
    })
    const offset = (axis: number) => -(high[axis]! + low[axis]!) / 2
    const scale = 1 / Math.max(0.000001, ...high.map((end,i) => end - low[i]!))
    return { scale, center: [offset(0), offset(1), offset(2)] as [number, number, number] }
  }, [triangles])
  return <Canvas frameloop="demand" dpr={[1, 1.5]} camera={{position:[1.45, 1.35, 1.9], fov: 36}}>
    <ambientLight intensity={1.25} />
    <directionalLight position={[2,4,3]} intensity={2.2} />
    <directionalLight position={[-3,1,-2]} intensity={1} />
    <group scale={bounds.scale}>
      <group position={bounds.center}>
        <SolidProp triangles={triangles} colors={colors} color={color} />
      </group>
    </group>
    <OrbitControls enablePan={false} enableZoom={false} />
  </Canvas>
}
