import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDirectorObject, createDirectorSceneContent } from '../../../../../shared/workbench/directorDefaults'
import type { DirectorAssetReference } from '../../../../../shared/workbench/director'
import { DirectorEditorViewport, type DirectorViewportState } from './DirectorEditorViewport'
import { loadDirectorTextures } from './DirectorTextures'

// Keep the real scene graph/materials and viewport lifecycle. Only GPU/DOM and
// texture decoding are replaced; these tests never launch Electron.
vi.mock('./DirectorTextures', () => ({ loadDirectorTextures: vi.fn() }))
vi.mock('./DirectorThreeScene', async (original) => ({
  ...await original<typeof import('./DirectorThreeScene')>(),
  createDirectorWebGLRenderer: () => ({ setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {} }),
}))
vi.mock('three/addons/controls/OrbitControls.js', () => ({ OrbitControls: class extends THREE.EventDispatcher {
  target = new THREE.Vector3()
  mouseButtons = { LEFT: THREE.MOUSE.ROTATE }
  update() {}
  dispose() {}
} }))
vi.mock('three/addons/controls/TransformControls.js', () => ({ TransformControls: class extends THREE.EventDispatcher {
  object: THREE.Object3D | undefined
  setSize() {}
  setMode() {}
  setSpace() {}
  getHelper() { return new THREE.Group() }
  attach(object: THREE.Object3D) { this.object = object }
  detach() { this.object = undefined }
  reset() {}
  dispose() {}
} }))

const active: DirectorEditorViewport[] = []
beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.mocked(loadDirectorTextures).mockReset()
})
afterEach(() => { for (const viewport of active.splice(0)) viewport.dispose(); vi.unstubAllGlobals() })
function textureSet(id: string) {
  const texture = new THREE.Texture(), dispose = vi.fn(() => texture.dispose())
  return { textures: new Map([[id, texture]]), dispose, texture }
}
function pendingTextures() {
  let resolve!: (value: Awaited<ReturnType<typeof loadDirectorTextures>>) => void
  const promise = new Promise<Awaited<ReturnType<typeof loadDirectorTextures>>>((done) => { resolve = done })
  vi.mocked(loadDirectorTextures).mockReturnValueOnce(promise)
  return { resolve }
}
const settled = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }
function fixture() {
  let id = 0
  const asset: DirectorAssetReference = { id: 'texture', name: 'Texture', contentId: `${'a'.repeat(64)}.png`, sha256: 'a'.repeat(64), mimeType: 'image/png', sizeBytes: 100 }
  const content = { ...createDirectorSceneContent('Scene', () => `entity-${++id}`), assetReferences: [asset], objects: [{ ...createDirectorObject('image_plane', 'picture'), textureAssetId: asset.id }] }
  const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ width: 800, height: 600 }), focus() {} }) as unknown as HTMLCanvasElement
  const transform = vi.fn(), error = vi.fn(), cameraTransform = vi.fn()
  const viewport = new DirectorEditorViewport(canvas, { readTexture: vi.fn(), select: vi.fn(), transform, cameraTransform, gesture: vi.fn(), error })
  active.push(viewport)
  const state: DirectorViewportState = { content, frame: 0, selectedId: 'picture', view: 'editor', mode: 'translate', snap: false, helpers: true, disabled: false }
  const material = () => {
    let found: THREE.MeshBasicMaterial | undefined
    viewport.graph.objects.get('picture')!.traverse((child) => { if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshBasicMaterial) found = child.material })
    return found!
  }
  const begin = () => viewport.transform.dispatchEvent({ type: 'mouseDown', mode: 'translate' })
  return { viewport, state, material, begin, transform, error, cameraTransform }
}

