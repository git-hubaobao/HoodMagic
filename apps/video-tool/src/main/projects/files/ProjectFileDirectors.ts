import { randomUUID } from 'node:crypto'
import type { DirectorSceneContent } from '../../../shared/workbench/director'
import type { CreativeArchiveLibrary } from '../../creative/CreativeArchiveModel'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { copyDirectorSceneIdentities } from '../../workbench/director/DirectorSceneService'
import { freezeDirectorRender } from '../../workbench/director/DirectorSnapshots'
import { readDirectorProject, restoreDirectorProject, directorProjectSignature } from '../../workbench/director/SqliteDirectorProject'
import { check, inspectDirectors, parseDirectors, type DirectorBlob, type ProjectFileDirectors } from './ProjectFileDirectorValidation'

export type { ProjectFileDirectors }
export const directorSidecarPath = 'plugins/director.json'
export const privateDirectorSignature = directorProjectSignature
export const collectProjectFileDirectors = readDirectorProject

/** Bind the frozen source to the exact local library publication. Equal bytes
 * are not evidence that two exports have the same scene, shot or identity. */
export function validateProjectFileDirectors(value: unknown, originals: readonly DirectorBlob[] = [], library?: CreativeArchiveLibrary): ProjectFileDirectors {
  const result = value === undefined ? inspectDirectors([], []) : parseDirectors(value)
  const blobs = new Map(originals.map(b => [b.contentId, b]))
  check(blobs.size === originals.length)
  for (const ref of result.originals) {
    const b = blobs.get(ref.contentId)
    check(b && b.sha256 === ref.sha256 && b.mimeType === ref.mimeType && b.sizeBytes === ref.sizeBytes)
  }
  const outputs = new Map(result.outputs.map(o => [o.exportId, o]))
  const placed = new Set(library?.placements.filter(p => p.origin === 'local' && !p.deletedAt).map(p => p.entryId))
  for (const entry of library?.entries ?? []) {
    if (entry.source.kind !== 'director_export') continue
    const output = outputs.get(entry.source.exportId)
    check(output && placed.has(entry.id) && entry.contentId === output.contentId && entry.contentKind === output.snapshot.kind &&
      (entry.width === undefined || entry.width === output.snapshot.width) && (entry.height === undefined || entry.height === output.snapshot.height))
    outputs.delete(entry.source.exportId)
  }
  check(!outputs.size)
  return result
}

/** Only document and export identities are shared with the project. All local
 * IDs use a scene namespace stable across versions, drafts and frozen renders. */
export function remapProjectFileDirectors(input: ProjectFileDirectors, remap: Record<string, string>): ProjectFileDirectors {
  const a = parseDirectors(structuredClone(input))
  const keys = [...a.scenes.map(d => d.scene.id), ...a.outputs.map(o => o.exportId)]
  const prior = new Set(keys), next = new Set<string>()
  for (const key of keys) {
    if (!Object.hasOwn(remap, key)) remap[key] = randomUUID()
    const id = remap[key]!
    check(id && !prior.has(id) && !next.has(id)); next.add(id)
  }
  const scenes = a.scenes.map(item => {
    const id = remap[item.scene.id]!, from = item.scene.derivedFrom
    function copy(content: DirectorSceneContent) {
      const result = copyDirectorSceneIdentities(content, id)
      // The native helper predates recoverable, unrecorded camera edits.
      if (!content.pendingCameraPose) return result
      const index = content.cameras.findIndex(c => c.id === content.pendingCameraPose!.cameraId)
      return { ...result, pendingCameraPose: { ...content.pendingCameraPose, cameraId: result.cameras[index]!.id } }
    }
    const versions = item.versions.map(v => ({ ...v, sceneId: id, content: copy(v.content) }))
    const recoveries = item.recoveries.map(r => {
      const clientId = randomUUID()
      return { ...r, id: `recovery-${workbenchFingerprint([id, clientId])}`, sceneId: id, clientId, content: copy(r.content) }
    })
    const scene = { ...item.scene, id, content: versions.at(-1)!.content,
      ...(from ? { derivedFrom: { ...from, sceneId: remap[from.sceneId]!, exportId: remap[from.exportId]! } } : {}) }
    return { ...item, scene, versions, recoveries }
  })
  const index = new Map(scenes.map(d => [d.scene.id, d]))
  const outputs = a.outputs.map(output => {
    const s = output.snapshot, id = remap[s.sceneId]!, doc = index.get(id)!
    const content = doc.versions[s.sceneRevision - 1]!.content
    const shotId = content.shots[s.scene.shots.findIndex(shot => shot.id === s.shotId)]!.id
    const snapshot = freezeDirectorRender({ id, revision: s.sceneRevision, content, createdAt: doc.scene.createdAt, updatedAt: output.createdAt }, {
      operationId: 'copy-frozen-director', sceneId: id, expectedRevision: s.sceneRevision, shotId, kind: s.kind, spec: s.spec,
      ...(s.imageFrame === undefined ? {} : { imageFrame: s.imageFrame }), ...(s.trajectory ? { trajectory: s.trajectory } : {}),
    })
    return { ...output, exportId: remap[output.exportId]!, snapshot }
  })
  return inspectDirectors(scenes, outputs)
}

/** Private staging domain only. Install the verified originals first. */
export async function restoreProjectFileDirectors(directory: string, input: ProjectFileDirectors, resume: boolean): Promise<void> {
  await restoreDirectorProject(directory, parseDirectors(structuredClone(input)), resume)
}
