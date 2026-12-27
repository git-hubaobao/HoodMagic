import { createHash, randomUUID } from 'node:crypto'
import { editLibraryFingerprint } from './EditLibraryFingerprint'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { applyEditTimeline, DEFAULT_EDIT_SETTINGS, sanitizeEditTimelineIntent, type EditTimelineAsset, type EditTimelineIntent, isWorkflowSequenceTrackTargetHandle, patchEditSequence, sanitizeEditSequence, sanitizeEditSequenceCommandPatches, type EditSequence, type EditSequencePatch, type EditSequenceSource, type WorkflowDocument } from '@hoodmagic/video-core'
import { sourceJsonValueEqual } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type {
  AdoptCanvasEditProjectRequest, CreateEditProjectRequest, EditProject, EditProjectCommand, EditProjectCommandResult,
  EditProjectOperationIdentity, EditProjectReceipt,
} from '../../shared/ipc/editProjects'
import type { EditProjectAssetMutation, EditProjectAssetReference, EditProjectAssetTarget } from '../../shared/ipc/editProjectAssets'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { atomicPublishFileIfAbsent, atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { WorkflowNotFoundError } from '../workflows/workflowRepositoryErrors'

import { sanitizeEditProjectAssetReference, type EditProjectAssets } from './EditProjectAssets'
import { isProjectFileEditCapture } from './EditProjectCapture'
import { assemblySelection, compileEditAssembly, type EditAssembly } from './EditAgentAssembly'

type SequenceChange = { type: 'snapshot'; sequence: EditSequence } | { type: 'patch'; edits: readonly EditSequencePatch[] } | { type: 'reorder'; clipIds: readonly string[] }
type Change = SequenceChange | { type: 'assets'; assets: readonly EditProjectAssetReference[] }
export type EditProjectAsset = Readonly<EditTimelineAsset>
export type AttachEditProjectToCanvas = AdoptCanvasEditProjectRequest & Readonly<{ editProjectId: string; expectedRevision: number }>
export type StoredProject = Omit<EditProject, 'canUndo' | 'canRedo'> & {
  /** Provenance only. Never sent as a writable canvas or used to replace the sequence. */
  formerCanvases?: NonNullable<EditProject['canvas']>[]
  pendingCanvasLink?: true
  pendingStandalone?: string
  undo: Change[]
  redo: Change[]
  operations: { fingerprint: unknown; receipt: EditProjectReceipt }[]
}
type Store = { version: 1; projects: StoredProject[] }
export const HISTORY_LIMIT = 100
export const editId = (parts: unknown[]): string => `edit-${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\p{Cc}]/u.test(value)
const isProjectId = (value: unknown): value is string => typeof value === 'string' && /^edit-[a-f0-9]{64}$/u.test(value)
const isRevision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const dto = ({ formerCanvases: _former, pendingCanvasLink: _pending, pendingStandalone: _attachment, undo, redo, operations: _operations, ...project }: StoredProject): EditProject =>
  ({ ...project, canUndo: undo.length > 0, canRedo: redo.length > 0 })

/** Reorder by stable identity only in a contiguous, single picture track without dependent timed content. */
function reorder(sequence: EditSequence, order: readonly string[]): { sequence: EditSequence; inverse: SequenceChange } {
  const pictures = sequence.tracks.filter(track => track.kind === 'video')
  const track = pictures[0]
  if (pictures.length !== 1 || !track || track.locked || track.hidden || track.clips.some(clip => clip.linkId || clip.transform) || sequence.tracks.some(other => other !== track && (other.clips.length || other.cues?.length)))
    throw new Error('edit_project_reorder_requires_simple_picture_track')
  const timeline = [...track.clips].sort((a, b) => a.startMs - b.startMs)
  let cursor = 0
  for (const clip of timeline) {
    if (clip.startMs !== cursor) throw new Error('edit_project_reorder_requires_contiguous_clips')
    cursor += clip.outMs - clip.inMs
  }
  const clips = new Map(track.clips.map(clip => [clip.id, clip]))
  if (order.length !== clips.size || new Set(order).size !== clips.size || order.some(id => !clips.has(id)))
    throw new Error('edit_project_reorder_invalid_clip_ids')
  const clipIds = timeline.map(clip => clip.id)
  if (sourceJsonValueEqual(order, clipIds)) throw new Error('edit_project_no_change')
  cursor = 0
  const ordered = order.map(id => {
    const clip = clips.get(id)!
    const startMs = cursor
    cursor += clip.outMs - clip.inMs
    return { ...clip, startMs }
  })
  return { sequence: { ...sequence, revision: sequence.revision + 1, tracks: sequence.tracks.map(item => item === track ? { ...track, clips: ordered } : item) },
    inverse: { type: 'reorder', clipIds } }
}

export function applyChange(sequence: EditSequence, change: SequenceChange): { sequence: EditSequence; inverse: SequenceChange } {
  if (change.type === 'snapshot') return {
    sequence: { ...change.sequence, revision: sequence.revision + 1,
      ...(sequence.version === 2 && !change.sequence.version ? { version: 2 as const, settings: sequence.settings ?? DEFAULT_EDIT_SETTINGS } : {}) },
    inverse: { type: 'snapshot', sequence },
  }
  if (change.type === 'reorder') return reorder(sequence, change.clipIds)
  const result = patchEditSequence(sequence, sequence.revision, change.edits)
  for (const track of sequence.tracks) if (track.locked && !sourceJsonValueEqual(track, result.sequence.tracks.find(item => item.id === track.id)))
    throw new Error('edit_project_track_locked')
  if (sourceJsonValueEqual(sequence.tracks, result.sequence.tracks)) throw new Error('edit_project_no_change')
  return { sequence: result.sequence, inverse: sequence.version === 2 || change.edits.length > 1 && change.edits.some(edit => 'splitAtMs' in edit) ? { type: 'snapshot', sequence } : { type: 'patch', edits: result.inverse } }
}

const missingFile = (error: unknown) => isRecord(error) && error.code === 'ENOENT'

async function readStore(filePath: string): Promise<Store> {
  let value: Store
  try { value = JSON.parse(await readFile(filePath, 'utf8')) as Store }
  catch (error) { if (missingFile(error)) return { version: 1, projects: [] }; throw error }
  if (value?.version !== 1 || !Array.isArray(value.projects) || new Set(value.projects.map(project => project.id)).size !== value.projects.length ||
    value.projects.some(project => !isProjectId(project.id) || !sanitizeEditSequence(project.sequence) || project.sequence.id !== project.id ||
      project.sequence.revision !== project.revision || project.assets !== undefined && (!Array.isArray(project.assets) ||
        project.assets.some(asset => !sanitizeEditProjectAssetReference(asset)) || new Set(project.assets.map(asset => asset.id)).size !== project.assets.length) || !Array.isArray(project.undo) || !Array.isArray(project.redo) || !Array.isArray(project.operations)))
    throw new Error('edit_project_store_invalid')
  return value
}

// A workflow can be deleted before the editor service has been instantiated.
// Bind notifications to the store, not to the lifetime of an editor window.
const observers = new Map<string, Set<(project: EditProject) => void>>()
function publish(path: string, project: EditProject) {
  for (const listener of observers.get(path) ?? []) {
    try { listener(project) } catch { /* A notification cannot invalidate a durable commit. */ }
  }
}

/** Graph lock -> project lock. Called only after the graph commit, including a
 * journal retry. A late retry must not clear a newer binding, even on this board. */
export async function detachRemovedEditProjects(directory: string, graph: WorkflowDocument, removed: ReadonlySet<string>, before?: WorkflowDocument) {
  const path = resolve(directory, 'edit-projects', 'projects.json')
  const changed = await serializeJsonPathOperation(path, async () => {
    const store = await readStore(path), updates: EditProject[] = []
    for (const [i, project] of store.projects.entries()) {
      const link = project.canvas
      if (!link || link.workflowId !== graph.id || link.workflowOwnerId !== graph.projectId || !removed.has(link.nodeId)) continue
      const node = graph.nodes.find(n => n.id === link.nodeId)
      if (node && (node.type !== 'edit_sequence' || node.data.editProjectId)) continue
      if (project.pendingCanvasLink) {
        // A failed preparation is not an adopted document. Only a committed
        // alias observed immediately before deletion can settle a pending write.
        const prior = before?.nodes.find(n => n.id === link.nodeId)
        if (prior?.type !== 'edit_sequence' || prior.data.editProjectId !== project.id) continue
      }
      const { canvas: _canvas, pendingStandalone: _token, pendingCanvasLink: _pending, ...detached } = project
      const past = detached.formerCanvases ??= []
      if (!past.some(item => sourceJsonValueEqual(item, link))) past.push(link)
      store.projects[i] = detached
      updates.push(dto(detached))
    }
    if (updates.length) await atomicWriteJson(path, store)
    return updates
  })
  for (const project of changed) publish(path, project)
}

/** Owns authoritative sequences, history and operation results. The graph stores only identity plus an untouched recovery snapshot. */
export class EditProjectService {
  private readonly filePath: string
  constructor(private readonly directory: string, private readonly graph: Pick<WorkflowRepository, 'adoptEditProject' | 'getWorkflow'> & Partial<Pick<WorkflowRepository, 'withWorkflowLock' | 'withWorkflowSubmission'>>,
    private readonly now = () => new Date().toISOString(),
    private readonly resolveAsset?: (assetId: string, sourceNodeId?: string) => Promise<EditProjectAsset>,
    private readonly assets?: Pick<EditProjectAssets, 'resolveForClip'>,
    private readonly defaultSize?: () => Promise<{ width: number; height: number }>) {
    this.filePath = resolve(directory, 'edit-projects', 'projects.json')
  }

  observe(callback: (project: EditProject) => void): () => void {
    const listeners = observers.get(this.filePath) ?? new Set<(project: EditProject) => void>()
    observers.set(this.filePath, listeners)
    listeners.add(callback)
    return () => {
      listeners.delete(callback)
      if (!listeners.size && observers.get(this.filePath) === listeners) observers.delete(this.filePath)
    }
  }

  private publish(project: EditProject) { publish(this.filePath, project) }

  private read() { return readStore(this.filePath) }

  private async save(store: Store): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true })
    await atomicWriteJson(this.filePath, store)
  }

  private async confirmLink(id: string, target: Pick<AdoptCanvasEditProjectRequest, 'workflowId' | 'nodeId'>): Promise<EditProject> {
    const result = await serializeJsonPathOperation(this.filePath, async () => {
      const store = await this.read()
      const project = store.projects.find(item => item.id === id)
      if (!project || project.deletedAt) throw new Error('edit_project_not_found')
      if (project.canvas?.workflowId !== target.workflowId || project.canvas.nodeId !== target.nodeId)
        throw new Error('edit_project_canvas_link_conflict')
      const wasPending = project.pendingCanvasLink
      if (wasPending) { delete project.pendingCanvasLink; delete project.pendingStandalone; await this.save(store) }
      return { project: dto(project), wasPending }
    })
    if (result.wasPending) this.publish(result.project)
    return result.project
  }

  private async recover(project: StoredProject): Promise<EditProject | undefined> {
    if (!project.pendingCanvasLink) {
      const link = project.canvas
      if (!link || !this.graph.withWorkflowLock) return dto(project)
      // Repair older stores and an interruption between the two atomic writes.
      // A missing/unreadable board is not proof that a node was deleted.
      return this.graph.withWorkflowLock(link.workflowId, async workflow => {
        if (workflow.projectId !== link.workflowOwnerId) throw new Error('edit_project_canvas_link_conflict')
        const node = workflow.nodes.find(n => n.id === link.nodeId)
        if (node?.type === 'edit_sequence' && node.data.editProjectId === project.id) return dto(project)
        if (!node || node.type === 'edit_sequence' && !node.data.editProjectId)
          await detachRemovedEditProjects(this.directory, workflow, new Set([link.nodeId]))
        const current = (await this.read()).projects.find(p => p.id === project.id)
        if (!current || current.pendingCanvasLink || sourceJsonValueEqual(current.canvas, link)) throw new Error('edit_project_canvas_link_conflict')
        return dto(current)
      })
    }
    if (!project.canvas) throw new Error('edit_project_store_invalid')
    if (project.pendingStandalone) {
      // A failed attachment must not hide a pre-existing standalone document.
      // Wait for the graph writer before deciding whether to roll back the link.
      const canvas = project.canvas
      const settle = async (workflow?: WorkflowDocument) => {
        const node = workflow?.nodes.find(item => item.id === canvas.nodeId)
        if (workflow?.projectId === canvas.workflowOwnerId && node?.type === 'edit_sequence' && node.data.editProjectId === project.id)
          return this.confirmLink(project.id, project.canvas!)
        return serializeJsonPathOperation(this.filePath, async () => {
          const store = await this.read()
          const current = store.projects.find(item => item.id === project.id)
          if (!current) throw new Error('edit_project_not_found')
          if (current.pendingStandalone === project.pendingStandalone) {
            const { canvas: _canvas, pendingStandalone: _token, pendingCanvasLink: _pending, ...original } = current
            store.projects[store.projects.indexOf(current)] = original
            await this.save(store)
            return dto(original)
          }
          if (current.pendingCanvasLink) throw new Error('edit_project_canvas_link_conflict')
          return dto(current)
        })
      }
      if (!this.graph.withWorkflowLock) throw new Error('edit_project_source_graph_unavailable')
      try { return await this.graph.withWorkflowLock(canvas.workflowId, settle) }
      catch (error) { if (error instanceof WorkflowNotFoundError) return settle(); throw error }
    }
    try {
      const workflow = await this.graph.getWorkflow(project.canvas.workflowId)
      const node = workflow.nodes.find(item => item.id === project.canvas!.nodeId)
      if (workflow.projectId === project.canvas.workflowOwnerId && node?.type === 'edit_sequence' && node.data.editProjectId === project.id)
        return this.confirmLink(project.id, project.canvas!)
    } catch (error) { if (!(error instanceof WorkflowNotFoundError)) throw error }
    return undefined
  }

  async lifecycle(input: import('../../shared/ipc/editProjects').EditLifecycle): Promise<void> {
    if (!isRecord(input) || !hasExactKeys(input, ['action','editProjectId','operationId','expectedRevision']) ||
        !isProjectId(input.editProjectId) || !isId(input.operationId) || !isRevision(input.expectedRevision) ||
        !['trash','restore','purge'].includes(input.action)) throw new Error('edit_project_request_invalid')
    const result = await serializeJsonPathOperation(this.filePath, async () => {
      const store = await this.read()
      const p = store.projects.find(item => item.id === input.editProjectId)
      if (!p || p.pendingCanvasLink || p.canvas) throw new Error('edit_project_unavailable_or_linked')
      const previous = p.operations.find(item => item.receipt.operationId === input.operationId)
      const fingerprint = { type: input.action, operationId: input.operationId, editProjectId: p.id, expectedRevision: input.expectedRevision }
      if (previous && sourceJsonValueEqual(previous.fingerprint, fingerprint)) return dto(p)
      if (previous || p.revision !== input.expectedRevision || !!p.deletedAt !== (input.action !== 'trash') ||
          !Number.isSafeInteger(p.revision + 1)) throw new Error('edit_project_revision_conflict')
      if (input.action === 'purge') {
        store.projects.splice(store.projects.indexOf(p), 1)
        await this.save(store)
        const upgrade = p.operations.find(({ fingerprint: f }) => isRecord(f) && (f.type === 'timeline' || f.upgradeSequence === true))
        if (upgrade) {
          const backup = p.id + '-r' + (upgrade.receipt.resultingRevision - 1) + '.json'
          await unlink(join(dirname(this.filePath), 'legacy-backups', backup)).catch(error => {
            if (!missingFile(error)) console.warn('[edit] backup_cleanup_pending')
          })
        }
        return
      }
      const revision = p.revision + 1, updatedAt = this.now()
      const next = { ...p, revision, updatedAt, sequence: { ...p.sequence, revision } }
      if (input.action === 'trash') next.deletedAt = updatedAt
      else delete next.deletedAt
      next.operations.push({ fingerprint, receipt: { operationId: input.operationId, editProjectId: p.id, resultingRevision: revision } })
      store.projects[store.projects.indexOf(p)] = next
      await this.save(store)
      return dto(next)
    })
    if (result) this.publish(result)
  }

  async list(includeTrash = false): Promise<readonly EditProject[]> {
    const projects = await Promise.all((await this.read()).projects.filter(p => includeTrash || !p.deletedAt).map(project => this.recover(project)))
    return projects.filter((project): project is EditProject => Boolean(project)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  }

  /** Delivery verification must never recover a pending Canvas link or write to disk. */
  async inspectSaved(id: string): Promise<EditProject> {
    if (!isProjectId(id)) throw new Error('edit_project_id_invalid')
    const project = (await this.read()).projects.find(item => item.id === id)
    if (!project || project.deletedAt || project.pendingCanvasLink || project.pendingStandalone) throw new Error('edit_project_not_found')
    return dto(project)
  }

  async get(id: string): Promise<EditProject> {
    if (!isProjectId(id)) throw new Error('edit_project_id_invalid')
    const candidate = (await this.read()).projects.find(item => item.id === id)
    const project = candidate && !candidate.deletedAt && await this.recover(candidate)
    if (!project || project.deletedAt) throw new Error('edit_project_not_found')
    return project
  }

  /** Snapshot linked projects into an export copy only. The live graph and its recovery copy are never rewritten. */
  async forCanvasCapture(workflow: WorkflowDocument, onlyNodeId?: string): Promise<WorkflowDocument> {
    if (isProjectFileEditCapture() && !onlyNodeId) return workflow
    if (!workflow.nodes.some(node => node.type === 'edit_sequence' && node.data.editProjectId)) return workflow
    const stored = await this.read()
    return { ...workflow, nodes: workflow.nodes.map(node => {
      if (node.type !== 'edit_sequence' || !node.data.editProjectId || onlyNodeId && node.id !== onlyNodeId) return node
      const project = stored.projects.find(item => item.id === node.data.editProjectId)
      if (!project || project.canvas?.workflowId !== workflow.id || project.canvas.workflowOwnerId !== workflow.projectId || project.canvas.nodeId !== node.id)
        throw new WorkbenchInputError('edit_project_capture_link_unavailable', 'The authoritative edit project is unavailable. Its old snapshot was not exported as current content.')
      if (project.sequence.version === 2) throw new WorkbenchInputError('edit_project_capture_requires_v2_writer',
        'This template or portable package cannot preserve the new timeline format. The original project was not changed.')
      // Existing portable graphs require regular clips to have a verifiable source
      // node and edge. Do not publish a stale snapshot or manufacture graph topology.
      for (const track of project.sequence.tracks) for (const { source } of track.clips) {
        if (source.output) continue
        if (!workflow.edges.some(edge => edge.sourceNodeId === source.nodeId && edge.targetNodeId === node.id && edge.targetHandle === 'sequenceMedia') ||
            !workflow.nodes.some(item => (item.type === 'image_asset' || item.type === 'audio_asset' || item.type === 'video_asset') && item.id === source.nodeId && item.data.assetId === source.assetId))
          throw new WorkbenchInputError('edit_project_capture_requires_canvas_sources', 'This export can carry only timeline clips with exact connected Canvas sources. The original timeline was not changed.')
      }
      return { ...node, data: { name: project.name, sequence: project.sequence } }
    }) }
  }

  async create(request: CreateEditProjectRequest): Promise<EditProject> {
    if (!isRecord(request) || !hasExactKeys(request, ['operationId', 'name']) || !isId(request.operationId) ||
      typeof request.name !== 'string' || !request.name.trim() || request.name.length > 500 || /[\p{Cc}]/u.test(request.name))
      throw new Error('edit_project_create_invalid')
    const id = editId(['standalone', request.operationId]), name = request.name.trim()
    const result = await serializeJsonPathOperation(this.filePath, async () => {
      const store = await this.read()
      const previous = store.projects.find(item => item.id === id)
      if (previous) {
        if (previous.deletedAt || previous.name !== name) throw new Error('edit_project_operation_identity_conflict')
        return { project: dto(previous), created: false }
      }
      const time = this.now()
      const project: StoredProject = { id, name, revision: 0, sequence: { id, revision: 0,
        tracks: [{ id: `${id}-picture`, kind: 'video', clips: [] }] },
        createdAt: time, updatedAt: time, undo: [], redo: [], operations: [] }
      store.projects.push(project)
      await this.save(store)
      return { project: dto(project), created: true }
    })
    if (result.created && this.defaultSize) {
      const size = await this.defaultSize()
      if (size.width !== DEFAULT_EDIT_SETTINGS.width || size.height !== DEFAULT_EDIT_SETTINGS.height) {
        const { project } = await this.apply({ type: 'timeline', editProjectId: id, expectedRevision: 0,
          operationId: editId(['initial-settings', id]), edit: { kind: 'settings', settings: { ...DEFAULT_EDIT_SETTINGS, ...size } } })
        return project
      }
    }
    if (result.created) this.publish(result.project)
    return result.project
  }

  /** Link an empty board node to this document. No conversion, clone or revision reset. */
  async attachToCanvas(request: AttachEditProjectToCanvas): Promise<EditProject> {
    if (!isRecord(request) || !hasExactKeys(request, ['workflowId', 'nodeId', 'expectedGraphRevision', 'editProjectId', 'expectedRevision']) ||
        !isProjectId(request.editProjectId) || !isRevision(request.expectedRevision) || !isId(request.workflowId) ||
        !isId(request.nodeId) || !isRevision(request.expectedGraphRevision)) throw new Error('edit_project_attachment_invalid')
    const { editProjectId, expectedRevision, ...target } = request
    await this.get(editProjectId)
    const id = await this.graph.adoptEditProject(target, (workflow, node) => serializeJsonPathOperation(this.filePath, async () => {
      const store = await this.read()
      const project = store.projects.find(item => item.id === editProjectId)
      if (!project || project.deletedAt) throw new Error('edit_project_not_found')
      const sequence = sanitizeEditSequence(node.data.sequence)
      if (!sequence) throw new Error('edit_project_legacy_sequence_invalid')
      const canvas = { workflowId: workflow.id, workflowOwnerId: workflow.projectId, nodeId: node.id, legacySequenceRevision: sequence.revision }
      if (node.data.editProjectId === editProjectId && sourceJsonValueEqual(project.canvas, canvas)) return project.id
      if (node.data.editProjectId || project.canvas || project.pendingCanvasLink || store.projects.some(item =>
        item.canvas?.workflowId === workflow.id && item.canvas.nodeId === node.id)) throw new Error('edit_project_canvas_link_conflict')
      if (project.revision !== expectedRevision) throw new Error('edit_project_revision_conflict')
      if (sequence.revision !== 0 || sequence.version || sequence.tracks.some(track => track.clips.length || track.cues?.length) ||
          workflow.edges.some(edge => edge.targetNodeId === node.id && isWorkflowSequenceTrackTargetHandle(edge.targetHandle) ||
            edge.sourceNodeId === node.id && edge.sourceHandle === 'sequence' && edge.targetHandle === 'localMedia'))
        throw new Error('edit_project_attachment_requires_empty_node')
      Object.assign(project, { canvas, pendingCanvasLink: true, pendingStandalone: randomUUID() })
      await this.save(store)
      return project.id
    }))
    return this.confirmLink(id, request)
  }

  async adoptCanvas(request: AdoptCanvasEditProjectRequest): Promise<EditProject> {
    if (!isRecord(request) || !hasExactKeys(request, ['workflowId', 'nodeId', 'expectedGraphRevision']) ||
      !isId(request.workflowId) || !isId(request.nodeId) || !isRevision(request.expectedGraphRevision)) throw new Error('edit_project_adoption_invalid')
    // Graph lock -> project lock. No project-store write callback takes a graph lock.
    const id = await this.graph.adoptEditProject(request, (workflow, node) => serializeJsonPathOperation(this.filePath, async () => {
      const store = await this.read()
      const sequence = sanitizeEditSequence(node.data.sequence)
      if (!sequence) throw new Error('edit_project_legacy_sequence_invalid')
      if (!node.data.editProjectId && (sequence.tracks.some(track => track.clips.some(clip => clip.source.output)) ||
        workflow.edges.some(edge => edge.targetNodeId === node.id && isWorkflowSequenceTrackTargetHandle(edge.targetHandle) ||
          edge.sourceNodeId === node.id && edge.sourceHandle === 'sequence' && edge.targetHandle === 'localMedia')))
        throw new Error('edit_project_legacy_recipe_requires_canvas')
      const canvas = { workflowId: workflow.id, workflowOwnerId: workflow.projectId, nodeId: node.id, legacySequenceRevision: sequence.revision }
      const existing = store.projects.find(item => item.canvas?.workflowId === workflow.id && item.canvas.nodeId === node.id)
      // Canvas undo restores only a legacy shell. An explicit open may reclaim
      // its own detached document, never steal it from another live node.
      const former = !existing && !node.data.editProjectId ? store.projects.find(p => p.formerCanvases?.some(c => sourceJsonValueEqual(c, canvas))) : undefined
      if (former) {
        if (former.deletedAt || former.canvas || former.pendingCanvasLink) throw new Error('edit_project_canvas_link_conflict')
        Object.assign(former, { canvas, pendingCanvasLink: true, pendingStandalone: randomUUID() })
        await this.save(store)
        return former.id
      }
      const projectId = existing?.id ?? editId(['legacy', canvas.workflowId, canvas.workflowOwnerId, canvas.nodeId, canvas.legacySequenceRevision])
      if ((node.data.editProjectId && node.data.editProjectId !== projectId) || (existing?.pendingStandalone && !node.data.editProjectId))
        throw new Error('edit_project_canvas_link_conflict')
      const previous = store.projects.find(item => item.id === projectId)
      if (previous) {
        if (!sourceJsonValueEqual(previous.canvas, canvas)) throw new Error('edit_project_canvas_link_conflict')
        return projectId
      }
      if (node.data.editProjectId) throw new Error('edit_project_linked_project_missing')
      const time = this.now()
      store.projects.push({ id: projectId, name: node.data.name, revision: sequence.revision, sequence: { ...sequence, id: projectId }, canvas,
        createdAt: time, updatedAt: time, pendingCanvasLink: true, undo: [], redo: [], operations: [] })
      await this.save(store)
      return projectId
    }))
    return this.confirmLink(id, request)
  }

  async getOperation(identity: EditProjectOperationIdentity): Promise<EditProjectReceipt | undefined> {
    if (!isRecord(identity) || !hasExactKeys(identity, ['editProjectId', 'operationId']) || !isProjectId(identity.editProjectId) || !isId(identity.operationId))
      throw new Error('edit_project_operation_invalid')
    const project = (await this.read()).projects.find(item => item.id === identity.editProjectId)
    return project?.operations.find(entry => entry.receipt.operationId === identity.operationId)?.receipt
  }

  /** Main-only: inputs have already been admitted from exact local library placements. */
  async assemble(input: EditAssembly, operationId: string, selected: readonly EditProjectAssetReference[],
    canvas: EditProject['canvas'], signal: AbortSignal): Promise<EditProjectCommandResult> {
    if (!/^assembly-[a-f0-9]{64}$/u.test(operationId) || !isProjectId(input.editProjectId) ||
        !isRevision(input.expectedRevision) || selected.some(asset => !sanitizeEditProjectAssetReference(asset)))
      throw new Error('edit_project_command_invalid')
    const result = await serializeJsonPathOperation(this.filePath, async () => {
      signal.throwIfAborted()
      const store = await this.read()
      const project = store.projects.find(item => item.id === input.editProjectId && !item.deletedAt && !item.pendingCanvasLink)
      if (!project || !sourceJsonValueEqual(canvas, project.canvas)) throw new Error('edit_project_canvas_link_conflict')
      const previous = project.operations.find(row => row.receipt.operationId === operationId)
      if (previous) {
        const marker = project.operations.find(row => row.receipt.operationId === operationId + ':1')?.fingerprint
        if (!isRecord(marker) || marker.selection !== assemblySelection(input, canvas))
          throw new Error('edit_project_operation_identity_conflict')
        return { project: dto(project), receipt: previous.receipt, duplicate: true }
      }
      if (project.revision !== input.expectedRevision) throw new Error('edit_project_revision_conflict')
      const batch = compileEditAssembly(dto(project), input, operationId, selected)
      if (batch.steps.some(step => project.operations.some(row => row.receipt.operationId === step.receipt.operationId)))
        throw new Error('edit_project_operation_identity_conflict')
      if (!project.sequence.version) {
        const directory = join(dirname(this.filePath), 'legacy-backups')
        await mkdir(directory, { recursive: true })
        await atomicPublishFileIfAbsent(join(directory, project.id + '-r' + project.revision + '.json'), Buffer.from(JSON.stringify(project, null, 2)))
      }
      // The last native step is the public receipt. Earlier steps never become separately visible.
      const last = batch.steps.at(-1)!
      last.fingerprint = { ...(last.fingerprint as Record<string, unknown>), operationId }
      last.receipt = { ...last.receipt, operationId }
      project.undo.push({ type: 'snapshot', sequence: project.sequence })
      if (project.undo.length > HISTORY_LIMIT) project.undo.shift()
      project.redo.length = 0
      project.operations.push(...batch.steps)
      Object.assign(project, { sequence: batch.sequence, revision: batch.sequence.revision, assets: batch.assets, updatedAt: this.now() })
      signal.throwIfAborted()
      await this.save(store)
      return { project: dto(project), receipt: last.receipt, duplicate: false }
    })
    if (!result.duplicate) this.publish(result.project)
    return result
  }

  async apply(command: EditProjectCommand): Promise<EditProjectCommandResult> {
    if (!isRecord(command) || !isProjectId(command.editProjectId) || !isId(command.operationId) || !isRevision(command.expectedRevision))
      throw new Error('edit_project_command_invalid')
    const keys = ['editProjectId', 'operationId', 'expectedRevision', 'type']
    let change: SequenceChange | undefined
    let timeline: EditTimelineIntent | undefined
    let insertAssetId: string | undefined
    let graphRequest: Extract<EditProjectCommand, { type: 'appendCanvasSource' }> | undefined
    if (command.type === 'timeline' && hasExactKeys(command, [...keys, 'edit'])) {
      timeline = sanitizeEditTimelineIntent(command.edit)
      if (!timeline) throw new Error('edit_project_timeline_command_invalid')
    } else if (command.type === 'patch' && hasExactKeys(command, [...keys, 'edits'], ['upgradeSequence']) &&
        (!Object.hasOwn(command, 'upgradeSequence') || command.upgradeSequence === true)) {
      const edits = sanitizeEditSequenceCommandPatches(command.edits)
      // Source identities may enter only through Main resolvers, never through a renderer or Agent patch.
      if (!edits || edits.some(edit => 'insertClip' in edit || 'clipChanges' in edit)) throw new Error('edit_project_patch_invalid')
      change = { type: 'patch', edits }
    } else if (command.type === 'reorder' && hasExactKeys(command, [...keys, 'clipIds']) && Array.isArray(command.clipIds) &&
      command.clipIds.length <= 1000 && command.clipIds.every(isId)) change = { type: 'reorder', clipIds: [...command.clipIds] }
    else if (command.type === 'appendAsset' && hasExactKeys(command, [...keys, 'assetId']) && isId(command.assetId)) insertAssetId = command.assetId
    else if (command.type === 'appendCanvasSource' && hasExactKeys(command, [...keys, 'workflowId', 'sourceNodeId', 'expectedGraphRevision']) &&
      isId(command.workflowId) && isId(command.sourceNodeId) && isRevision(command.expectedGraphRevision)) graphRequest = command
    else if ((command.type !== 'undo' && command.type !== 'redo') || !hasExactKeys(command, keys)) throw new Error('edit_project_command_invalid')
    await this.get(command.editProjectId)
    const mutate = (workflow?: WorkflowDocument) => serializeJsonPathOperation(this.filePath, async () => {
      const store = await this.read()
      const project = store.projects.find(item => item.id === command.editProjectId)
      if (!project || project.deletedAt || project.pendingCanvasLink) throw new Error('edit_project_not_found')
      const previous = project.operations.find(entry => entry.receipt.operationId === command.operationId)
      if (previous) {
        if (!sourceJsonValueEqual(previous.fingerprint, command)) throw new Error('edit_project_operation_identity_conflict')
        return { project: dto(project), receipt: previous.receipt, duplicate: true }
      }
      if (project.revision !== command.expectedRevision || !Number.isSafeInteger(project.revision + 1))
        throw new Error(`edit_project_revision_conflict: expected ${command.expectedRevision}, current ${project.revision}`)
      if (graphRequest) {
        if (!workflow || workflow.revision !== graphRequest.expectedGraphRevision) throw new Error('edit_project_source_graph_revision_conflict')
        const canvas = project.canvas
        const timeline = workflow.nodes.find(node => node.id === canvas?.nodeId)
        if (!canvas || canvas.workflowId !== workflow.id || canvas.workflowOwnerId !== workflow.projectId ||
          timeline?.type !== 'edit_sequence' || timeline.data.editProjectId !== project.id) throw new Error('edit_project_canvas_link_conflict')
        const source = workflow.nodes.find(node => node.id === graphRequest!.sourceNodeId)
        if ((source?.type !== 'image_asset' && source?.type !== 'video_asset' && source?.type !== 'audio_asset') || source.data.placeholder ||
          !workflow.edges.some(edge => edge.sourceNodeId === source.id && edge.targetNodeId === timeline.id && edge.targetHandle === 'sequenceMedia'))
          throw new Error('edit_project_source_not_connected')
        insertAssetId = source.data.assetId
      }
      if (insertAssetId) {
        const asset = await this.resolveAsset?.(insertAssetId, graphRequest?.sourceNodeId)
        if (!asset || asset.source.assetId !== insertAssetId || graphRequest && asset.source.nodeId !== graphRequest.sourceNodeId) throw new Error('edit_project_asset_unavailable')
        const trackKind = asset.kind === 'audio' ? 'audio' : 'video'
        const track = project.sequence.tracks.find(item => item.kind === trackKind)
        const startMs = (track?.clips ?? []).reduce((end, clip) => Math.max(end, clip.startMs + clip.outMs - clip.inMs), 0)
        const outMs = asset.kind === 'image' ? Math.min(3000, asset.source.durationMs) : asset.source.durationMs
        const clipId = editId([project.id, command.operationId, 'clip'])
        change = { type: 'patch', edits: [{ trackId: track?.id ?? `${project.id}-${trackKind}`, trackKind,
          insertClip: { id: clipId, source: asset.source, startMs, inMs: 0, outMs, muted: false } }] }
      }
      const isUndo = command.type === 'undo', isRedo = command.type === 'redo'
      const inverseTarget = isUndo ? project.redo : project.undo
      const effective = change ?? (isUndo ? project.undo : project.redo).at(-1)
      let next: { sequence: EditSequence; inverse: Change }
      const upgrades = Boolean(timeline || command.type === 'patch' && command.upgradeSequence)
      const legacy = upgrades && project.sequence.version !== 2
      const original = legacy ? { ...project.sequence, version: 2 as const, settings: DEFAULT_EDIT_SETTINGS } : project.sequence
      if (legacy && !sanitizeEditSequence(original)) throw new Error('edit_project_legacy_migration_invalid')
      if (timeline) {
        const detachId = timeline.kind === 'detach' ? timeline.clipId : undefined
        const detached = detachId ? project.sequence.tracks.flatMap(track => track.clips).find(clip => clip.id === detachId) : undefined
        const assetId = timeline.kind === 'place' ? timeline.assetId : detached?.source.assetId
        const reference = project.assets?.find(item => item.id === assetId)
        const asset = reference ? await this.assets?.resolveForClip(reference)
          : assetId && timeline.kind === 'detach' ? await this.resolveAsset?.(assetId, detached?.source.nodeId) : undefined
        const sequence = applyEditTimeline(original, timeline, key => editId([project.id, command.operationId, key]), asset)
        if (sourceJsonValueEqual(project.sequence.tracks, sequence.tracks) && sourceJsonValueEqual(project.sequence.settings, sequence.settings))
          throw new Error('edit_project_no_change')
        next = { sequence, inverse: { type: 'snapshot', sequence: original } }
      } else {
        if (!effective) throw new Error('edit_project_history_empty')
        if (effective.type === 'assets') {
          next = { sequence: { ...project.sequence, revision: project.revision + 1 }, inverse: { type: 'assets', assets: project.assets ?? [] } }
          Object.assign(project, { assets: effective.assets })
        } else next = applyChange(original, effective)
      }
      if (!sanitizeEditSequence(next.sequence)) throw new Error('edit_project_sequence_invalid')
      if (legacy) {
        const directory = join(dirname(this.filePath), 'legacy-backups')
        await mkdir(directory, { recursive: true })
        await atomicPublishFileIfAbsent(join(directory, `${project.id}-r${project.revision}.json`), Buffer.from(JSON.stringify(project, null, 2)))
      }
      if (isUndo) project.undo.pop()
      else if (isRedo) project.redo.pop()
      else project.redo.length = 0
      inverseTarget.push(next.inverse)
      if (inverseTarget.length > HISTORY_LIMIT) inverseTarget.shift()
      const receipt: EditProjectReceipt = { editProjectId: project.id, operationId: command.operationId, resultingRevision: next.sequence.revision }
      Object.assign(project, { sequence: next.sequence, revision: next.sequence.revision, updatedAt: this.now() })
      project.operations.push({ fingerprint: command, receipt })
      await this.save(store)
      return { project: dto(project), receipt, duplicate: false }
    })
    // Asset publication takes the content lease before the graph and project locks.
    const result = graphRequest
      ? await withContentPublication(this.directory, () => this.runWithSourceGraph(graphRequest.workflowId, mutate))
      : insertAssetId || timeline?.kind === 'place' || timeline?.kind === 'detach' ? await withContentPublication(this.directory, mutate) : await mutate()
    if (!result.duplicate) this.publish(result.project)
    return result
  }
  async getAsset(target: EditProjectAssetTarget) {
    if (!isRecord(target) || !isId(target.assetId) || !isRevision(target.expectedRevision)) throw new Error('edit_project_asset_request_invalid')
    const project = await this.get(target.editProjectId)
    if (project.revision !== target.expectedRevision) throw new Error('edit_project_revision_conflict')
    const reference = project.assets?.find(asset => asset.id === target.assetId)
    if (!reference) throw new Error('edit_project_asset_not_found')
    return reference
  }

  /** Two-phase Main-only command: prepare originals without holding the project lock, then CAS and persist once. */
  async mutateAssets(request: EditProjectAssetMutation, fingerprint: unknown, authorize: () => void,
    prepare: (project: EditProject) => Promise<{ add: readonly EditProjectAssetReference[] } | { remove: string } | { repair: true } | undefined>) {
    if (!isRecord(request) || !isProjectId(request.editProjectId) || !isId(request.operationId) || !isRevision(request.expectedRevision))
      throw new Error('edit_project_asset_request_invalid')
    const { editProjectId, operationId, expectedRevision } = request
    const identity = { editProjectId, operationId }
    const frozen = editLibraryFingerprint(fingerprint)
    const check = (project: StoredProject) => {
      const previous = project.operations.find(item => item.receipt.operationId === operationId)
      if (previous) {
        if (!sourceJsonValueEqual(editLibraryFingerprint(previous.fingerprint), frozen)) throw new Error('edit_project_operation_identity_conflict')
        return { project: dto(project), receipt: previous.receipt, duplicate: true }
      }
      if (project.revision !== expectedRevision || !Number.isSafeInteger(project.revision + 1)) throw new Error('edit_project_revision_conflict')
      return undefined
    }
    await this.get(editProjectId)
    const find = (store: Store) => {
      const project = store.projects.find(item => item.id === editProjectId && !item.pendingCanvasLink)
      if (!project || project.deletedAt) throw new Error('edit_project_not_found')
      return project
    }
    return serializeJsonPathOperation(join(dirname(this.filePath), `asset-command-${editId([editProjectId, operationId])}`), async () => {
      authorize()
      const initial = find(await this.read())
      const receipt = check(initial)
      if (receipt) return receipt
      const mutation = await prepare(dto(initial))
      if (!mutation) return undefined
      const result = await serializeJsonPathOperation(this.filePath, async () => {
        authorize()
        const store = await this.read()
        const project = find(store)
        const duplicate = check(project)
        if (duplicate) return duplicate
        const previous = project.assets ?? []
        let next = previous
        if ('add' in mutation) {
          const assets = new Map(previous.map(asset => [asset.id, asset]))
          for (const item of mutation.add) {
            if (!sanitizeEditProjectAssetReference(item)) throw new Error('edit_project_asset_reference_invalid')
            if (!assets.has(item.id)) assets.set(item.id, item)
          }
          if (assets.size > 1000) throw new Error('edit_project_asset_limit')
          next = [...assets.values()]
        } else if ('remove' in mutation) {
          if (!previous.some(asset => asset.id === mutation.remove)) throw new Error('edit_project_asset_not_found')
          if (project.sequence.tracks.some(track => track.clips.some(clip => clip.source.assetId === mutation.remove)))
            throw new Error('edit_project_asset_in_use')
          next = previous.filter(asset => asset.id !== mutation.remove)
        }
        if (!sourceJsonValueEqual(previous, next)) {
          project.undo.push({ type: 'assets', assets: previous })
          if (project.undo.length > HISTORY_LIMIT) project.undo.shift()
          project.redo.length = 0
        }
        const revision = project.revision + 1
        const receipt: EditProjectReceipt = { ...identity, resultingRevision: revision }
        Object.assign(project, { revision, sequence: { ...project.sequence, revision }, assets: next, updatedAt: this.now() })
        project.operations.push({ fingerprint: frozen, receipt })
        await this.save(store)
        return { project: dto(project), receipt, duplicate: false }
      })
      if (!result.duplicate) this.publish(result.project)
      return result
    })
  }

  private async runWithSourceGraph<T>(workflowId: string, mutate: (workflow: WorkflowDocument) => Promise<T>): Promise<T> {
    const { graph } = this
    if (!graph.withWorkflowLock || !graph.withWorkflowSubmission) throw new Error('edit_project_source_graph_unavailable')
    return graph.withWorkflowSubmission(workflowId, () => graph.withWorkflowLock!(workflowId, mutate))
  }

}
