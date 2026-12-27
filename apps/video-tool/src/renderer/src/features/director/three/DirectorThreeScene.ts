import { sampleActor } from './DirectorActor'
import * as THREE from 'three'
import type { DirectorCameraKeyframe, DirectorSceneContent } from '../../../../../shared/workbench/director'
import { directorCompositionRect, directorLens, evaluateDirectorObjectPosition } from '../../../../../shared/workbench/directorMath'
import { createDirectorThreeObject, disposeDirectorObject, updateDirectorThreeObject } from './DirectorObjects'

/** Shared scene builder for the editor and isolated export page. Helpers belong
 * to the editor only; this class never creates a grid, selection outline or gizmo. */
export class DirectorThreeScene {
  private panorama: THREE.Texture | undefined
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.02, 5000)
  readonly objects = new Map<string, THREE.Group>()
  readonly ambient = new THREE.AmbientLight('#ffffff', 1)
  readonly keyLight = new THREE.DirectionalLight('#ffffff', 1)
  constructor() {
    this.keyLight.castShadow = true
    this.keyLight.shadow.mapSize.set(1024, 1024)
    this.keyLight.shadow.camera.left = -20; this.keyLight.shadow.camera.right = 20
    this.keyLight.shadow.camera.top = 20; this.keyLight.shadow.camera.bottom = -20
    this.keyLight.shadow.camera.near = 0.1; this.keyLight.shadow.camera.far = 120
    this.keyLight.shadow.normalBias = 0.02; this.keyLight.shadow.bias = -0.00005
    this.scene.add(this.ambient, this.keyLight, this.keyLight.target)
  }
  update(document: DirectorSceneContent, textures: ReadonlyMap<string, THREE.Texture> = new Map()): void {
    const image = document.panoramaId && textures.get(document.panoramaId)
    if (this.panorama && (!image || this.panorama.source !== image.source)) {
      this.panorama.dispose()
      this.panorama = undefined
    }
    if (image && !this.panorama) {
      this.panorama = image.clone()
      this.panorama.mapping = THREE.EquirectangularReflectionMapping
      this.panorama.needsUpdate = true
    }
    this.scene.background = this.panorama ?? new THREE.Color(document.environment.background)
    this.ambient.intensity = document.environment.ambientIntensity
    this.keyLight.intensity = document.environment.keyLightIntensity
    this.keyLight.position.fromArray(document.environment.keyLightPosition)
    this.keyLight.castShadow = document.environment.shadows
    const wanted = new Set(document.objects.map((object) => object.id))
    for (const [id, object] of this.objects) if (!wanted.has(id)) { this.objects.delete(id); disposeDirectorObject(object) }
    for (const descriptor of document.objects) {
      let object = this.objects.get(descriptor.id)
      if (object && (object.userData.bodyType !== descriptor.actor?.body || object.userData.geometryKey !== JSON.stringify(descriptor.mesh) || object.userData.kind !== descriptor.kind || object.userData.textureId !== descriptor.textureAssetId)) { disposeDirectorObject(object); this.objects.delete(descriptor.id); object = undefined }
      if (!object) { object = createDirectorThreeObject(descriptor, descriptor.textureAssetId ? textures.get(descriptor.textureAssetId) : undefined); this.objects.set(descriptor.id, object); this.scene.add(object) }
      else {
        updateDirectorThreeObject(object, descriptor)
        if (descriptor.kind === 'image_plane') object.traverse((child) => { if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshBasicMaterial) { const texture = textures.get(descriptor.textureAssetId!) ?? null; if (child.material.map !== texture) { child.material.map = texture; child.material.needsUpdate = true } } })
      }
    }
    this.scene.updateMatrixWorld(true)
  }
  setCamera(pose: DirectorCameraKeyframe, sensorWidthMm: number, aspect: number): void {
    this.camera.aspect = aspect; this.camera.fov = directorLens(pose.focalLengthMm, sensorWidthMm, aspect).verticalFovDegrees
    this.camera.position.fromArray(pose.position); this.camera.quaternion.fromArray(pose.quaternion)
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld(true)
  }
  sampleObjects(document: DirectorSceneContent, frame: number): void {
    for (const descriptor of document.objects) {
      const group = this.objects.get(descriptor.id)
      if (!group) continue
      group.position.fromArray(evaluateDirectorObjectPosition(descriptor, frame))
      sampleActor(group, descriptor, frame, document.timeline.fps)
    }
    this.scene.updateMatrixWorld(true)
  }
  dispose(): void {
    for (const object of this.objects.values()) disposeDirectorObject(object)
    this.panorama?.dispose()
    this.objects.clear(); this.keyLight.shadow.map?.dispose(); this.scene.clear()
  }
}

/** Shared clean output draw for preview and export; the output raster stays fixed. */
export function drawDirectorComposition(renderer: THREE.WebGLRenderer, graph: DirectorThreeScene, rect: Readonly<{ x: number; y: number; width: number; height: number }>, aspect: number): void {
  const inner = directorCompositionRect(rect.width, rect.height, aspect)
  renderer.setScissorTest(true); renderer.setViewport(rect.x, rect.y, rect.width, rect.height); renderer.setScissor(rect.x, rect.y, rect.width, rect.height)
  renderer.setClearColor('#000000', 1); renderer.clear()
  renderer.setViewport(rect.x + inner.x, rect.y + inner.y, inner.width, inner.height)
  renderer.setScissor(rect.x + inner.x, rect.y + inner.y, inner.width, inner.height)
  renderer.render(graph.scene, graph.camera)
}

export function createDirectorWebGLRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  // Some Electron software GPU paths reject a high-performance WebGL2 request even
  // though a normal WebGL2 context is available. Keep the requirement at WebGL2,
  // but retry with progressively less restrictive attributes instead of reporting a
  // false unavailable state.
  const context =
    canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }) ??
    canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: false }) ??
    canvas.getContext('webgl2')
  if (!context) throw Object.assign(new Error('WebGL 2 is not available. The scene data is preserved.'), { code: 'director_webgl_unavailable' })
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: false, antialias: true })
  renderer.setPixelRatio(1); renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap
  return renderer
}

/** WebGL reads bottom-up; every encoder and still-image consumer receives top-down RGBA. */
export function flipDirectorPixelRows(pixels: Uint8Array, width: number, height: number): Uint8Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || pixels.byteLength !== width * height * 4) throw new Error('Invalid director pixel dimensions.')
  const stride = width * 4, row = new Uint8Array(stride)
  for (let y = 0; y < Math.floor(height / 2); y += 1) { const top = y * stride, bottom = (height - y - 1) * stride; row.set(pixels.subarray(top, top + stride)); pixels.copyWithin(top, bottom, bottom + stride); pixels.set(row, bottom) }
  return pixels
}

export function readDirectorPixels(renderer: THREE.WebGLRenderer, width: number, height: number): Uint8Array {
  const gl = renderer.getContext()
  if (gl.isContextLost() || gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw Object.assign(new Error('The render context or output dimensions changed.'), { code: 'director_render_context_lost' })
  const pixels = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  if (gl.getError() !== gl.NO_ERROR) throw Object.assign(new Error('The rendered frame could not be read.'), { code: 'director_frame_read_failed' })
  return flipDirectorPixelRows(pixels, width, height)
}
