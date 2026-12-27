import { useMemo } from 'react'
import { Color, BufferGeometry, Float32BufferAttribute } from 'three'
import type { GeometryPrimitiveType } from '../schema/directorProject'

export function SolidProp({triangles,colors,color='#d7e7ff'}:{triangles:number[];colors?:number[]|undefined;color?:string|undefined}) {
  const geometry=useMemo(()=>{
    const g=new BufferGeometry()
    g.setAttribute('position',new Float32BufferAttribute(triangles,3))
    if (colors && colors.length * 3 === triangles.length) {
      const rgb = new Float32Array(triangles.length)
      const c = new Color()
      colors.forEach((v,i) => c.set(v === 0x1000000 ? color : v).toArray(rgb, i*3))
      g.setAttribute('color', new Float32BufferAttribute(rgb,3))
    }
    g.computeVertexNormals()
    return g
  },[triangles,colors,color])
  return <mesh geometry={geometry}><meshStandardMaterial vertexColors={!!geometry.attributes.color} color={geometry.attributes.color?'white':color} metalness={.02} roughness={.68}/></mesh>
}

export function GeometryPrimitiveModel({
  color = "#d7e7ff",
  geometryType,
}: {
  color?: string | undefined;
  geometryType: GeometryPrimitiveType;
}) {
  const material = <meshStandardMaterial color={color} metalness={0.02} roughness={0.68} />;

  if (geometryType === "sphere") {
    return (
      <mesh name="geometry-sphere" position={[0, 0.55, 0]}>
        <sphereGeometry args={[0.55, 32, 16]} />
        {material}
      </mesh>
    );
  }

  if (geometryType === "cylinder") {
    return (
      <mesh name="geometry-cylinder" position={[0, 0.6, 0]}>
        <cylinderGeometry args={[0.45, 0.45, 1.2, 32]} />
        {material}
      </mesh>
    );
  }

  if (geometryType === "torus") {
    return (
      <mesh name="geometry-torus" position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.45, 0.14, 16, 48]} />
        {material}
      </mesh>
    );
  }

  if (geometryType === "cone") {
    return (
      <mesh name="geometry-cone" position={[0, 0.55, 0]}>
        <coneGeometry args={[0.5, 1.1, 32]} />
        {material}
      </mesh>
    );
  }

  if (geometryType === "pyramid") {
    return (
      <mesh name="geometry-pyramid" position={[0, 0.55, 0]}>
        <coneGeometry args={[0.55, 1.1, 4]} />
        {material}
      </mesh>
    );
  }

  return (
    <mesh name="geometry-box" position={[0, 0.5, 0]}>
      <boxGeometry args={[1, 1, 1]} />
      {material}
    </mesh>
  );
}
