import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import type { DirectorCameraKeyframe, DirectorObject, DirectorSceneContent, DirectorVector3 } from '../../../../../shared/workbench/director'
import { directorCompositionRect, directorLookAt, evaluateDirectorCamera, evaluateDirectorObjectPosition } from '../../../../../shared/workbench/directorMath'
import { directorCurrentPose } from '../../../../../shared/workbench/directorInteraction'
import { directorActiveCamera, directorAspect, directorPreset, type DirectorTransformMode } from '../directorEditorActions'
import { DirectorThreeScene, createDirectorWebGLRenderer, drawDirectorComposition, flipDirectorPixelRows } from './DirectorThreeScene'
import { loadDirectorTextures, type DirectorTextureRead } from './DirectorTextures'

export type DirectorViewportState = Readonly<{
  content: DirectorSceneContent; frame: number; selectedId: string | undefined
  mode: DirectorTransformMode; view: 'editor' | 'camera'; snap: boolean; helpers: boolean; disabled: boolean
  preview?: boolean; cameraTool?: 'orbit' | 'pan' | 'dolly'
}>
export type DirectorTransformPatch = Pick<DirectorObject, 'position' | 'quaternion' | 'scale'>
export type DirectorViewportCallbacks = Readonly<{
  readTexture: DirectorTextureRead
  adjustCamera?(): void
  select(id: string | undefined): void
  transform(id: string, before: DirectorObject, patch: DirectorTransformPatch): void
  cameraTransform?(pose: DirectorCameraKeyframe): void
  gesture(active: boolean): void
  error(error: unknown): void
}>
export type DirectorViewPose = Pick<DirectorCameraKeyframe, 'position' | 'quaternion' | 'target'>
export type DirectorViewportRect = Readonly<{ x: number; y: number; width: number; height: number }>
export function fitDirectorViewport(width: number, height: number, aspect: number): DirectorViewportRect {
  const w = Math.max(1, Math.min(width, height * aspect)), h = w / aspect
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h }
}

/** The editor camera and helper objects never enter the persisted scene. Rendering
 * uses the same geometry/lens/color implementation as the isolated export page. */
