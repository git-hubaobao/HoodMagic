import { isValidElement, type ReactNode, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { DirectorSceneContent } from '../../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../../shared/workbench/directorDefaults'
import { evaluateDirectorCamera, evaluateDirectorObjectPosition } from '../../../../shared/workbench/directorMath'
import { DirectorCameraInspector, DirectorObjectInspector } from './DirectorInspector'

// Exercise the actual inspector controls and captured callbacks with real domain
// mutations; no synthetic replacement of the UI handlers or validation paths.
function elements(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements)
  if (!isValidElement<Record<string, unknown>>(tree)) return []
  return [tree, ...elements(tree.props.children as ReactNode)]
}
function control(tree: ReactNode, label: string) {
  const found = elements(tree).find((element) => element.props['aria-label'] === label || element.props.label === label)
  if (!found) throw new Error(`Missing authored control: ${label}`)
  return found.props
}
function fixture() {
  let id = 0, frame = 0, scene = createDirectorSceneContent('Motion UI', () => `ui-${++id}`)
  const objectId = scene.objects[2]!.id
  const editing = () => ({ content: scene, language: 'en' as const, disabled: false, edit: (update: (value: DirectorSceneContent) => DirectorSceneContent) => { scene = update(scene) }, act: (action: () => void) => { action(); return true } })
  return {
    scene: () => scene, objectId, seek: (value: number) => { frame = value },
    camera: () => DirectorCameraInspector({ ...editing(), frame, onUseView: vi.fn(), onTargetObject: vi.fn(), onSeek: vi.fn() }),
    object: () => DirectorObjectInspector({ ...editing(), object: scene.objects.find((object) => object.id === objectId), frame, onSeek: (value) => { frame = value }, onFocus: vi.fn(), onDuplicate: vi.fn(), onDelete: vi.fn(), onGround: vi.fn(), onSnap: vi.fn(), onChooseTexture: vi.fn() }),
  }
}
const click = (props: Record<string, unknown>) => (props.onClick as () => void)()
const change = (props: Record<string, unknown>, value: string) => (props.onChange as (event: { target: { value: string } }) => void)({ target: { value } })
const commit = (props: Record<string, unknown>, value: unknown) => (props.onCommit as (value: unknown) => void)(value)

describe('director motion inspector authoring callbacks', () => {
  it('authors an object trajectory through its actual add-key and position controls', () => {
    const f = fixture()
    const add = () => elements(f.object()).find((element) => Array.isArray(element.props.children) && element.props.children[0] === 'Record object position')!
    click(add().props)
    f.seek(119); click(add().props)
    commit(control(f.object(), 'Position · meters'), [4, 0, 0])
    expect(evaluateDirectorObjectPosition(f.scene().objects[2]!, 59.5)).toEqual([2, 0, 0])
    click(control(f.object(), 'Delete position frame 119'))
    expect(f.scene().objects[2]!.positionKeys).toHaveLength(1)
    click(control(f.object(), 'Delete position frame 0'))
    expect(f.scene().objects[2]!.positionKeys).toBeUndefined()
  })
  it('binds, offsets and unbinds the selected camera without silently editing target-coordinate fields', () => {
    const f = fixture()
    change(control(f.camera(), 'Follow object'), f.objectId)
    commit(control(f.camera(), 'Follow offset · world meters'), [0, 1, 0])
    expect(control(f.camera(), 'Target point · meters').disabled).toBe(true)
    expect(control(f.camera(), 'Look at scene object').disabled).toBe(true)
    expect(evaluateDirectorCamera(f.scene().cameras[0]!, 0, f.scene()).target).toEqual([0, 1, 0])
    change(control(f.camera(), 'Follow object'), '')
    expect(f.scene().cameras[0]!.targetObjectId).toBeUndefined()
    expect(control(f.camera(), 'Target point · meters').disabled).toBe(false)
  })
  it('writes portrait and square aspect keyframes without changing the export raster preset', () => {
    const f = fixture(), original = f.scene().exportPreset
    click(control(f.camera(), 'Composition keyframe 9:16'))
    f.seek(119); click(control(f.camera(), 'Composition keyframe 1:1'))
    expect(f.scene().cameras[0]!.keyframes.map((key) => key.aspectRatio)).toEqual([9 / 16, 1])
    expect(f.scene().exportPreset).toBe(original)
    commit(control(f.camera(), 'Frame composition · aspect ratio'), 1.5)
    expect(evaluateDirectorCamera(f.scene().cameras[0]!, 119, f.scene()).aspectRatio).toBe(1.5)
  })
})
