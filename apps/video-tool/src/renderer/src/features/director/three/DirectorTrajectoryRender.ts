import * as THREE from 'three'
import type { DirectorRenderSnapshot } from '../../../../../shared/workbench/director'
import { sampleDirectorTrajectory } from '../../../../../shared/workbench/directorTrajectory'
import { layoutDirectorTrajectoryLabels } from '../../../../../shared/workbench/directorTrajectoryLabels'
import type { DirectorThreeScene } from './DirectorThreeScene'

/** A clean scene render with actual evaluated path, directions and time labels. */
export function prepareDirectorTrajectory(graph: DirectorThreeScene, snapshot: DirectorRenderSnapshot): () => void {
  const samples = sampleDirectorTrajectory(snapshot.scene, snapshot.shotId), overlay = new THREE.Group()
  const points = samples.map((pose) => new THREE.Vector3(...pose.position))
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: '#d16413', depthTest: false }))
  line.renderOrder = 5; overlay.add(line)
  const camera = snapshot.scene.cameras.find((item) => item.id === snapshot.cameraId)!
  const marked = [...new Set([snapshot.firstFrame, ...camera.keyframes.map((key) => key.frame).filter((frame) => frame >= snapshot.firstFrame && frame <= snapshot.lastFrame), snapshot.lastFrame])]
  for (const frame of marked) {
    const pose = samples[frame - snapshot.firstFrame]!, origin = new THREE.Vector3(...pose.position)
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion(...pose.quaternion))
    const arrow = new THREE.ArrowHelper(direction, origin, 0.75, '#d16413', 0.22, 0.12); overlay.add(arrow)
  }
  graph.scene.add(overlay)
  const bounds = new THREE.Box3().setFromPoints(points)
  for (const object of graph.objects.values()) if (object.visible && object.userData.kind !== 'floor') bounds.union(new THREE.Box3().setFromObject(object))
  bounds.expandByScalar(0.9)
  const center = bounds.getCenter(new THREE.Vector3())
  const view = snapshot.trajectory!
  const direction = view.kind === 'editor' ? new THREE.Vector3(...view.position).sub(new THREE.Vector3(...view.target)).normalize() : view.kind === 'top' ? new THREE.Vector3(0, 1, 0.0001) : new THREE.Vector3(1, 0.08, 0)
  direction.normalize()
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction).normalize(), up = new THREE.Vector3().crossVectors(direction, right).normalize()
  const tanV = Math.tan(THREE.MathUtils.degToRad(45) / 2), tanH = tanV * snapshot.width / snapshot.height
  let distance = 2
  for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
    const delta = new THREE.Vector3(x, y, z).sub(center)
    distance = Math.max(distance, Math.abs(delta.dot(right)) / tanH + delta.dot(direction), Math.abs(delta.dot(up)) / tanV + delta.dot(direction))
  }
  graph.camera.position.copy(center).addScaledVector(direction, distance * 1.08)
  graph.camera.up.set(0, 1, 0); graph.camera.lookAt(center); graph.camera.fov = 45; graph.camera.aspect = snapshot.width / snapshot.height; graph.camera.updateProjectionMatrix(); graph.camera.updateMatrixWorld(true)
  // Place timestamps after the output camera is fixed. World-space offsets can
  // collapse onto each other in a side view even for an ordinary nine-key orbit.
  const anchors = marked.map(frame => {
    const projected = points[frame - snapshot.firstFrame]!.clone().project(graph.camera)
    return { frame, x: (projected.x + 1) / 2 * snapshot.width, y: (1 - projected.y) / 2 * snapshot.height }
  })
  for (const placement of layoutDirectorTrajectoryLabels(anchors, snapshot.width, snapshot.height)) {
    const origin = points[placement.frame - snapshot.firstFrame]!, projected = origin.clone().project(graph.camera)
    const centerX = placement.left + placement.width / 2, centerY = placement.top + placement.height / 2
    const position = new THREE.Vector3(centerX / snapshot.width * 2 - 1, 1 - centerY / snapshot.height * 2, projected.z).unproject(graph.camera)
    const leader = new THREE.Line(new THREE.BufferGeometry().setFromPoints([origin, position]), new THREE.LineBasicMaterial({ color: '#65717a', depthTest: false }))
    leader.renderOrder = 4; overlay.add(leader)
    const label = document.createElement('canvas'); label.width = 160; label.height = 48
    const context = label.getContext('2d')!
    context.fillStyle = '#fff'; context.fillRect(0, 0, 160, 48); context.fillStyle = '#252525'; context.font = '24px sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle'; context.fillText((placement.frame / snapshot.scene.timeline.fps).toFixed(2) + ' s', 80, 24)
    const texture = new THREE.CanvasTexture(label); texture.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: false }))
    const depth = graph.camera.position.clone().sub(position).dot(direction), pixelScale = 2 * depth * tanV / snapshot.height
    sprite.position.copy(position); sprite.scale.set(placement.width * pixelScale, placement.height * pixelScale, 1); sprite.renderOrder = 6; overlay.add(sprite)
  }
  return () => { overlay.removeFromParent(); overlay.traverse((object) => { const mesh = object as THREE.Mesh; mesh.geometry?.dispose(); const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []; for (const material of materials) { (material as THREE.SpriteMaterial).map?.dispose(); material.dispose() } }) }
}
