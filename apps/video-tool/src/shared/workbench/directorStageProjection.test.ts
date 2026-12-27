import { describe, expect, it } from 'vitest'
import { freezeDirectorRender, parseDirectorRenderSnapshot } from '../../main/workbench/director/DirectorSnapshots'
import { createDirectorSceneContent } from './directorDefaults'
import { changeDirectorObject, duplicateDirectorObject } from './directorEdits'
import { directorExportSourceFrame, directorSubtract, evaluateDirectorCamera, evaluateDirectorExportFrame, evaluateDirectorObjectPosition } from './directorMath'
import { stagePath, travelWithActor } from './directorStageEdits'
import { parseDirectorSceneContent } from './directorValidation'

function twoPeople() {
  let count = 0
  const base = createDirectorSceneContent('Rehearsal', () => 'id-' + ++count)
  const id = base.objects.find(object => object.actor)!.id
  const locked = changeDirectorObject(duplicateDirectorObject(base, id, 'second'), 'second', { locked: true })
  return { id, locked, scene: travelWithActor(stagePath(locked, id, 'arc'), id, 0, true) }
}

describe('Director stage authoring and frozen projection', () => {
  it.each([24, 30] as const)('preserves the moving composition at %i fps in a portrait export', fps => {
    const { scene, id, locked } = twoPeople()
    const snapshot = freezeDirectorRender({ id: 'scene', revision: 1, content: scene, createdAt: '', updatedAt: '' }, {
      operationId: 'render', sceneId: 'scene', expectedRevision: 1, shotId: scene.activeShotId,
      kind: 'video', spec: { resolution: '720p', aspect: '9:16', fps },
    })
    expect(snapshot).toMatchObject({ frameCount: fps * 5, width: 720, height: 1280 })
    const frozen = parseDirectorRenderSnapshot(JSON.parse(JSON.stringify(snapshot)))
    expect(frozen.scene.objects.find(obj => obj.id === 'second')).toEqual(locked.objects.at(-1))
    const moving = scene.objects.find(obj => obj.id === id)!
    for (const index of [0, Math.floor(snapshot.frameCount / 2), snapshot.frameCount - 1]) {
      const frame = directorExportSourceFrame(frozen, index)
      const preview = evaluateDirectorCamera(scene.cameras[0]!, frame, scene, 9 / 16)
      expect(evaluateDirectorExportFrame(frozen, index)).toEqual(preview)
      const position = evaluateDirectorObjectPosition(moving, frame)
      const delta = directorSubtract(preview.position, position)
      delta.forEach((coordinate, axis) => expect(coordinate).toBeCloseTo([6, 3.2, 6][axis]!))
      expect(preview.target).toEqual([position[0], .95, position[2]])
    }
  })

  it('round-trips a drawn path and forbids editing a locked performer', () => {
    const { scene, id } = twoPeople()
    const changed = stagePath(scene, id, [[0, 0, 0], [1, 0, 2], [-2, 0, 2]])
    const reread = parseDirectorSceneContent(JSON.parse(JSON.stringify(changed)))
    expect(reread).toEqual(changed)
    expect(evaluateDirectorObjectPosition(reread.objects.find(o => o.id === id)!, 119)).toEqual([-2, 0, 2])
    expect(() => stagePath(scene, 'second', 'line')).toThrow()
    expect(() => parseDirectorSceneContent({ ...scene, stage: { ...scene.stage, version: 999 } })).toThrow()
    expect(() => parseDirectorSceneContent({ ...scene, stage: undefined })).toThrow()
  })
})
