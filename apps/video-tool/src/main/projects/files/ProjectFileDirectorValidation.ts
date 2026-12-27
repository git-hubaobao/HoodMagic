import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { DirectorRecovery, DirectorScene, DirectorSceneContent, DirectorScenePreview, DirectorSceneVersion } from '../../../shared/workbench/director'
import { directorIdentity, directorRevision, parseDirectorSceneContent, parseDirectorScenePreview } from '../../../shared/workbench/directorValidation'
import type { CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { parseDirectorRenderSnapshot } from '../../workbench/director/DirectorSnapshots'
import type { DirectorOutputRecord } from '../../workbench/director/DirectorStoreContracts'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'

export type DirectorBlob = Pick<CreativeArchivePayload['originals'][number], 'contentId' | 'sha256' | 'sizeBytes' | 'mimeType'>
export type DirectorDocument = {
  scene: DirectorScene
  versions: DirectorSceneVersion[]
  recoveries: DirectorRecovery[]
  preview?: DirectorScenePreview & { sceneRevision: number }
}
export type DirectorOutput = DirectorOutputRecord & { sizeBytes: number; thumbnail?: DirectorBlob }
export type ProjectFileDirectors = { version: 2; scenes: DirectorDocument[]; outputs: DirectorOutput[]; originals: DirectorBlob[] }

export function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Unsupported, pending or incomplete director project history.')
}
const exact = (v: unknown, keys: string[], optional: string[] = []) => isRecord(v) && hasExactKeys(v, keys, optional)
const time = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v
const compare = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1
const byId = (a: { id: string }, b: { id: string }) => compare(a.id, b.id)
const extensions = new Map([['image/png','png'], ['image/jpeg','jpg'], ['image/webp','webp'], ['video/mp4','mp4']])

/** Rebuild the dependency index from native data, never from the declared blobs.
 * A stale preview may survive a later save; keep its original revision binding. */
