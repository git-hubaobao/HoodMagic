import { randomUUID } from 'node:crypto'
import type { CreativeArchiveLibrary, CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { PROJECT_CONTAINER_LIMITS } from '../../workbench/projects/ProjectContainerPaths'
import type { WorkbenchStorePort } from '../../workbench/WorkbenchStoreContracts'
import { check, inspectAnimations, parseAnimations, type ProjectFileAnimations } from './ProjectFileAnimationsValidation'

export type { ProjectFileAnimations }

/** Include in both before/after signatures of the private checkpoint. */
export async function projectFileAnimationsRevision(store: WorkbenchStorePort): Promise<string> {
  return await store.workbench({ type: 'animationCall', input: { type: 'archiveRevision', input: {} } }) as string
}

/** Capture the entire private domain, even documents not currently on a board.
 * Resolve .originals through the same managed blob writer as edit history. */
export async function collectProjectFileAnimations(store: WorkbenchStorePort): Promise<ProjectFileAnimations> {
  return await store.workbench({ type: 'animationCall', input: { type: 'archiveSnapshot', input: {} } }) as ProjectFileAnimations
}

type BlobInfo = Pick<CreativeArchivePayload['originals'][number], 'contentId' | 'sha256' | 'mimeType' | 'sizeBytes'>

/** Validate plugins/animations.json against verified project originals and the
 * exact library publication. Board and creative-link closure lives in the caller. */
export function validateProjectFileAnimations(value: unknown, originals: readonly BlobInfo[] = [], library?: CreativeArchiveLibrary): ProjectFileAnimations {
  const archive = value === undefined ? inspectAnimations({ documents: [], versions: [], renders: [], tombstones: [] }) : parseAnimations(value)
  const blobs = new Map(originals.map(o => [o.contentId, o]))
  check(blobs.size === originals.length)
  for (const ref of archive.originals) {
    const blob = blobs.get(ref.contentId)
    check(blob && blob.sha256 === ref.sha256 && blob.mimeType === ref.mimeType && Number.isSafeInteger(blob.sizeBytes) &&
      blob.sizeBytes > 0 && blob.sizeBytes <= PROJECT_CONTAINER_LIMITS.fileBytes)
  }
  const entries = new Map(library?.entries.map(e => [e.id, e]))
  const placed = new Set(library?.placements.filter(p => p.origin === 'local' && p.deletedAt === undefined).map(p => p.entryId))
  check(entries.size === (library?.entries.length ?? 0))
  for (const r of archive.renders) if (r.entryId) {
    const entry = entries.get(r.entryId)
    check(entry && placed.has(entry.id) && entry.contentId === r.contentId && entry.contentKind === (r.format === 'png' ? 'image' : 'video') &&
      (entry.source.kind === 'managed_file' && entry.source.fileId === r.contentId || entry.source.kind === 'imported_result'))
  }
  return archive
}

function mapped(ids: Record<string, string>, id: string) {
  check(Object.hasOwn(ids, id) && ids[id])
  return ids[id]!
}

/** Use the project's shared copy map before remapping any animation_source
 * nodes. Local layer/asset keys belong to their document (and may be referenced
 * literally by its source); they are not project identities or blob IDs. */
export function remapProjectFileAnimations(input: ProjectFileAnimations, ids: Record<string, string>): ProjectFileAnimations {
  const a = parseAnimations(structuredClone(input))
  const claims = [...a.documents.map(d => d.id), ...a.tombstones.map(t => t.animationId), ...a.renders.map(r => r.id)]
  const prior = new Set(claims)
  for (const id of claims) {
    if (!Object.hasOwn(ids, id)) ids[id] = randomUUID()
    check(!prior.has(mapped(ids, id)))
  }
  const entries = new Set(a.renders.flatMap(r => r.entryId ? [r.entryId] : []))
  const copies = new Set([...entries].map(key => mapped(ids, key)))
  check(copies.size === entries.size && [...copies].every(key => !entries.has(key)))
  return inspectAnimations({
    documents: a.documents.map(d => ({ ...d, id: mapped(ids, d.id) })),
    versions: a.versions.map(v => ({ ...v, animationId: mapped(ids, v.animationId) })),
    tombstones: a.tombstones.map(t => ({ ...t, animationId: mapped(ids, t.animationId) })),
    renders: a.renders.map(r => ({ ...r, id: mapped(ids, r.id), animationId: mapped(ids, r.animationId),
      ...(r.entryId ? { entryId: mapped(ids, r.entryId) } : {}) })),
  })
}

/** After installing verified originals and importing the library, but before
 * publishing the private domain. Only native library entry IDs change on open. */
export async function restoreProjectFileAnimations(store: WorkbenchStorePort, input: ProjectFileAnimations, resume: boolean,
  ids: Record<string, string> = {}): Promise<void> {
  const animations = parseAnimations(structuredClone(input))
  animations.renders = animations.renders.map(r => r.entryId ? { ...r, entryId: mapped(ids, r.entryId) } : r)
  await store.workbench({ type: 'animationCall', input: { type: 'archiveRestore', input: { animations, resume } } })
}
