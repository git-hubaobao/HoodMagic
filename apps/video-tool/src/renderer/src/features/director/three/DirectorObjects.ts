import { createActor, sampleActor } from './DirectorActor'
import * as THREE from 'three'
import type { DirectorObject } from '../../../../../shared/workbench/director'

/** Meter-scale geometry only. No scene-supplied script, model URL or loader is executed. */
export function createDirectorThreeObject(object: DirectorObject, texture?: THREE.Texture): THREE.Group {
  const group = new THREE.Group()
  group.userData.directorObjectId = object.id; group.userData.kind = object.kind
  const material = new THREE.MeshStandardMaterial({ color: object.color, roughness: 0.84, metalness: 0.02 })
  const mesh = (geometry: THREE.BufferGeometry, position: readonly number[] = [0, 0, 0], selectedMaterial: THREE.Material = material) => {
    const value = new THREE.Mesh(geometry, selectedMaterial)
    value.position.set(position[0]!, position[1]!, position[2]!); value.castShadow = true; value.receiveShadow = true
    value.userData.directorObjectId = object.id
    group.add(value); return value
  }
  const box = (x: number, y: number, z: number, position: readonly number[] = [0, 0, 0]) => mesh(new THREE.BoxGeometry(x, y, z), position)
  const cylinder = (radius: number, height: number, position: readonly number[]) => mesh(new THREE.CylinderGeometry(radius, radius, height, 16), position)
  switch (object.kind) {
    case 'floor': { const floor = box(1, 0.04, 1, [0, -0.02, 0]); floor.castShadow = false; break }
    case 'wall': box(1, 1, 0.12); break
    case 'box': {
      if (!object.mesh) box(1,1,1)
      else {
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(object.mesh.triangles, 3))
        geometry.computeVertexNormals()
        material.side = THREE.DoubleSide
        mesh(geometry)
        group.userData.geometryKey = JSON.stringify(object.mesh)
      }
      break
    }
    case 'sphere': mesh(new THREE.SphereGeometry(0.5, 24, 16)); break
    case 'cylinder': cylinder(0.5, 1, [0, 0, 0]); break
    case 'person':
      if (object.actor) { createActor(group, object.actor, material); break }
      mesh(new THREE.SphereGeometry(0.135, 16, 12), [0, 1.665, 0])
      mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.57, 16), [0, 1.205, 0])
      cylinder(0.075, 0.88, [-0.105, 0.47, 0]); cylinder(0.075, 0.88, [0.105, 0.47, 0])
      cylinder(0.052, 0.61, [-0.25, 1.075, 0]); cylinder(0.052, 0.61, [0.25, 1.075, 0])
      box(0.14, 0.08, 0.26, [-0.105, 0.04, 0.04]); box(0.14, 0.08, 0.26, [0.105, 0.04, 0.04]); break
    case 'chair':
      box(0.5, 0.08, 0.5, [0, 0.46, 0]); box(0.5, 0.5, 0.06, [0, 0.75, -0.22])
      for (const x of [-0.2, 0.2]) for (const z of [-0.2, 0.2]) box(0.045, 0.42, 0.045, [x, 0.21, z]); break
    case 'table':
      box(1.5, 0.08, 0.8, [0, 0.74, 0])
      for (const x of [-0.64, 0.64]) for (const z of [-0.29, 0.29]) box(0.055, 0.7, 0.055, [x, 0.35, z]); break
    case 'door':
      box(0.085, 2.18, 0.15, [-0.51, 1.09, 0]); box(0.085, 2.18, 0.15, [0.51, 1.09, 0]); box(1.105, 0.085, 0.15, [0, 2.14, 0])
      { const leaf = box(0.93, 2.05, 0.045, [-0.075, 1.045, 0.35]); leaf.rotation.y = -Math.PI / 4 }
      break
    case 'window':
      box(0.06, 1.2, 0.12, [-0.67, 1.4, 0]); box(0.06, 1.2, 0.12, [0.67, 1.4, 0]); box(1.4, 0.06, 0.12, [0, 2, 0]); box(1.4, 0.06, 0.12, [0, 0.8, 0]); box(0.035, 1.14, 0.08, [0, 1.4, 0])
      { const glass = new THREE.MeshStandardMaterial({ color: '#91b5c6', roughness: 0.25, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false }); glass.userData.fixedColor = true; const pane = mesh(new THREE.BoxGeometry(1.28, 1.08, 0.012), [0, 1.4, 0], glass); pane.castShadow = false }
      break
    case 'image_plane': {
      material.dispose()
      const picture = new THREE.MeshBasicMaterial({ color: '#ffffff', map: texture ?? null, side: THREE.DoubleSide, transparent: true, alphaTest: 0.01 })
      picture.userData.fixedColor = true
      mesh(new THREE.PlaneGeometry(1, 1), [0, 0, 0], picture)
      group.userData.textureId = object.textureAssetId
      break
    }
  }
  updateDirectorThreeObject(group, object)
  return group
}
export function updateDirectorThreeObject(group: THREE.Group, object: DirectorObject): void {
  group.name = object.name; group.visible = object.visible; group.userData.locked = object.locked
  group.position.fromArray(object.position); group.quaternion.fromArray(object.quaternion); group.scale.fromArray(object.scale)
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    for (const material of materials) if (material instanceof THREE.MeshStandardMaterial && !material.userData.fixedColor) material.color.set(object.color)
  })
  sampleActor(group, object, 0, 24)
  group.updateMatrixWorld(true)
}
export function disposeDirectorObject(object: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>()
  object.traverse((child) => { if (child instanceof THREE.Mesh) { geometries.add(child.geometry); for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material) } })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
  object.removeFromParent(); object.clear()
}