export class DirectorEditorViewport {
  readonly graph = new DirectorThreeScene()
  readonly editorCamera = new THREE.PerspectiveCamera(45, 1, 0.02, 5000)
  readonly renderer: THREE.WebGLRenderer
  readonly orbit: OrbitControls
  readonly transform: TransformControls
  readonly cameraOrbit: OrbitControls
  private readonly cameraBody = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.65), new THREE.MeshBasicMaterial({ color: '#d58d35' }))
  private cameraDrag: { before: DirectorCameraKeyframe; kind: 'gizmo' | 'preview' } | undefined
  private cameraPreview: DirectorCameraKeyframe | undefined
  private syncingCamera = false
  private readonly helpers = new THREE.Group()
  private readonly grid = new THREE.GridHelper(40, 80, '#71828d', '#bdc5cc')
  private readonly axes = new THREE.AxesHelper(1)
  private readonly bounds = new THREE.Box3()
  private readonly selection = new THREE.Box3Helper(this.bounds, '#ed9b45')
  private readonly cameraHelper: THREE.CameraHelper
  private readonly actorPath = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#216cb5', depthTest: false }))
  private readonly path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#dc8c36', depthTest: false }))
  private readonly raycaster = new THREE.Raycaster()
  private readonly observer: ResizeObserver
  private state: DirectorViewportState | undefined
  private textureSet: Awaited<ReturnType<typeof loadDirectorTextures>> | undefined
  private pendingTextureSet: Awaited<ReturnType<typeof loadDirectorTextures>> | undefined
  private textureKey = ''
  private textureEpoch = 0
  private textureAbort: AbortController | undefined
  private cameraPathKey = ''
  private raf: number | undefined
  private closed = false
  private lost = false
  private width = 1
  private height = 1
  private down: { x: number; y: number; consumed: boolean } | undefined
  private drag: { id: string; before: DirectorObject } | undefined

  constructor(readonly canvas: HTMLCanvasElement, private readonly callbacks: DirectorViewportCallbacks) {
    this.renderer = createDirectorWebGLRenderer(canvas)
    this.renderer.autoClear = false
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1))
    this.editorCamera.position.set(8, 5, 9)
    this.orbit = new OrbitControls(this.editorCamera, canvas)
    this.orbit.target.set(0, 1, 0); this.orbit.minDistance = 0.1; this.orbit.maxDistance = 2500
    this.orbit.enableDamping = false; this.orbit.update()
    this.cameraOrbit = new OrbitControls(this.graph.camera, canvas)
    this.cameraOrbit.enabled = false; this.cameraOrbit.enableDamping = false; this.cameraOrbit.minDistance = 0.15; this.cameraOrbit.maxDistance = 900
    this.cameraOrbit.addEventListener('start', this.beginCameraOrbit)
    this.cameraOrbit.addEventListener('change', this.changeCameraOrbit)
    this.cameraOrbit.addEventListener('end', this.endCameraOrbit)
    this.transform = new TransformControls(this.editorCamera, canvas)
    this.transform.setSize(0.85)
    this.cameraHelper = new THREE.CameraHelper(this.graph.camera)
    this.selection.visible = false
    this.path.renderOrder = 1
    this.grid.position.y = 0.008
    this.helpers.add(this.grid, this.axes, this.selection, this.cameraHelper, this.actorPath, this.path, this.cameraBody, this.transform.getHelper())
    this.graph.scene.add(this.helpers)
    this.orbit.addEventListener('change', this.invalidate)
    this.transform.addEventListener('change', this.changeGizmo)
    this.transform.addEventListener('mouseDown', this.beginDrag)
    this.transform.addEventListener('mouseUp', this.endDrag)
    canvas.addEventListener('pointerdown', this.pointerDown)
    canvas.addEventListener('pointerup', this.pointerUp)
    canvas.addEventListener('pointercancel', this.pointerCancel)
    canvas.addEventListener('webglcontextlost', this.contextLost)
    canvas.addEventListener('webglcontextrestored', this.contextRestored)
    this.observer = new ResizeObserver(this.resize)
    this.observer.observe(canvas)
    this.resize()
  }
  update(state: DirectorViewportState): void {
    if (this.closed) return
    const previous = this.state
    this.state = state
    if (!this.drag && !this.cameraDrag && (previous?.content !== state.content || this.pendingTextureSet)) {
      // The scene update removes/replaces objects and updates world matrices.
      // Detach before that traversal so the gizmo never follows an orphaned object.
      this.transform.detach()
      const previousTextures = this.pendingTextureSet ? this.textureSet : undefined
      if (this.pendingTextureSet) { this.textureSet = this.pendingTextureSet; this.pendingTextureSet = undefined }
      this.graph.update(state.content, this.textureSet?.textures)
      previousTextures?.dispose()
    }
    if (!this.drag && !this.cameraDrag) this.graph.sampleObjects(state.content, state.frame)
    this.syncTextures(state.content)
    const camera = directorActiveCamera(state.content), pathKey = JSON.stringify([camera, state.selectedId, state.content.timeline, state.content.objects.map(o => [o.id,o.position,o.positionKeys])])
    if (this.cameraPathKey !== pathKey) {
      this.cameraPathKey = pathKey
      const keys = state.content.objects.find(o => o.id === state.selectedId)?.positionKeys
      this.actorPath.geometry.dispose()
      this.actorPath.geometry = new THREE.BufferGeometry().setFromPoints(keys?.map(k => new THREE.Vector3(...k.position)) ?? [])
      this.actorPath.visible = !!keys?.length
      this.actorPath.renderOrder = 2
      this.path.geometry.dispose()
      this.path.geometry = new THREE.BufferGeometry().setFromPoints(Array.from({ length: state.content.timeline.frameCount }, (_, frame) => new THREE.Vector3(...evaluateDirectorCamera(camera, frame, state.content).position)))
    }
    if (!this.cameraDrag) this.cameraPreview = undefined
    const pose = this.cameraPreview ?? directorCurrentPose(state.content, state.frame)
    this.cameraBody.userData.directorCameraId = camera.id
    this.cameraBody.position.fromArray(pose.position); this.cameraBody.quaternion.fromArray(pose.quaternion)
    this.cameraBody.updateMatrixWorld(true)
    if (!this.cameraDrag) {
      this.syncingCamera = true
      this.graph.setCamera(pose, camera.sensorWidthMm, pose.aspectRatio ?? directorAspect(directorPreset(state.content).aspect))
      this.cameraOrbit.target.fromArray(pose.target); this.cameraOrbit.update()
      this.syncingCamera = false
    }
    this.cameraOrbit.enabled = state.view === 'camera' && !state.disabled && !this.lost
    this.cameraOrbit.mouseButtons.LEFT = state.cameraTool === 'pan' ? THREE.MOUSE.PAN : state.cameraTool === 'dolly' ? THREE.MOUSE.DOLLY : THREE.MOUSE.ROTATE
    this.transform.setMode(state.selectedId === camera.id ? 'translate' : state.mode)
    this.transform.setSpace(state.mode === 'scale' ? 'local' : 'world')
    this.transform.translationSnap = state.snap ? 0.25 : null
    this.transform.rotationSnap = state.snap ? Math.PI / 12 : null
    this.transform.scaleSnap = state.snap ? 0.1 : null
    this.orbit.enabled = state.view === 'editor' && !this.drag && !this.cameraDrag && !state.disabled && !this.lost
    const selected = state.selectedId === camera.id ? this.cameraBody : state.selectedId ? this.graph.objects.get(state.selectedId) : undefined
    const editable = selected?.visible && !selected.userData.locked && state.view === 'editor' && !state.disabled && !this.lost
    if (!this.drag && !this.cameraDrag) {
      if (editable && selected) { if (this.transform.object !== selected) this.transform.attach(selected) }
      else this.transform.detach()
    }
    this.transform.enabled = !!editable
    this.invalidate()
  }
  /** Called by the leave barrier before the document is allowed to unmount. */
  finishGesture(): void { const active = !!this.drag || !!this.cameraDrag; this.endDrag(); this.endCameraOrbit(); if (active) this.transform.detach() }
  cancelGesture(): void {
    if (this.cameraDrag) {
      this.cameraPreview = this.cameraDrag.before; this.cameraDrag = undefined
      this.transform.reset(); this.callbacks.gesture(false)
      if (this.state) this.update(this.state)
      this.invalidate(); return
    }
    if (!this.drag) return
    const before = this.drag
    this.transform.reset(); this.drag = undefined; this.callbacks.gesture(false)
    const object = this.graph.objects.get(before.id)
    if (object) { object.position.fromArray(evaluateDirectorObjectPosition(before.before, this.state?.frame ?? 0)); object.quaternion.fromArray(before.before.quaternion); object.scale.fromArray(before.before.scale) }
    this.orbit.enabled = this.state?.view === 'editor' && !this.state.disabled && !this.lost
    if (this.state && this.pendingTextureSet) this.update(this.state)
    this.invalidate()
  }
  focus(id?: string): void {
    if (this.closed || this.drag) return
    const box = new THREE.Box3()
    const selected = id ? this.graph.objects.get(id) : undefined
    if (selected) box.setFromObject(selected)
    else for (const object of this.graph.objects.values()) if (object.visible && object.userData.kind !== 'floor') box.union(new THREE.Box3().setFromObject(object))
    const center = box.isEmpty() ? new THREE.Vector3(0, 1, 0) : box.getCenter(new THREE.Vector3())
    const diameter = box.isEmpty() ? 5 : Math.max(0.5, box.getSize(new THREE.Vector3()).length())
    const direction = this.editorCamera.position.clone().sub(this.orbit.target).normalize()
    if (!direction.lengthSq()) direction.set(1, 0.5, 1).normalize()
    this.orbit.target.copy(center); this.editorCamera.position.copy(center).addScaledVector(direction, Math.min(2200, diameter * 1.45 + 1))
    this.orbit.update(); this.invalidate()
  }
  groundOffset(id: string): number {
    const object = this.graph.objects.get(id)
    if (!object) throw new Error('director_reference_missing')
    return -new THREE.Box3().setFromObject(object).min.y
  }
  objectCenter(id: string): DirectorVector3 {
    const object = this.graph.objects.get(id)
    if (!object) throw Object.assign(new Error('The selected object is unavailable.'), { code: 'director_reference_missing' })
    const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3())
    return [center.x, center.y, center.z]
  }
  placementPoint(): DirectorVector3 { return [this.orbit.target.x, 0, this.orbit.target.z] }
  /** Render the saved content passed by the document owner, not a later draft. */
  captureThumbnail(content: DirectorSceneContent, frame: number, width = 320): string {
    if (this.lost || this.closed || this.drag || this.cameraDrag || this.textureKey !== JSON.stringify(content.assetReferences.map((asset) => [asset.id, asset.contentId]))) throw new Error('director_preview_unavailable')
    const camera = directorActiveCamera(content), aspect = directorAspect(directorPreset(content).aspect), height = Math.round(width / aspect)
    if (content.assetReferences.some((asset) => !this.textureSet?.textures.has(asset.id))) throw new Error('director_preview_unavailable')
    const target = new THREE.WebGLRenderTarget(width, height)
    target.texture.colorSpace = THREE.SRGBColorSpace
    const prior = this.renderer.getRenderTarget()
    try {
      this.graph.update(content, this.textureSet?.textures); this.graph.sampleObjects(content, frame)
      const pose = directorCurrentPose(content, frame)
      this.graph.setCamera(pose, camera.sensorWidthMm, pose.aspectRatio ?? aspect)
      this.helpers.visible = false; this.renderer.setRenderTarget(target)
      drawDirectorComposition(this.renderer, this.graph, { x: 0, y: 0, width, height }, pose.aspectRatio ?? aspect)
      const pixels = new Uint8Array(width * height * 4)
      this.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
      flipDirectorPixelRows(pixels, width, height)
      const image = document.createElement('canvas'); image.width = width; image.height = height
      const context = image.getContext('2d')!
      context.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0)
      return image.toDataURL('image/png')
    } finally {
      this.renderer.setRenderTarget(prior); target.dispose()
      if (this.state) { this.graph.update(this.state.content, this.textureSet?.textures); this.update(this.state) }
      this.invalidate()
    }
  }
  captureView(): DirectorViewPose {
    this.editorCamera.updateMatrixWorld(true)
    return { position: [this.editorCamera.position.x, this.editorCamera.position.y, this.editorCamera.position.z], quaternion: [this.editorCamera.quaternion.x, this.editorCamera.quaternion.y, this.editorCamera.quaternion.z, this.editorCamera.quaternion.w], target: [this.orbit.target.x, this.orbit.target.y, this.orbit.target.z] }
  }
  dispose(loseContext = true): void {
    if (this.closed) return
    this.closed = true; this.textureEpoch += 1; this.textureAbort?.abort()
    if (this.raf !== undefined) cancelAnimationFrame(this.raf)
    this.observer.disconnect()
    this.canvas.removeEventListener('pointerdown', this.pointerDown); this.canvas.removeEventListener('pointerup', this.pointerUp); this.canvas.removeEventListener('pointercancel', this.pointerCancel)
    this.canvas.removeEventListener('webglcontextlost', this.contextLost); this.canvas.removeEventListener('webglcontextrestored', this.contextRestored)
    this.orbit.removeEventListener('change', this.invalidate); this.transform.removeEventListener('change', this.changeGizmo)
    this.transform.removeEventListener('mouseDown', this.beginDrag); this.transform.removeEventListener('mouseUp', this.endDrag)
    this.cameraOrbit.removeEventListener('start', this.beginCameraOrbit); this.cameraOrbit.removeEventListener('change', this.changeCameraOrbit); this.cameraOrbit.removeEventListener('end', this.endCameraOrbit)
    this.cameraOrbit.dispose(); this.cameraBody.geometry.dispose(); this.cameraBody.material.dispose()
    this.orbit.dispose(); this.transform.dispose(); this.cameraHelper.dispose(); this.grid.dispose(); this.axes.dispose()
    this.selection.geometry.dispose(); (this.selection.material as THREE.Material).dispose()
    this.actorPath.geometry.dispose(); this.actorPath.material.dispose()
    this.path.geometry.dispose(); this.path.material.dispose(); this.helpers.removeFromParent()
    this.transform.detach(); this.graph.dispose(); this.textureSet?.dispose(); this.pendingTextureSet?.dispose(); this.renderer.dispose(); if (loseContext) this.renderer.forceContextLoss()
  }
  private readonly invalidate = (): void => {
    if (this.closed || this.lost || this.raf !== undefined) return
    this.raf = requestAnimationFrame(() => { this.raf = undefined; try { this.render() } catch (error) { this.callbacks.error(error) } })
  }
  private readonly resize = (): void => {
    if (this.closed) return
    const rect = this.canvas.getBoundingClientRect()
    this.width = Math.max(1, Math.floor(rect.width)); this.height = Math.max(1, Math.floor(rect.height))
    this.editorCamera.aspect = this.width / this.height; this.editorCamera.updateProjectionMatrix()
    this.renderer.setSize(this.width, this.height, false); this.invalidate()
  }
  private render(): void {
    const state = this.state
    if (!state || this.closed || this.lost) return
    const camera = directorActiveCamera(state.content), aspect = directorAspect(directorPreset(state.content).aspect)
    const pose = this.cameraPreview ?? directorCurrentPose(state.content, state.frame), compositionAspect = pose.aspectRatio ?? aspect
    if (!this.drag) this.graph.sampleObjects(state.content, state.frame)
    this.graph.setCamera(pose, camera.sensorWidthMm, compositionAspect)
    this.cameraBody.position.fromArray(pose.position); this.cameraBody.quaternion.fromArray(pose.quaternion)
    this.cameraHelper.update()
    const selected = state.selectedId ? this.graph.objects.get(state.selectedId) : undefined
    this.selection.visible = !!selected?.visible && state.helpers
    if (selected) this.bounds.setFromObject(selected)
    this.grid.visible = this.axes.visible = state.helpers
    this.cameraHelper.visible = state.helpers && state.selectedId === camera.id
    this.path.visible = true; this.cameraBody.visible = true
    this.helpers.visible = state.view === 'editor'
    this.renderer.setScissorTest(false); this.renderer.setViewport(0, 0, this.width, this.height)
    this.renderer.setClearColor('#11151b', 1); this.renderer.clear()
    if (state.view === 'camera') {
      const rect = fitDirectorViewport(this.width, this.height, aspect)
      drawDirectorComposition(this.renderer, this.graph, rect, compositionAspect)
    } else {
      this.draw({ x: 0, y: 0, width: this.width, height: this.height }, this.editorCamera)
      // A small clean camera preview shares the context and current source frame.
      if (state.preview !== false && this.width >= 320 && this.height >= 240) {
        const width = Math.min(240, this.width * 0.34), height = Math.min(width / aspect, this.height * 0.42)
        this.helpers.visible = false
        drawDirectorComposition(this.renderer, this.graph, { x: this.width - height * aspect - 12, y: 12, width: height * aspect, height }, compositionAspect)
      }
    }
    this.renderer.setScissorTest(false)
    this.helpers.visible = state.view === 'editor'
  }
  private draw(rect: DirectorViewportRect, camera: THREE.Camera): void {
    this.renderer.setViewport(rect.x, rect.y, rect.width, rect.height)
    this.renderer.setScissor(rect.x, rect.y, rect.width, rect.height); this.renderer.setScissorTest(true)
    this.renderer.clearDepth(); this.renderer.render(this.graph.scene, camera)
  }
  private readonly beginDrag = (): void => {
    const state = this.state, id = state?.selectedId, before = state?.content.objects.find((object) => object.id === id)
    if (state && id === directorActiveCamera(state.content).id && !state.disabled) {
      this.cameraDrag = { before: directorCurrentPose(state.content, state.frame), kind: 'gizmo' }; if (this.down) this.down.consumed = true
      this.orbit.enabled = false; this.callbacks.gesture(true); return
    }
    if (!state || !id || !before || before.locked || state.disabled) return
    this.drag = { id, before }; if (this.down) this.down.consumed = true
    this.orbit.enabled = false; this.callbacks.gesture(true)
  }
  private readonly endDrag = (): void => {
    if (this.cameraDrag?.kind === 'gizmo') { this.commitCameraGesture(); return }
    const drag = this.drag
    if (!drag) return
    this.drag = undefined
    const object = this.graph.objects.get(drag.id)
    try {
      if (object) {
        const q = object.quaternion.clone().normalize()
        const patch: DirectorTransformPatch = { position: [object.position.x, object.position.y, object.position.z], quaternion: [q.x, q.y, q.z, q.w], scale: [object.scale.x, object.scale.y, object.scale.z] }
        if (JSON.stringify(patch) !== JSON.stringify({ position: evaluateDirectorObjectPosition(drag.before, this.state?.frame ?? 0), quaternion: drag.before.quaternion, scale: drag.before.scale })) this.callbacks.transform(drag.id, drag.before, patch)
      }
    } catch (error) {
      if (this.state) { this.transform.detach(); this.graph.update(this.state.content, this.textureSet?.textures); this.update(this.state) }
      this.callbacks.error(error)
    } finally {
      this.orbit.enabled = this.state?.view === 'editor' && !this.state.disabled && !this.lost
      this.callbacks.gesture(false)
      if (this.state && this.pendingTextureSet) this.update(this.state)
      this.invalidate()
    }
  }
  private readonly pointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    this.canvas.focus({ preventScroll: true })
    this.down = { x: event.clientX, y: event.clientY, consumed: !!this.drag }
  }
  private readonly pointerUp = (event: PointerEvent): void => {
    const down = this.down, state = this.state; this.down = undefined
    if (!down || down.consumed || !state || state.disabled || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return
    const bounds = this.canvas.getBoundingClientRect(), aspect = directorAspect(directorPreset(state.content).aspect)
    let rect = state.view === 'camera' ? fitDirectorViewport(bounds.width, bounds.height, aspect) : { x: 0, y: 0, width: bounds.width, height: bounds.height }
    if (state.view === 'camera') {
      const pose = evaluateDirectorCamera(directorActiveCamera(state.content), state.frame, state.content)
      const inner = directorCompositionRect(rect.width, rect.height, pose.aspectRatio ?? aspect)
      rect = { ...inner, x: rect.x + inner.x, y: rect.y + inner.y }
    }
    const x = event.clientX - bounds.left - rect.x, y = event.clientY - bounds.top - rect.y
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return
    this.raycaster.setFromCamera(new THREE.Vector2(x / rect.width * 2 - 1, -(y / rect.height) * 2 + 1), state.view === 'camera' ? this.graph.camera : this.editorCamera)
    if (state.view === 'camera') return
    const hit = this.raycaster.intersectObjects([this.cameraBody, ...this.graph.objects.values()].filter((object) => object.visible), true)[0]
    this.callbacks.select(hit?.object.userData.directorCameraId ?? (hit && typeof hit.object.userData.directorObjectId === 'string' ? hit.object.userData.directorObjectId : undefined))
  }
  private readonly changeGizmo = (): void => {
    if (this.cameraDrag?.kind === 'gizmo') {
      const pose = this.cameraDrag.before, position: DirectorVector3 = [this.cameraBody.position.x, this.cameraBody.position.y, this.cameraBody.position.z]
      this.cameraPreview = { ...pose, position, quaternion: this.state && directorActiveCamera(this.state.content).orientation === 'target' ? directorLookAt(position, pose.target) : pose.quaternion }
    }
    this.invalidate()
  }
  private readonly beginCameraOrbit = (): void => {
    if (!this.state || !this.cameraOrbit.enabled) return
    this.cameraDrag = { before: directorCurrentPose(this.state.content, this.state.frame), kind: 'preview' }
    this.callbacks.gesture(true); if (this.down) this.down.consumed = true
  }
  private readonly changeCameraOrbit = (): void => {
    if (this.syncingCamera || !this.cameraDrag || this.cameraDrag.kind !== 'preview') return
    const camera = this.graph.camera, target = this.cameraOrbit.target
    const position: DirectorVector3 = [camera.position.x, camera.position.y, camera.position.z], look: DirectorVector3 = [target.x, target.y, target.z]
    this.cameraPreview = { ...this.cameraDrag.before, position, target: look, quaternion: directorLookAt(position, look) }
    this.invalidate()
  }
  private readonly endCameraOrbit = (): void => { if (this.cameraDrag?.kind === 'preview') this.commitCameraGesture() }
  private commitCameraGesture(): void {
    const drag = this.cameraDrag, pose = this.cameraPreview
    if (!drag) return
    this.cameraDrag = undefined
    try { if (pose && JSON.stringify(pose) !== JSON.stringify(drag.before)) this.callbacks.cameraTransform?.(pose) }
    catch (error) { this.callbacks.error(error) }
    finally {
      this.cameraPreview = undefined; this.callbacks.gesture(false)
      if (this.state) this.update(this.state)
      this.invalidate()
    }
  }
  private readonly pointerCancel = (): void => { this.down = undefined; this.cancelGesture() }
  private readonly contextLost = (event: Event): void => {
    event.preventDefault(); this.cancelGesture(); this.lost = true; this.orbit.enabled = this.transform.enabled = false
    this.callbacks.error(Object.assign(new Error('The WebGL context was lost. Scene data is preserved.'), { code: 'director_render_context_lost' }))
  }
  private readonly contextRestored = (): void => { this.lost = false; if (this.state) this.update(this.state) }
  private syncTextures(content: DirectorSceneContent): void {
    const key = JSON.stringify(content.assetReferences.map((asset) => [asset.id, asset.contentId]))
    if (key === this.textureKey) return
    this.textureKey = key; const epoch = ++this.textureEpoch
    // A completed but not-yet-attached set belongs to the previous document.
    this.pendingTextureSet?.dispose(); this.pendingTextureSet = undefined
    this.textureAbort?.abort(); const controller = new AbortController(); this.textureAbort = controller
    void loadDirectorTextures(content.assetReferences, async (asset) => {
      controller.signal.throwIfAborted()
      const original = await this.callbacks.readTexture(asset)
      controller.signal.throwIfAborted()
      return original
    }, 'data').then((textures) => {
      if (this.closed || epoch !== this.textureEpoch || controller.signal.aborted) { textures.dispose(); return }
      // update() attaches the new maps before releasing the previous GPU set.
      // During a transform it keeps the set pending; finishing OR cancelling the
      // gesture applies it, even when neither action changes the document.
      this.pendingTextureSet?.dispose()
      this.pendingTextureSet = textures
      if (this.state) this.update(this.state)
      this.invalidate()
    }).catch((error) => {
      if (!this.closed && epoch === this.textureEpoch && !controller.signal.aborted) {
        this.callbacks.error(Object.assign(new Error('The scene texture could not be loaded.'), { code: 'director_texture_pipeline_failed', cause: error }))
      }
    })
  }
}
