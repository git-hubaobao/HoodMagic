import { createHash } from 'node:crypto'
import type { AnimationContent, AnimationRender, AnimationVersion } from '../../shared/animation/contracts'
import type { CreativeProject, CreativeRecord, CreativeSession } from '../../shared/creative/contracts'
import type { ImportedChatHistoryEntry } from '../../shared/creative/archive'
import type { ChatTextMessage, ChatTextVersion } from '../../shared/workbench/chatText'
import type { DirectorScene, DirectorSceneVersion } from '../../shared/workbench/director'
import type { PortableStoryboardDocument } from '../../shared/workbench/portableStoryboard'
import type { LibraryEntry, LibrarySourceRef } from '../../shared/workbench/libraryContracts'
import { libraryIdentity, libraryName, librarySourceKey } from '../../shared/workbench/libraryValidation'

export type CreativeArchiveLibrary = Readonly<{
  folders: readonly { id: string; name: string; parentId: string | null; position: number; revision: number; origin: 'local' | 'cloud' }[]
  entries: readonly { id: string; title: string; contentKind: LibraryEntry['contentKind']; revision: number; createdAt: string; source: LibrarySourceRef; contentId: string; categories: readonly 'portrait'[]; width?: number; height?: number; durationMs?: number }[]
  placements: readonly { id: string; entryId: string; folderId: string | null; revision: number; origin: 'local' | 'cloud'; deletedAt?: string }[]
}>