describe('director viewport texture completion during editing (T42/T44 AC53/AC55)', () => {
  it('seeks an animated object before a gizmo edit and does not submit a no-op gesture at an interpolated frame', () => {
    pendingTextures(); const f = fixture()
    const content = { ...f.state.content, objects: f.state.content.objects.map((object) => ({ ...object, positionKeys: [{ frame: 0, position: [0, 0, 0] as const }, { frame: 100, position: [4, 0, 0] as const }] })) }
    f.viewport.update({ ...f.state, content, frame: 50 })
    expect(f.viewport.graph.objects.get('picture')!.position.toArray()).toEqual([2, 0, 0])
    f.begin(); f.viewport.finishGesture()
    expect(f.transform).not.toHaveBeenCalled()
    f.begin(); f.viewport.graph.objects.get('picture')!.position.set(8, 0, 0); f.viewport.cancelGesture()
    expect(f.viewport.graph.objects.get('picture')!.position.toArray()).toEqual([2, 0, 0])
    expect(f.transform).not.toHaveBeenCalled()
  })
  it('applies a decoded texture without requiring another document edit', async () => {
    const pending = pendingTextures(), f = fixture(), textures = textureSet('texture')
    f.viewport.update(f.state); pending.resolve(textures); await settled()
    expect(f.material().map).toBe(textures.texture)
    expect(f.error).not.toHaveBeenCalled()
  })
  it.each(['finish', 'cancel'] as const)('applies a texture arriving during a gesture after %s even with no transform change', async (action) => {
    const pending = pendingTextures(), f = fixture(), textures = textureSet('texture')
    f.viewport.update(f.state); f.begin(); pending.resolve(textures); await settled()
    expect(f.material().map).toBeNull()
    if (action === 'finish') f.viewport.finishGesture(); else f.viewport.cancelGesture()
    expect(f.material().map).toBe(textures.texture)
    expect(f.transform).not.toHaveBeenCalled()
    expect(textures.dispose).not.toHaveBeenCalled()
    expect(f.error).not.toHaveBeenCalled()
  })
  it('retains the old texture until the replacement is attached after a gesture', async () => {
    const first = pendingTextures(), f = fixture(), old = textureSet('texture')
    f.viewport.update(f.state); first.resolve(old); await settled()
    const next = pendingTextures(), replacement = textureSet('texture')
    const asset = f.state.content.assetReferences[0]!
    f.viewport.update({ ...f.state, content: { ...f.state.content, assetReferences: [{ ...asset, contentId: `${'b'.repeat(64)}.png`, sha256: 'b'.repeat(64) }] } })
    f.begin(); next.resolve(replacement); await settled()
    expect(f.material().map).toBe(old.texture)
    expect(old.dispose).not.toHaveBeenCalled()
    old.dispose.mockImplementation(() => { expect(f.material().map).toBe(replacement.texture); old.texture.dispose() })
    f.viewport.finishGesture()
    expect(f.material().map).toBe(replacement.texture)
    expect(old.dispose).toHaveBeenCalledOnce()
    expect(f.error).not.toHaveBeenCalled()
  })
  it('disposes a superseded pending set and only attaches the latest scene texture', async () => {
    const first = pendingTextures(), f = fixture(), stale = textureSet('texture')
    f.viewport.update(f.state); f.begin(); first.resolve(stale); await settled()
    const next = pendingTextures(), latest = textureSet('texture'), asset = f.state.content.assetReferences[0]!
    f.viewport.update({ ...f.state, content: { ...f.state.content, assetReferences: [{ ...asset, contentId: `${'c'.repeat(64)}.png`, sha256: 'c'.repeat(64) }] } })
    expect(stale.dispose).toHaveBeenCalledOnce()
    next.resolve(latest); await settled(); f.viewport.cancelGesture()
    expect(f.material().map).toBe(latest.texture)
    expect(stale.dispose).toHaveBeenCalledOnce()
    expect(latest.dispose).not.toHaveBeenCalled()
  })
  it('releases decoded resources if the viewport closes before completion', async () => {
    const pending = pendingTextures(), f = fixture(), textures = textureSet('texture')
    f.viewport.update(f.state); f.begin(); f.viewport.dispose()
    pending.resolve(textures); await settled()
    expect(textures.dispose).toHaveBeenCalledOnce()
    expect(f.viewport.graph.objects.size).toBe(0)
    expect(f.error).not.toHaveBeenCalled()
  })
})

describe('direct camera gestures', () => {
  it('selects the real camera proxy and commits exactly once on release', () => {
    pendingTextures(); const f = fixture(), camera = f.state.content.cameras[0]!
    f.viewport.update({ ...f.state, selectedId: camera.id })
    const proxy = f.viewport.transform.object!
    expect(proxy.userData.directorCameraId).toBe(camera.id)
    f.begin(); proxy.position.x += 2
    f.viewport.transform.dispatchEvent({ type: 'change' })
    expect(f.cameraTransform).not.toHaveBeenCalled()
    f.viewport.finishGesture()
    expect(f.cameraTransform).toHaveBeenCalledOnce()
    expect(f.cameraTransform.mock.calls[0]![0].position[0]).toBe(camera.keyframes[0]!.position[0] + 2)
    expect(f.transform).not.toHaveBeenCalled()
  })
  it('cancels a camera gesture without writing the draft', () => {
    pendingTextures(); const f = fixture(), camera = f.state.content.cameras[0]!
    f.viewport.update({ ...f.state, selectedId: camera.id })
    f.begin(); f.viewport.transform.object!.position.y += 3
    f.viewport.transform.dispatchEvent({ type: 'change' }); f.viewport.cancelGesture()
    expect(f.cameraTransform).not.toHaveBeenCalled()
    expect(f.viewport.transform.object!.position.toArray()).toEqual(camera.keyframes[0]!.position)
  })
  it('camera-preview orbit commits a camera pose while observation orbit does not', () => {
    pendingTextures(); const f = fixture()
    f.viewport.update({ ...f.state, view: 'camera' })
    f.viewport.cameraOrbit.dispatchEvent({ type: 'start' })
    f.viewport.graph.camera.position.x += 1
    f.viewport.cameraOrbit.dispatchEvent({ type: 'change' })
    expect(f.cameraTransform).not.toHaveBeenCalled()
    f.viewport.cameraOrbit.dispatchEvent({ type: 'end' })
    expect(f.cameraTransform).toHaveBeenCalledOnce()
    f.viewport.update({ ...f.state, view: 'editor' })
    f.viewport.orbit.dispatchEvent({ type: 'change' })
    expect(f.cameraTransform).toHaveBeenCalledOnce()
  })
})