export function inspectDirectors(scenes: DirectorDocument[], outputs: DirectorOutput[]): ProjectFileDirectors {
  check(Array.isArray(scenes) && scenes.length <= 1000 && Array.isArray(outputs) && outputs.length <= 10000)
  const claimed = new Set<string>(), originals = new Map<string, DirectorBlob>()
  const documents = new Map<string, DirectorDocument>(), sources = new Map<string, DirectorOutput>()
  function claim(id: string) {
    check(!Object.hasOwn(Object.prototype, id) && !claimed.has(id))
    claimed.add(id)
  }
  function original({ contentId, sha256, sizeBytes, mimeType }: DirectorBlob) {
    check(typeof sha256 === 'string' && /^[a-f0-9]{64}$/u.test(sha256) && extensions.has(mimeType) &&
      contentId === `${sha256}.${extensions.get(mimeType)}` && Number.isSafeInteger(sizeBytes) && sizeBytes > 0 && sizeBytes <= PROJECT_CONTAINER_LIMITS.fileBytes)
    const blob = { contentId, sha256, sizeBytes, mimeType }
    check(!originals.has(contentId) || same(originals.get(contentId), blob))
    originals.set(contentId, blob)
  }
  function content(c: DirectorSceneContent) {
    check(same(parseDirectorSceneContent(c), c))
    for (const asset of c.assetReferences) { check(asset.name.length <= 120); original(asset) }
  }
  for (const item of scenes) {
    check(exact(item, ['scene','versions','recoveries'], ['preview']))
    const { scene, versions, recoveries, preview } = item
    check(exact(scene, ['id','revision','content','createdAt','updatedAt'], ['deletedAt','derivedFrom']) && time(scene.createdAt) && time(scene.updatedAt) &&
      (scene.deletedAt === undefined || time(scene.deletedAt)) && Array.isArray(versions) && versions.length === directorRevision(scene.revision) && versions.length > 0 && Array.isArray(recoveries))
    claim(directorIdentity(scene.id))
    for (const [index, v] of versions.entries()) {
      check(exact(v, ['sceneId','revision','content','savedAt']) && v.sceneId === scene.id && v.revision === index + 1 && time(v.savedAt))
      content(v.content)
    }
    check(same(scene.content, versions.at(-1)!.content))
    const clients = new Set<string>()
    for (const r of recoveries) {
      check(exact(r, ['id','sceneId','clientId','revision','baseRevision','content','createdAt','updatedAt']) && r.sceneId === scene.id &&
        directorRevision(r.revision) > 0 && directorRevision(r.baseRevision) <= scene.revision && time(r.createdAt) && time(r.updatedAt) &&
        !clients.has(directorIdentity(r.clientId)) && r.id === `recovery-${workbenchFingerprint([scene.id, r.clientId])}`)
      claim(r.id); clients.add(r.clientId); content(r.content)
    }
    if (preview !== undefined) {
      check(exact(preview, ['sceneRevision','frame','dataUrl']) && directorRevision(preview.sceneRevision) > 0 && preview.sceneRevision <= scene.revision)
      const { frame, dataUrl } = parseDirectorScenePreview({ frame: preview.frame, dataUrl: preview.dataUrl })
      check(frame < versions[preview.sceneRevision - 1]!.content.timeline.frameCount && dataUrl.startsWith('data:image/png;base64,iVBORw0KGgo'))
    }
    documents.set(scene.id, { ...item, recoveries: [...recoveries].sort(byId) })
  }
  for (const output of outputs) {
    check(exact(output, ['exportId','contentId','sizeBytes','snapshot','createdAt'], ['thumbnail']) && time(output.createdAt) &&
      typeof output.exportId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/u.test(output.exportId) && !output.exportId.includes('..'))
    claim(output.exportId)
    const snap = parseDirectorRenderSnapshot(output.snapshot)
    const version = documents.get(snap.sceneId)?.versions[snap.sceneRevision - 1]
    check(version && same(snap, output.snapshot) && same(snap.scene, version.content))
    original({ contentId: output.contentId, sha256: output.contentId.slice(0, 64), sizeBytes: output.sizeBytes, mimeType: snap.kind === 'video' ? 'video/mp4' : 'image/png' })
    if (output.thumbnail !== undefined) {
      check(exact(output.thumbnail, ['contentId','sha256','sizeBytes','mimeType']) && output.thumbnail.mimeType === 'image/png')
      original(output.thumbnail)
    }
    sources.set(output.exportId, output)
  }
  // A derived scene must lead back to an actual frozen source, without cycles.
  const visited = new Set<string>()
  for (const { scene } of scenes) {
    const path = new Set<string>()
    let current = scene
    while (current.derivedFrom !== undefined && !visited.has(current.id)) {
      const d = current.derivedFrom
      check(!path.has(current.id) && exact(d, ['sceneId','sceneRevision','exportId']))
      path.add(current.id)
      const source = sources.get(d.exportId)
      check(source && source.snapshot.sceneId === d.sceneId && source.snapshot.sceneRevision === d.sceneRevision)
      current = documents.get(d.sceneId)!.scene
    }
    for (const id of path) visited.add(id)
  }
  const result: ProjectFileDirectors = { version: 2, scenes: [...documents.values()].sort((a,b) => byId(a.scene,b.scene)),
    outputs: [...outputs].sort((a,b) => compare(a.exportId,b.exportId)), originals: [...originals.values()].sort((a,b) => compare(a.contentId,b.contentId)) }
  check(originals.size <= 1000 && Buffer.byteLength(JSON.stringify(result)) + 1 <= PROJECT_CONTAINER_LIMITS.jsonBytes)
  return result
}

export function parseDirectors(input: unknown) {
  check(isRecord(input) && hasExactKeys(input, ['version','scenes','outputs','originals']) && input.version === 2 && Array.isArray(input.scenes) && Array.isArray(input.outputs))
  const result = inspectDirectors(input.scenes, input.outputs)
  check(same(result.originals, input.originals))
  return result
}
