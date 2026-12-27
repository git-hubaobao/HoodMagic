import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createDirectorObject, createDirectorSceneContent } from '../../../../../shared/workbench/directorDefaults'
import { DIRECTOR_OBJECT_KINDS } from '../../../../../shared/workbench/director'
import { directorLookAt, evaluateDirectorCamera } from '../../../../../shared/workbench/directorMath'
import { createDirectorThreeObject, disposeDirectorObject } from './DirectorObjects'
import { DirectorThreeScene, drawDirectorComposition, flipDirectorPixelRows } from './DirectorThreeScene'

const content = () => { let id = 0; return createDirectorSceneContent('Scene', () => `id-${++id}`) }
describe('shared editor/export three-dimensional scene projection', () => {
  it('samples authored object positions at arbitrary frames on the same mesh without accumulating transforms', () => {
    const base = content(), graph = new DirectorThreeScene(), scene = { ...base, objects: [{ ...base.objects[2]!, positionKeys: [{ frame: 0, position: [0, 0, 0] as const }, { frame: 119, position: [4, 0, 0] as const }] }] }
    graph.update(scene)
    const object = graph.objects.get(scene.objects[0]!.id)!
    for (const frame of [119, 0, 59.5, 30, 59.5]) {
      graph.sampleObjects(scene, frame)
      expect(object.position.toArray()).toEqual([frame * 4 / 119, 0, 0])
      expect(graph.objects.get(scene.objects[0]!.id)).toBe(object)
    }
    expect(scene.objects[0]!.position).toEqual([0, 0, 0]); graph.dispose()
  })
  it('clears opaque black bars and draws the fitted frame with one fixed output rectangle', () => {
    const graph = new DirectorThreeScene(), renderer = { setScissorTest: vi.fn(), setViewport: vi.fn(), setScissor: vi.fn(), setClearColor: vi.fn(), clear: vi.fn(), render: vi.fn(), setSize: vi.fn() }
    drawDirectorComposition(renderer as unknown as THREE.WebGLRenderer, graph, { x: 10, y: 20, width: 1280, height: 720 }, 9 / 16)
    expect(renderer.setClearColor).toHaveBeenCalledWith('#000000', 1)
    expect(renderer.setViewport.mock.calls).toEqual([[10, 20, 1280, 720], [447.5, 20, 405, 720]])
    expect(renderer.setScissor.mock.calls).toEqual(renderer.setViewport.mock.calls)
    expect(renderer.clear.mock.invocationCallOrder[0]).toBeLessThan(renderer.render.mock.invocationCallOrder[0]!)
    expect(renderer.render).toHaveBeenCalledWith(graph.scene, graph.camera)
    expect(renderer.setSize).not.toHaveBeenCalled(); graph.dispose()
  })
  it.each(DIRECTOR_OBJECT_KINDS)('creates inert measured %s geometry without a loader or runtime script', (kind) => {
    const descriptor = createDirectorObject(kind, 'object'), texture = new THREE.Texture(), object = createDirectorThreeObject(descriptor, texture)
    expect(object.userData.directorObjectId).toBe('object')
    const bounds = new THREE.Box3().setFromObject(object), size = bounds.getSize(new THREE.Vector3())
    expect(size.x).toBeGreaterThan(0); expect(size.y).toBeGreaterThan(0)
    if (kind !== 'image_plane') expect(size.z).toBeGreaterThan(0)
    if (kind === 'person') expect(size.y).toBeCloseTo(1.8, 2)
    if (kind === 'chair') expect(size.y).toBeCloseTo(1, 2)
    const textureDispose = vi.spyOn(texture, 'dispose')
    disposeDirectorObject(object)
    expect(object.children).toHaveLength(0); expect(textureDispose).not.toHaveBeenCalled()
    texture.dispose()
  })
  it('reuses mesh geometry across transform edits and releases only removed object resources', () => {
    const scene = content(), graph = new DirectorThreeScene(); graph.update(scene)
    const person = graph.objects.get(scene.objects[2]!.id)!, mesh = person.getObjectByProperty('isMesh', true) as THREE.Mesh, dispose = vi.spyOn(mesh.geometry, 'dispose')
    graph.update({ ...scene, objects: scene.objects.map((object) => object.id === person.userData.directorObjectId ? { ...object, position: [2, 0, 1] } : object) })
    expect(graph.objects.get(scene.objects[2]!.id)).toBe(person); expect(person.position.toArray()).toEqual([2, 0, 1]); expect(dispose).not.toHaveBeenCalled()
    graph.update({ ...scene, objects: scene.objects.slice(0, 2) }); expect(dispose).toHaveBeenCalledOnce(); graph.dispose()
  })
  it('keeps camera pose independent from scene object transforms and does not export editor helpers', () => {
    const scene = content(), graph = new DirectorThreeScene(); graph.update(scene)
    const track = scene.cameras[0]!, pose = evaluateDirectorCamera(track, 60)
    graph.setCamera(pose, track.sensorWidthMm, 16 / 9)
    expect(graph.camera.position.toArray()).toEqual(pose.position); expect(graph.camera.quaternion.toArray()).toEqual(pose.quaternion)
    expect(graph.camera.quaternion.toArray()).toEqual(directorLookAt(pose.position, pose.target))
    expect(graph.scene.children.some((child) => child instanceof THREE.GridHelper || child instanceof THREE.CameraHelper || child instanceof THREE.AxesHelper)).toBe(false)
    graph.dispose(); expect(graph.objects.size).toBe(0)
  })
  it('uses actual depth-tested 3D transforms instead of overlap order in a two-dimensional scene', () => {
    const scene = content(), graph = new DirectorThreeScene(), a = { ...createDirectorObject('box', 'near'), position: [0, 0, 0] as const }, b = { ...createDirectorObject('box', 'far'), position: [0, 0, -3] as const }
    graph.update({ ...scene, objects: [b, a] })
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1))
    const hit = ray.intersectObjects([...graph.objects.values()], true)
    expect(hit[0]!.object.userData.directorObjectId).toBe('near'); graph.dispose()
  })
  it('flips bottom-up pixel rows in place for even and odd image heights using one row of scratch memory', () => {
    for (const height of [1, 2, 3, 4, 5]) {
      const value = new Uint8Array(height * 8)
      for (let y = 0; y < height; y += 1) value.fill(y + 1, y * 8, (y + 1) * 8)
      expect(flipDirectorPixelRows(value, 2, height)).toBe(value)
      for (let y = 0; y < height; y += 1) expect([...value.subarray(y * 8, (y + 1) * 8)]).toEqual(new Array(8).fill(height - y))
    }
    expect(() => flipDirectorPixelRows(new Uint8Array(2), 2, 2)).toThrow()
  })
})