export type CreativeArchivePayload = Readonly<{
  version: 1; project: Pick<CreativeProject['value'], 'title' | 'brief' | 'creationMode'> & { sourceId: string }
  sessions: readonly CreativeSession[]; documents: readonly CreativeRecord[]; links: readonly CreativeRecord[]
  tasks: readonly { id: string; workspaceItemId: string; kind: 'canvas' | 'chat'; title: string; sortOrder: number; canvasPath?: string; sourceWorkflowId?: string; text?: readonly { message: ChatTextMessage; versions: readonly ChatTextVersion[] }[]; draft?: string; media?: readonly ImportedChatHistoryEntry[] }[]
  storyboards: PortableStoryboardDocument
  directors: readonly { scene: DirectorScene; versions: readonly DirectorSceneVersion[] }[]
  animations: readonly { id: string; versions: readonly AnimationVersion[]; current: AnimationContent; renders: readonly AnimationRender[] }[]
  originals: readonly { contentId: string; sha256: string; sizeBytes: number; mimeType: string; name: string; path: string }[]
  workHistory: readonly CreativeRecord[]
  /** Cloud bindings and locators are deliberately absent. All originals travel as managed blobs. */
  library?: CreativeArchiveLibrary
}>
export type CreativeArchiveManifest = Readonly<{ format: 'hoodmagic-creative'; version: 1; packageId: string; createdAt: string; files: readonly { path: string; sha256: string; sizeBytes: number }[] }>
const privateKey = /^(?:apiKey|api_key|authorization|credentials?|credentialBindingId|password|token|accessToken|refreshToken|secret|clientSecret|privateKey|filePath|localFilePath|relativePath|directory|executable|command|args|runtimeSessionId|providerBaseUrl|baseUrl|endpoint|headers|url|videoUrl|fileUrl|localFileUrl|previewUrl|thumbnailUrl|signedUrl|providerProfileId|providerConnectionId|modelConfigId|voiceId|settings|permissions|grants|extensions|mcp)$/iu
const absolute = /^(?:[a-z]:[\\/]|\\\\|file:\/\/)/iu
/** Strip runtime bindings and locators, preserving literal prose and animation code. */
export function creativePortableValue(value: unknown, depth = 0): unknown {
  if (depth > 80) throw new Error('Creative archive nesting is too deep.')
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') return absolute.test(value) ? '[local path omitted]' : value
  if (Array.isArray(value)) return value.map(item => creativePortableValue(item, depth + 1))
  if (!value || typeof value !== 'object') return undefined
  return Object.fromEntries(Object.entries(value).filter(([key]) => !privateKey.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key)).map(([key, item]) => [key, creativePortableValue(item, depth + 1)]))
}
const identityKeys = new Set('id sourceId projectId workspaceId sessionId workspaceItemId taskId workItemId documentId objectId animationId layerId assetId messageId renderId workflowId sourceWorkflowId nodeId sourceNodeId targetNodeId ownerNodeId bookId rowId columnId cellId slotId sceneId exportId versionId sourceVersionId snapshotId outputId artifactId operationId firstRunId latestRunId runId sourceRunId sourceArtifactId sourceMessageId targetId targetRefs parentId parentSessionId agentId dependencyIds dependsOn entryId placementId folderId textItemId'.split(' '))
export function creativeIdentityReferences(value: unknown, key = '', found = new Set<string>()): Set<string> {
  if (typeof value === 'string') { if (value && identityKeys.has(key)) found.add(value) }
  else if (Array.isArray(value)) for (const item of value) creativeIdentityReferences(item, key, found)
  else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) creativeIdentityReferences(item, name, found)
  return found
}
/** Rewrite declared identity slots only. Matching text and code stay byte-for-byte. */
export function remapCreativeIdentities(value: unknown, ids: Readonly<Record<string, string>>, key = ''): unknown {
  if (typeof value === 'string') return identityKeys.has(key) ? ids[value] ?? value : value
  if (Array.isArray(value)) return value.map(item => remapCreativeIdentities(item, ids, key))
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  // Each foreign placement becomes an isolated local entry. Keep exact selection pairs coherent.
  const placementEntry = typeof record.entryId === 'string' && typeof record.placementId === 'string' ? ids[`placement-entry:${record.placementId}`] : undefined
  const entryRevision = typeof record.entryId === 'string' ? ids[`entry-revision:${typeof record.placementId === 'string' ? record.placementId : record.entryId}`] : undefined
  const placementRevision = typeof record.placementId === 'string' ? ids[`placement-revision:${record.placementId}`] : undefined
  return Object.fromEntries(Object.entries(record).map(([name, item]) => [name, record.documentKind === 'imported_library_provenance' && name === 'source' ? item : name === 'entryId' && placementEntry ? placementEntry : ['expectedEntryRevision', 'entryRevision'].includes(name) && entryRevision ? Number(entryRevision) : ['expectedPlacementRevision', 'placementRevision'].includes(name) && placementRevision ? Number(placementRevision) : remapCreativeIdentities(item, ids, name)]))
}
export const archiveDigest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
export const archiveJsonBytes = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value)}\n`, 'utf8')
export function parseCreativeManifest(value: unknown): CreativeArchiveManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid creative manifest.')
  const v = value as CreativeArchiveManifest
  if (v.format !== 'hoodmagic-creative' || v.version !== 1 || typeof v.packageId !== 'string' || !/^[\w-]{1,100}$/u.test(v.packageId) || !Number.isFinite(Date.parse(v.createdAt)) || !Array.isArray(v.files) || v.files.length > 20000) throw new Error('Unsupported creative archive.')
  const paths = new Set<string>()
  for (const f of v.files) {
    if (!f || typeof f.path !== 'string' || !/^(?:project\.json|blobs\/[a-zA-Z0-9_.-]+|canvases\/[a-zA-Z0-9_-]+\/.+)$/u.test(f.path) || f.path.includes('..') || f.path.includes('\\') || paths.has(f.path.toLowerCase()) || !/^[a-f0-9]{64}$/u.test(f.sha256) || !Number.isSafeInteger(f.sizeBytes) || f.sizeBytes < 0) throw new Error('Invalid creative archive file identity.')
    paths.add(f.path.toLowerCase())
  }
  if (!paths.has('project.json')) throw new Error('Creative project metadata is missing.')
  return v
}
export function parseCreativePayload(value: unknown): CreativeArchivePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid creative project metadata.')
  const p = value as CreativeArchivePayload
  if (p.version !== 1 || !p.project || !['canvas', 'chat', 'mixed'].includes(p.project.creationMode) || typeof p.project.title !== 'string' || !p.project.title.trim() || p.project.title.length > 200 || typeof p.project.brief !== 'string' || p.project.brief.length > 200000 || typeof p.project.sourceId !== 'string') throw new Error('Invalid creative project.')
  for (const key of ['sessions', 'documents', 'links', 'tasks', 'directors', 'animations', 'originals', 'workHistory'] as const) if (!Array.isArray(p[key]) || p[key].length > 1000) throw new Error('Creative archive entity limit exceeded.')
  const identities = new Set<string>()
  const sourceWorkflows = new Set<string>()
  for (const task of p.tasks) { if (!task || !['canvas', 'chat'].includes(task.kind) || typeof task.id !== 'string' || typeof task.workspaceItemId !== 'string' || identities.has(task.workspaceItemId) || typeof task.title !== 'string' || !task.title.trim() || task.title.length > 200 || !Number.isFinite(task.sortOrder) || (task.kind === 'canvas' && !/^canvases\/[a-zA-Z0-9_-]+$/u.test(task.canvasPath ?? ''))) throw new Error('Invalid creative child task.'); identities.add(task.workspaceItemId); if (task.sourceWorkflowId !== undefined) { if (task.kind !== 'canvas') throw new Error('Only a Canvas can retain its source workflow identity.'); libraryIdentity(task.sourceWorkflowId); if (sourceWorkflows.has(task.sourceWorkflowId)) throw new Error('Duplicate creative Canvas workflow identity.'); sourceWorkflows.add(task.sourceWorkflowId) } }
  const originalIds = new Set<string>()
  for (const original of p.originals) { if (!original || !/^[a-zA-Z0-9_.-]+$/u.test(original.contentId) || originalIds.has(original.contentId) || original.path !== `blobs/${original.contentId}` || !/^[a-f0-9]{64}$/u.test(original.sha256) || !Number.isSafeInteger(original.sizeBytes) || original.sizeBytes < 0 || typeof original.mimeType !== 'string' || typeof original.name !== 'string') throw new Error('Invalid creative original.'); originalIds.add(original.contentId) }
  const folders = new Map<string, CreativeArchiveLibrary['folders'][number]>(), entries = new Map<string, CreativeArchiveLibrary['entries'][number]>()
  if (p.library !== undefined) {
    const library = p.library
    for (const list of [library.folders, library.entries, library.placements]) if (!Array.isArray(list) || list.length > 10000) throw new Error('Invalid creative library closure.')
    const ids = new Set<string>(), revision = (v: number) => Number.isSafeInteger(v) && v >= 0
    const identity = (id: string) => { libraryIdentity(id); if (ids.has(id)) throw new Error('Duplicate creative library identity.'); ids.add(id) }
    for (const folder of library.folders) { identity(folder.id); libraryName(folder.name); if (!['local', 'cloud'].includes(folder.origin) || !revision(folder.revision) || !revision(folder.position)) throw new Error('Invalid creative library folder.'); folders.set(folder.id, folder) }
    for (const folder of library.folders) { const seen = new Set<string>(); let next: typeof folder | undefined = folder; while (next) { if (seen.has(next.id) || seen.size >= 100 || (next.parentId !== null && !folders.has(next.parentId))) throw new Error('Invalid creative library folder closure.'); seen.add(next.id); next = next.parentId === null ? undefined : folders.get(next.parentId) } }
    for (const entry of library.entries) { identity(entry.id); libraryName(entry.title); librarySourceKey(entry.source); if (!['text', 'image', 'video', 'audio', 'file'].includes(entry.contentKind) || !revision(entry.revision) || !Number.isFinite(Date.parse(entry.createdAt)) || !p.originals.some(o => o.contentId === entry.contentId) || !Array.isArray(entry.categories) || entry.categories.some(c => c !== 'portrait') || [entry.width, entry.height, entry.durationMs].some(n => n !== undefined && (!Number.isFinite(n) || n < 0))) throw new Error('Invalid creative library original closure.'); entries.set(entry.id, entry) }
    for (const placement of library.placements) { identity(placement.id); if (!entries.has(placement.entryId) || (placement.folderId !== null && !folders.has(placement.folderId)) || !['local', 'cloud'].includes(placement.origin) || !revision(placement.revision) || (placement.deletedAt !== undefined && !Number.isFinite(Date.parse(placement.deletedAt)))) throw new Error('Invalid creative library placement closure.') }
    for (const entry of library.entries) if (!library.placements.some(placement => placement.entryId === entry.id)) throw new Error('Creative library entry has no placement.')
  }
  for (const link of p.links) { if ((link.value.objectKind === 'library_entry' && !entries.has(String(link.value.objectId))) || (link.value.objectKind === 'library_folder' && !folders.has(String(link.value.objectId)))) throw new Error('Creative archive library link closure is incomplete.') }
  // A foreign archive cannot install execution settings, credentials, grants or runtime sessions.
  if (JSON.stringify(creativePortableValue(p)) !== JSON.stringify(p)) throw new Error('Creative archive contains private runtime configuration or local locators.')
  return p
}
