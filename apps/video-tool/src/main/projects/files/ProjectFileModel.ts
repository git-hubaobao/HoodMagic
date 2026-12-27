import { projectAgentSessionId } from '../../creative/HomeToolAgent'
import { assetPattern, photoIndex, validatePhotos, type PhotoRecord } from '../../photo-editor/PhotoFiles'
import { isLegacyVideoArchive } from './LegacyVideoArchive'
import {copyFrozenScenes,validateFrozenScenes} from './ProjectFileFrozenScenes'
import {planHistory,validatePlanHistory} from './ProjectPlanHistory'
import { directorSidecarPath, remapProjectFileDirectors, validateProjectFileDirectors, type ProjectFileDirectors } from './ProjectFileDirectors'
import { scopeNodeReferences, validateSharedMaterials } from './PortableProjectIdentityMap'
import { storyboardValidationBoard, validateFrozenStoryboardGraphs } from './PortableTransferredHistory'
import { validateProjectStoryboards } from './ProjectFileStoryboards'
import { copyProjectStoryboards, preservedStoryboardIds } from './ProjectFileStoryboardCopy'
import { unsupported, validateLibraryViews } from './ProjectFileLibrary'
import { intentHistory, restoreIntent, validateIntent } from './ProjectIntentHistory'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { projectContainerPath } from '../../workbench/projects/ProjectContainerPaths'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { CreativeMutation, CreativeSession } from '../../../shared/creative/contracts'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { archiveDigest, archiveJsonBytes, creativeIdentityReferences, parseCreativeManifest, parseCreativePayload, remapCreativeIdentities, type CreativeArchiveManifest, type CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { readStagedProjectJson, type StagedProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import type { ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { allocateProjectIdentities, remapPortableProject, type ProjectIdentityMap } from '../../workbench/projects/PortableProjectIdentityMap'
import { validateStagedPortableProject } from '../../workbench/projects/PortableProjectValidation'
import { assemblePortableProject, type AssembledPortableProject, type PortableProjectOriginal } from '../../workbench/projects/PortableProjectAssembly'

import { scopeWorkerHistoryEdges, validateWorkerHistory, workerHistory } from './ProjectFileWorkerHistory'
import { remapProjectFileAnimations, validateProjectFileAnimations, type ProjectFileAnimations } from './ProjectFileAnimations'
import { bindProjectFileEditBoard, remapProjectFileEdits, validateProjectFileEdits, type ProjectFileEdits } from './ProjectFileEdits'
export { unsupported }
export type ProjectFileManifest = Omit<CreativeArchiveManifest, 'version'> & {
  version: 2; fileId: string; generation: number; projectId: string; projectSchema: 1
}
export type ProjectCapture = { photos?: PhotoRecord[]; directors?: ProjectFileDirectors; animations?: ProjectFileAnimations; edits?: ProjectFileEdits; payload: CreativeArchivePayload; entries: readonly ProjectWriteEntry[]; boards: Map<string, AssembledPortableProject> }
export type VerifiedProject = { photos: PhotoRecord[]; directors: ProjectFileDirectors; animations: ProjectFileAnimations; edits: ProjectFileEdits; manifest: ProjectFileManifest; payload: CreativeArchivePayload; boards: Map<string, PortableProjectBundle> }
export const jsonEntry = (path: string, value: unknown): ProjectWriteEntry => {
  const bytes = archiveJsonBytes(value)
  return { path, sizeBytes: bytes.length, sha256: archiveDigest(bytes), source: { kind: 'bytes', bytes } }
}
export function subContainer(staged: StagedProjectContainer, prefix: string): StagedProjectContainer {
  const files = new Map<string, NonNullable<ReturnType<typeof staged.files.get>>>()
  let totalBytes = 0
  for (const [path, file] of staged.files) if (path.startsWith(`${prefix}/`)) {
    const relative = path.slice(prefix.length + 1)
    files.set(relative, { ...file, path: relative }); totalBytes += file.sizeBytes
  }
  return { directory: join(staged.directory, prefix), format: staged.format, files, totalBytes, dispose: async () => {} }
}
export function contentIds(value: unknown, found = new Set<string>()): Set<string> {
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
    if (key === 'contentId' && typeof item === 'string') found.add(item)
    else contentIds(item, found)
  }
  return found
}

// A template may intentionally describe empty input slots, never missing
// outputs. A normal unresolved asset has a different reason and fails closed.
function validDependencies(bundle: PortableProjectBundle) {
  const nodes = new Set(bundle.canvas.nodes.map(n => n.id))
  return bundle.manifest.externalDependencies.every(dep => {
    if (dep.kind === 'voice_resource') return true
    if (dep.kind !== 'missing_original' || dep.reason !== '模板不含原件，请重新绑定。' || !dep.references.length) return false
    if (bundle.results.some(r => r.outputs.some(o => o.content.kind === 'missing' && o.content.dependencyId === dep.id))) return false
    return dep.references.every(({nodeId,slot}) => nodes.has(nodeId) &&
      /^(?:asset|text|material|sourceAsset|primarySource|annotationDocument|imageEditorSource|storyboardInput|resources|sequence|first_frame|last_frame|(?:attachments|invocationInputs|imageReferenceAssets|audioReferenceAssets|operationReferenceAssets|transfer)\.\d+)$/u.test(slot))
  })
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,150}$/u.test(id) && !Object.hasOwn(Object.prototype, id)
const mapFields = ['nodes', 'edges', 'groups', 'materials', 'snapshots', 'outputs', 'documents', 'annotations', 'scenes', 'dependencies'] as const
export function boardIdentities(bundle: PortableProjectBundle, workspaceItemId: string, storyboard = bundle.storyboards && preservedStoryboardIds(bundle.storyboards)): ProjectIdentityMap {
  const map = allocateProjectIdentities(bundle)
  // Restore the portable IDs in the fresh domain. A copy already has new IDs on disk.
  const pluginDocuments = Object.fromEntries(bundle.canvas.nodes.flatMap(n => n.type==='director_stage' || n.type==='director_scene' || n.type==='animation_source' || n.type==='photocraft_source' ? [[n.data.documentId,n.data.documentId]] : []))
  const preserved = { ...map, pluginDocuments, ...(bundle.storyboards && storyboard ? { storyboards: storyboard } : {}), workspaceItemId, workflowId: createPrimaryWorkflow(workspaceItemId).id }
  for (const field of mapFields) preserved[field] = Object.fromEntries(Object.keys(map[field]).map(id => [id, id]))
  return preserved
}

function validateClosure(p: CreativeArchivePayload, boards: Map<string, PortableProjectBundle>, edits?: ProjectFileEdits, animations?: ProjectFileAnimations, directors?: ProjectFileDirectors, photos: PhotoRecord[] = []) {
  if (!validId(p.project.sourceId) || !p.sessions.length || !p.tasks.length || p.tasks.length !== boards.size ||
      p.animations.length || p.directors.length ||
      p.workHistory.length || p.tasks.length + p.sessions.length + p.documents.length + p.links.length > 490) throw unsupported()
  const ids = new Set([p.project.sourceId])
  const claim = (id: unknown) => { if (!validId(id) || ids.has(id)) throw unsupported(); ids.add(id) }
  claim(p.sessions[0]!.value.workspaceId)
  if (!p.library) throw unsupported()
  const materials = validateSharedMaterials(boards)
  validateLibraryViews(p.library, [...boards.values()])
  for (const folder of p.library.folders) {
    claim(folder.id)
    if (folder.origin !== 'local') throw unsupported()
  }
  const placed = new Set<string>()
  for (const placement of p.library.placements) {
    claim(placement.id)
    if (placement.origin !== 'local' || placement.deletedAt !== undefined || placed.has(placement.entryId)) throw unsupported()
    placed.add(placement.entryId)
  }
  for (const entry of p.library.entries) {
    claim(entry.id)
    if (!placed.has(entry.id)) throw unsupported()
  }
  for (const s of p.sessions) {
    claim(s.id)
    const work=s.value.agentWork
    if (work !== undefined && (!work || !['canvas','animation','photocraft','director_scene','storyboard','edit_project'].includes(work.kind) ||
      typeof work.id !== 'string' || !work.id.trim() || work.id.length > 300 || Object.keys(work).length !== 2 ||
      s.id !== projectAgentSessionId(p.project.sourceId, work))) throw unsupported()
    if (s.kind !== 'session' || s.projectId !== p.project.sourceId || s.value.role !== 'primary' || s.value.workspaceId !== p.sessions[0]!.value.workspaceId ||
        typeof s.value.title !== 'string' || typeof s.value.draft !== 'string' || !Array.isArray(s.value.messages)) throw unsupported()
    for (const msg of s.value.messages) if (typeof msg.id !== 'string' || !['assistant','user','system'].includes(msg.role) || typeof msg.text !== 'string' || !Number.isFinite(Date.parse(msg.createdAt))) throw unsupported()
  }
  const directorIds = new Map(directors?.scenes.map(({scene}) => [scene.id, scene.revision]))
  for (const id of directorIds.keys()) claim(id)
  for (const {exportId} of directors?.outputs ?? []) {
    // Native render operations use a typed, non-filesystem key. Permit this
    // exact namespace here only, never for IDs that may become path segments.
    if (!/^director-render:[a-f0-9]{64}$/u.test(exportId)) claim(exportId)
    else {
      if(ids.has(exportId))throw unsupported()
      ids.add(exportId)
    }
  }
  const photoIds = new Map(photos.map(d => [d.id,d.versions.length]))
  for (const id of photoIds.keys()) claim(id)
  const animationIds = new Map(animations?.documents.map(d=>[d.id,d.revision]))
  for(const id of animationIds.keys()) claim(id)
  const storyboardBoards = new Map<string, PortableProjectBundle>()
  for (const [index, t] of p.tasks.entries()) {
    claim(t.id); claim(t.workspaceItemId)
    const bundle = boards.get(t.workspaceItemId), sessionId = taskSession(t)
    if (t.kind !== 'canvas' || t.canvasPath !== `canvases/canvas-${index}` || t.sourceWorkflowId !== createPrimaryWorkflow(t.workspaceItemId).id ||
        (sessionId !== undefined && !p.sessions.some(s => s.id === sessionId)) || !bundle || bundle.manifest.blueprint || bundle.manifest.sequenceAv ||
        bundle.canvas.nodes.some(node => node.type === 'compatibility' && !isLegacyVideoArchive(node)) ||
        !validDependencies(bundle)) throw unsupported()
    if (materials.has(t.sourceWorkflowId)) throw unsupported()
    storyboardBoards.set(t.workspaceItemId, storyboardValidationBoard(bundle, t.sourceWorkflowId))
    validateFrozenScenes(bundle,directors)
    for (const node of bundle.canvas.nodes) {
      if (node.type === 'photocraft_source' && (photoIds.get(node.data.documentId) ?? 0) < node.data.sourceRevision) throw unsupported()
      if (node.type === 'animation_source' && (animationIds.get(node.data.documentId) ?? 0) < node.data.sourceRevision) throw unsupported()
      if ((node.type === 'director_scene' || node.type === 'director_stage') && (directorIds.get(node.data.documentId) ?? 0) < node.data.sourceRevision) throw unsupported()
    }
    // Some preserved identities become native filenames. Do not accept path segments from a foreign file.
    const map = allocateProjectIdentities(bundle)
    for (const id of Object.keys(map.materials)) projectContainerPath(`${id}.bin`)
    for (const field of mapFields) if (Object.keys(map[field]).some(id => !/^[a-zA-Z0-9_.:-]{1,220}$/u.test(id) || id.includes('..') || Object.hasOwn(Object.prototype, id))) throw unsupported()
  }
  validateWorkerHistory(p,boards)
  const storyboards = validateProjectStoryboards(p, storyboardBoards, directors)
  validateFrozenStoryboardGraphs(p.storyboards)
  for (const d of p.documents) {
    claim(d.id)
    if (d.value.documentKind === 'legacy_project_history') {
      if (d.kind !== 'document' || d.projectId !== p.project.sourceId || Object.keys(d.value).length !== 3 ||
          typeof d.value.title !== 'string' || d.value.title.length > 200 ||
          typeof d.value.text !== 'string' || d.value.text.length > 200000) throw unsupported()
      continue
    }
    if (d.value.documentKind === planHistory) validatePlanHistory(d,p,boards)
    if (d.value.documentKind === intentHistory) {
      validateIntent(d, p)
      const r = d.value.receipt as { boardId: string; nodeId: string; state: string }
      if (r.state === 'succeeded' && !boards.get(r.boardId)?.transferredHistories?.some(h => h.nodeId === r.nodeId && h.versions.some(v => v.submissionSequence === d.value.submissionSequence))) throw unsupported()
    }
    if (d.kind !== 'document' || d.projectId !== p.project.sourceId || ![intentHistory,workerHistory,planHistory,'brief','text','note','decision','imported_agent_work_history'].includes(String(d.value.documentKind ?? d.value.kind))) throw unsupported()
  }
  for (const l of p.links) {
    claim(l.id)
    const { objectKind, objectId, parentId } = l.value
    if (l.kind !== 'link' || l.projectId !== p.project.sourceId) throw unsupported()
    if (objectKind === 'library_entry' || objectKind === 'library_folder') continue // validated by parseCreativePayload
    if ((objectKind === 'storyboard' || objectKind === 'storyboard_book') && typeof objectId === 'string' && storyboards.has(objectId)) continue
    if ((objectKind === 'director' || objectKind === 'director_scene') && typeof objectId === 'string' && directorIds.has(objectId)) continue
    if (objectKind === 'photocraft' && typeof objectId === 'string' && photoIds.has(objectId) && !parentId && l.value.relation === 'owned' && l.value.access === 'write') continue
    if (objectKind === 'animation' && typeof objectId === 'string' && animationIds.has(objectId)) continue
    if (objectKind === 'workflow' && p.tasks.some(t => t.sourceWorkflowId === objectId)) continue
    if (objectKind === 'canvas_node' && p.tasks.some(t => t.sourceWorkflowId === parentId && boards.get(t.workspaceItemId)!.canvas.nodes.some(n => n.id === objectId))) continue
    throw unsupported()
  }
  // A flat creative lookup cannot represent two distinct mutable identities.
  for (const id of materials.keys()) if (ids.has(id)) throw unsupported()
  const refs = contentIds({ ...p, originals: [], directorOriginals: directors?.originals, editOriginals: edits?.originals, animationOriginals:animations?.originals })
  if (refs.size !== p.originals.length || p.originals.some(o => !refs.has(o.contentId))) throw unsupported()
}
const taskSession = (t: CreativeArchivePayload['tasks'][number]) => (t as { sessionId?: string }).sessionId

export async function verifyProject(staged: StagedProjectContainer): Promise<VerifiedProject> {
  const manifest = await readStagedProjectJson(staged, 'manifest.json') as ProjectFileManifest
  if (staged.format !== 'zip' || manifest?.version !== 2 || manifest.projectSchema !== 1 || !validId(manifest.fileId) || !Number.isSafeInteger(manifest.generation) || manifest.generation < 1) throw unsupported()
  if (!Array.isArray(manifest.files)) throw unsupported()
  const pages = new Set(manifest.files.filter(f => /^sessions\/\d+\/page-\d+\.json$/u.test(f.path)).map(f => f.path))
  const sidecars = [photoIndex,directorSidecarPath,'plugins/editing.json','plugins/animations.json'].filter(path=>staged.files.has(path))
  const excluded = new Set([...pages,...sidecars,...[...staged.files.keys()].filter(p => assetPattern.test(p))])
  if (new Set(manifest.files.map(f=>f.path)).size !== manifest.files.length) throw unsupported()
  // The inner payload and all non-page paths share the v1 schema and limits.
  const { files } = parseCreativeManifest({ ...manifest, version: 1, files: manifest.files.filter(f => !excluded.has(f.path)) })
  if (staged.files.size !== files.length + excluded.size + 1 || manifest.files.length !== files.length + excluded.size) throw unsupported()
  for (const expected of manifest.files) {
    const actual = staged.files.get(expected.path)
    if (!actual || actual.sizeBytes !== expected.sizeBytes || actual.sha256 !== expected.sha256) throw new Error('Project file hash mismatch.')
  }
  const sidecar = (path:string) => excluded.has(path) ? readStagedProjectJson(staged,path) : undefined
  const editData = await sidecar('plugins/editing.json')
  const metadata = parseCreativePayload(await readStagedProjectJson(staged, 'project.json'))
  let total = 0
  const sessions: CreativeSession[] = []
  for (const [index, session] of metadata.sessions.entries()) {
    if (session.value.messageCount === undefined) { sessions.push(session); continue }
    const { messageCount, ...value } = session.value
    if (value.messages.length || !Number.isSafeInteger(messageCount) || messageCount < 1) throw unsupported()
    const messages: CreativeSession['value']['messages'][number][] = []
    for (let page = 0; messages.length < messageCount; page++) {
      const path = `sessions/${index}/page-${page}.json`
      if (!pages.delete(path)) throw unsupported()
      total += staged.files.get(path)!.sizeBytes
      if (total > sessionBudget) throw unsupported()
      const items = await readStagedProjectJson(staged, path)
      if (!Array.isArray(items) || !items.length || items.length > 500) throw unsupported()
      messages.push(...items)
    }
    if (messages.length !== messageCount) throw unsupported()
    sessions.push({ ...session, value: { ...value, messages } })
  }
  if (pages.size) throw unsupported()
  const payload = parseCreativePayload({ ...metadata, sessions })
  if (payload.project.sourceId !== manifest.projectId) throw unsupported()
  const boards = new Map<string, PortableProjectBundle>()
  let count = 1 + payload.originals.length
  for (const [i, t] of payload.tasks.entries()) {
    if (t.kind !== 'canvas' || t.canvasPath !== `canvases/canvas-${i}`) throw unsupported()
    const nested = subContainer(staged, t.canvasPath)
    boards.set(t.workspaceItemId, await validateStagedPortableProject(nested)); count += nested.files.size
  }
  for (const original of payload.originals) {
    const file = staged.files.get(original.path)
    if (!file || file.sha256 !== original.sha256 || file.sizeBytes !== original.sizeBytes) throw new Error('Project original hash mismatch.')
  }
  if (count !== files.length) throw unsupported()
  const edits = validateProjectFileEdits(editData, boards, payload.originals)
  const animations = validateProjectFileAnimations(await sidecar('plugins/animations.json'),payload.originals,payload.library)
  const directors = validateProjectFileDirectors(await sidecar(directorSidecarPath), payload.originals, payload.library)
  const photos = validatePhotos(await sidecar(photoIndex),staged)
  validateClosure(payload, boards, edits, animations, directors, photos)
  return { manifest, payload, boards, edits, animations, directors, photos }
}

// Keep each JSON parse below the original 8 MiB ceiling and cap reconstructed
// conversation memory independently of the much larger streamed video budget.
const sessionBudget = 32 * 1024 ** 2
function writeMetadata(payload: CreativeArchivePayload, entries: ProjectWriteEntry[]) {
  let total = 0
  const sessions = payload.sessions.map((session, index) => {
    const messages = session.value.messages
    if (!messages.length) return session
    let page = 0, start = 0, bytes = 3
    const flush = (end: number) => {
      const part = jsonEntry(`sessions/${index}/page-${page++}.json`, messages.slice(start, end))
      total += part.sizeBytes
      if (total > sessionBudget) throw unsupported()
      entries.push(part); bytes = 3; start = end
    }
    for (const [i, message] of messages.entries()) {
      const size = Buffer.byteLength(JSON.stringify(message)) + 1
      if (i > start && (i - start >= 500 || bytes + size > 4 * 1024 ** 2)) flush(i)
      bytes += size
    }
    flush(messages.length)
    return { ...session, value: { ...session.value, messages: [], messageCount: messages.length } }
  })
  entries.push(jsonEntry('project.json', { ...payload, sessions }))
}

export async function assembleCheckpoint(capture: ProjectCapture, copy: boolean, resolve: (id: string) => Promise<PortableProjectOriginal>) {
  const { boards } = capture
  let { payload } = capture
  const entries = capture.entries.filter(e => e.path.startsWith('blobs/') || assetPattern.test(e.path))
  const workflows = new Map<string, ProjectIdentityMap>()
  const remap: Record<string, string> = Object.create(null)
  if (copy) {
    validateClosure(payload, new Map([...boards].map(([id, board]) => [id, board.bundle])), capture.edits, capture.animations, capture.directors, capture.photos)
    for (const id of creativeIdentityReferences(payload)) remap[id] = randomUUID()
    // Asset references also appear in the video-document lookup table. A
    // generic last-wins merge would point library views at a document ID.
    // Preserve a single copied material identity across all boards.
    const materialIds: Record<string,string> = Object.create(null)
    for (const task of payload.tasks) {
      const ids = allocateProjectIdentities(boards.get(task.workspaceItemId)!.bundle)
      remap[task.workspaceItemId] = ids.workspaceItemId; remap[task.sourceWorkflowId!] = ids.workflowId
      // A frozen export can be referenced from more than one board.
      const scenes=Object.fromEntries(Object.entries(ids.scenes).map(([id,value])=>[id,remap[id]??value]))
      const materials=Object.fromEntries(Object.entries(ids.materials).map(([id,value])=>[id,materialIds[id]??=value]))
      workflows.set(task.sourceWorkflowId!, {...ids, scenes, materials})
      for (const field of mapFields) if (field !== 'nodes' && field !== 'materials') Object.assign(remap, field==='scenes'?scenes:ids[field])
    }
    Object.assign(remap,materialIds)
  }
  if (capture.photos?.length) {
    const documents = copy ? capture.photos.map(d => ({ ...d, id: remap[d.id] ??= randomUUID() })) : capture.photos
    entries.push(jsonEntry(photoIndex,documents))
  }
  const directors = copy && capture.directors ? remapProjectFileDirectors(capture.directors, remap) : capture.directors
  if (directors?.scenes.length) entries.push(jsonEntry(directorSidecarPath, directors))
  const animations = copy && capture.animations ? remapProjectFileAnimations(capture.animations,remap) : capture.animations
  if (animations && (animations.documents.length || animations.tombstones.length || animations.renders.length)) entries.push(jsonEntry('plugins/animations.json',animations))
  const edits = copy && capture.edits ? remapProjectFileEdits(capture.edits, workflows) : capture.edits
  if (edits?.projects.length) entries.push(jsonEntry('plugins/editing.json', edits))
  const storyboards = copy ? copyProjectStoryboards(payload.storyboards, workflows, remap, directors) : undefined
  for (const t of payload.tasks) {
    let board = boards.get(t.workspaceItemId)
    if (!board || !t.sourceWorkflowId) throw unsupported()
    if (storyboards) {
      const ids = workflows.get(t.sourceWorkflowId)!
      const clone = remapPortableProject(board.bundle, { ...ids, pluginDocuments:remap, storyboards: storyboards.ids })
      const mapped = edits ? bindProjectFileEditBoard(clone, ids.workspaceItemId, edits) : clone
      const originals = await Promise.all(board.entries.filter(e => e.path.startsWith('blobs/')).map(e => resolve(e.path.slice(6))))
      const frozen = copyFrozenScenes(mapped,directors)
      board = assemblePortableProject({ ...mapped, inputs:frozen.inputs, ...(mapped.storyboards ? { storyboards: storyboards.nested(mapped.storyboards) } : {}), results: mapped.results.map(result => ({ ...result, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas' })) }, [...originals,...frozen.originals])
    }
    entries.push(...board.entries.map(e => ({ ...e, path: `${t.canvasPath}/${e.path}` })))
  }
  if (storyboards) {
    // Work conversations are keyed by the copied project and copied object.
    // Re-key references in worker history and drafts as part of the same remap.
    for (const session of payload.sessions) {
      const work=session.value.agentWork
      if(work) remap[session.id]=projectAgentSessionId(remap[payload.project.sourceId]!,{kind:work.kind,id:remap[work.id]!})
    }
    const mapped = remapCreativeIdentities(scopeNodeReferences({ ...payload, documents: scopeWorkerHistoryEdges(payload.documents, workflows), storyboards: undefined }, workflows), remap) as CreativeArchivePayload
    for (const d of mapped.documents) if (d.value.documentKind === intentHistory) {
      const receipt = d.value.receipt as { boardId: string }
      receipt.boardId = remap[receipt.boardId]!
    }
    payload = parseCreativePayload({ ...mapped, storyboards: storyboards.mapped })
  }
  writeMetadata(payload, entries)
  return { payload, entries }
}

export function creativeMutations(p: CreativeArchivePayload, ids: Record<string, string>, projections: Map<string, AtomicGenerationRuntimeProjection>): CreativeMutation[] {
  const projectId = p.project.sourceId, workspaceId = p.sessions[0]!.value.workspaceId
  const records: CreativeMutation[] = [
    { kind: 'project', id: projectId, expectedRevision: 0, value: { title: p.project.title, creationMode: p.project.creationMode, lifecycle: 'active', brief: p.project.brief, sortOrder: Date.now() } },
    { kind: 'workspace', id: workspaceId, projectId, expectedRevision: 0, value: { runtimeKind: 'hoodmagic', runtimeProfileRevision: 1, contextRevision: 1 } },
  ]
  const reference = (ref: NonNullable<CreativeSession['value']['draftContext']>[number]) => {
    if (ref.kind !== 'library_entry') return ref
    const revision = ids[`entry-revision:${ref.placementId ?? ref.id}`]
    if (!revision || (ref.placementId && ids[`placement-entry:${ref.placementId}`] !== ids[ref.id])) throw unsupported()
    return { ...ref, revision: Number(revision) }
  }
  for (const s of p.sessions) {
    const { title, draft, messages, draftContext, lifecycle, agentWork } = s.value
    const history = messages.map(m => ({ ...m, ...(m.inputReferences ? { inputReferences: m.inputReferences.map(reference) } : {}), ...(['queued', 'running'].includes(m.status ?? '') ? { status: 'reconciliation_required' } : {}) }))
    const safe: Partial<CreativeSession['value']> = { title, workspaceId, role: 'primary', draft, ...(agentWork ? {agentWork} : {}), ...(draftContext ? { draftContext: draftContext.map(reference) } : {}), ...(lifecycle ? { lifecycle } : {}) }
    records.push({ kind: 'session', id: s.id, projectId, expectedRevision: 0, value: remapCreativeIdentities({ ...safe, messages: history }, ids) as Record<string, unknown> })
  }
  for (const t of p.tasks) records.push({ kind: 'task', id: t.id, projectId, expectedRevision: 0, value: { workspaceItemId: t.workspaceItemId, taskKind: 'canvas', phase: 'committed', title: t.title, sortOrder: t.sortOrder, operationId: `restored-${t.id}`, ...(taskSession(t) ? { sessionId: taskSession(t) } : {}) } })
  for (const r of [...p.documents, ...p.links]) records.push({ kind: r.kind, id: r.id, projectId, expectedRevision: 0, value: r.value.documentKind === intentHistory ? restoreIntent(r, projections) : remapCreativeIdentities(r.value, ids) as Record<string, unknown> })
  return records
}
