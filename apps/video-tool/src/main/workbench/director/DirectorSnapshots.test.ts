import { describe, expect, it } from 'vitest'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import type { DirectorExportRequest, DirectorScene } from '../../../shared/workbench/director'
import { freezeDirectorRender, parseDirectorRenderSnapshot } from './DirectorSnapshots'

function fixture() {
  let id = 0
  const scene: DirectorScene = { id: 'scene-A', revision: 7, content: createDirectorSceneContent('Original scene', () => `id-${++id}`), createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z' }
  const request: DirectorExportRequest = { operationId: 'export-A', sceneId: scene.id, expectedRevision: 7, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'video' }
  return { scene, request }
}
describe('immutable director export snapshots', () => {
  it('copies all source values and preserves the exact hash after serialization and later scene edits', () => {
    const f = fixture(), snapshot = freezeDirectorRender(f.scene, f.request), before = JSON.stringify(snapshot)
    const later = { ...f.scene, revision: 8, content: { ...f.scene.content, title: 'Later edits', objects: [] } }
    expect(JSON.stringify(snapshot)).toBe(before); expect(snapshot.scene.objects).not.toBe(f.scene.content.objects)
    expect(parseDirectorRenderSnapshot(JSON.parse(before))).toEqual(snapshot)
    expect(freezeDirectorRender(later, { ...f.request, expectedRevision: 8 }).sceneHash).not.toBe(snapshot.sceneHash)
  })
  it.each(['sceneHash', 'cameraId', 'firstFrame', 'lastFrame', 'width', 'height', 'frameCount'])('rejects altered snapshot field %s instead of silently repairing provenance', (field) => {
    const f = fixture(), snapshot = freezeDirectorRender(f.scene, f.request)
    expect(() => parseDirectorRenderSnapshot({ ...snapshot, [field]: typeof snapshot[field as keyof typeof snapshot] === 'number' ? 9999 : 'altered' })).toThrow()
  })
  it('rejects deleted scenes, changed source revisions, and still frames outside the requested shot', () => {
    const f = fixture()
    expect(() => freezeDirectorRender({ ...f.scene, deletedAt: '2026-09-30T00:00:00Z' }, f.request)).toThrow()
    expect(() => freezeDirectorRender(f.scene, { ...f.request, expectedRevision: 6 })).toThrow()
    expect(() => freezeDirectorRender(f.scene, { ...f.request, kind: 'image', imageFrame: 120 })).toThrow('inside')
    expect(freezeDirectorRender(f.scene, { ...f.request, kind: 'image', imageFrame: 119 })).toMatchObject({ kind: 'image', imageFrame: 119, frameCount: 1 })
  })
})
