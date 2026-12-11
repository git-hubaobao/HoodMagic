import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rmdir, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { editSequenceSourceKind, editSequenceSourceKey, isWorkflowSequenceTrackSourceHandle, isWorkflowSequenceTrackTargetHandle, sanitizeEditSequence, validateWorkflowConnection, type EditSequence, type EditSequenceSource, type EditSequenceOutputRef, type WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasLocalMediaIdentity, CanvasLocalMediaReceipt, CanvasLocalMediaRequest, CanvasSequenceOutputReceipt, CanvasSequencePlaybackRequest, CanvasSequencePlayback } from '../../shared/ipc/canvasLocalMedia'
import { managedContentPreviewUrl } from '../../shared/workbench/managedContentLocator'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { LocalVideoError, LocalVideoMediaService, type LocalVideoArtifact } from '../videos/LocalVideoMediaService'
import { SequenceRenderService } from '../videos/SequenceRenderService'

type Original = { nodeId: string; assetId: string; contentHash: string; filePath: string; durationMs?: number }
type ArtifactRole = 'video' | 'audio' | 'image'
type SequenceArtifactRole = Exclude<ArtifactRole, 'image'>
type ManagedArtifactFacts = Readonly<{ contentHash: string; durationMs: number }>
type ManagedArtifact = ManagedArtifactFacts & { filePath: string }
type ArtifactBinding = Readonly<{ nodeId: string; role: SequenceArtifactRole; contentId: string }>
type PreparedRenderPlan = Readonly<{ sequence: EditSequence; artifacts: readonly ArtifactBinding[] }>
type Result = Pick<CanvasLocalMediaReceipt, 'audioStatus' | 'timestampMs' | 'durationMs'>
type InputIdentity = Pick<Original, 'nodeId' | 'assetId' | 'contentHash'>
type Execution = { files: Array<{ role: ArtifactRole; file: LocalVideoArtifact }>; facts: Result; input?: InputIdentity }
type Stored = { fingerprint: string; actor: string; sequenceId?: string; recipeFingerprint?: string; actionKind?: FrozenRequest['action']['kind']; admittedAt?: number; input?: InputIdentity; receipt: CanvasLocalMediaReceipt }
type Dependencies = Readonly<{
  dataDirectory: string
  readWorkflow(id: string): Promise<WorkflowDocument>
  resolveOriginal(workflow: WorkflowDocument, nodeId: string): Promise<Original>
  resolveManagedArtifact?(contentId: string, role: SequenceArtifactRole, signal?: AbortSignal): Promise<ManagedArtifact>
  hasArchivedSequenceOriginal?(workflow: WorkflowDocument, source: EditSequenceSource): Promise<boolean>
  resolvePlayback?(workflow: WorkflowDocument, source: EditSequenceSource): Promise<string | undefined>
  importOriginal(file: LocalVideoArtifact, signal: AbortSignal): Promise<{ contentId: string }>
  saveOriginal?(contentId: string, role: ArtifactRole, authorize: Authorize, name?: string): Promise<{ assetId: string }>
  retainOriginals?(receipt: CanvasLocalMediaReceipt, artifacts: readonly { contentId: string; role: ArtifactRole }[]): Promise<void>
}>

const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex')
type Authorize = () => Promise<void>
type FrozenRequest = Omit<CanvasLocalMediaRequest, 'action'> & {
  action: Exclude<CanvasLocalMediaRequest['action'], { kind: 'run_recipe' }>
}

type PreparedRenderRequest = CanvasLocalMediaRequest & {
  action: Extract<CanvasLocalMediaRequest['action'], { kind: 'render_sequence' }>
}

const managedArtifactUnavailable = () => new LocalVideoError('local_media_artifact_unavailable')
class SequenceOutputError extends Error {
  constructor(readonly code: string) { super(code) }
}

function snapshotPreparedPlan(plan: PreparedRenderPlan): PreparedRenderPlan {
  const sequence = sanitizeEditSequence(structuredClone(plan.sequence))
  if (!sequence || plan.artifacts.length > 32) throw new LocalVideoError('invalid_parameters')
  const artifacts = new Map<string, ArtifactBinding>()
  for (const { nodeId, role, contentId } of plan.artifacts) {
    if (artifacts.has(nodeId) || (role !== 'video' && role !== 'audio')) throw new LocalVideoError('invalid_parameters')
    artifacts.set(nodeId, { nodeId, role, contentId })
  }
  const used = new Set<string>()
  for (const track of sequence.tracks) for (const { source } of track.clips) {
    if (track.kind === 'subtitle' || artifacts.get(source.nodeId)?.role !== track.kind)
      throw new Error('workflow_av_track_routes_invalid')
    used.add(source.nodeId)
  }
  if (used.size !== artifacts.size) throw new Error('workflow_av_track_routes_invalid')
  return { sequence, artifacts: [...artifacts.values()].sort((a, b) => a.nodeId < b.nodeId ? -1 : a.nodeId === b.nodeId ? 0 : 1) }
}

function projectPreparedWorkflow(workflow: WorkflowDocument, nodeId: string, plan: PreparedRenderPlan): WorkflowDocument {
  return { ...workflow,
    nodes: workflow.nodes.map(node => node.id === nodeId && node.type === 'edit_sequence'
      ? { ...node, data: { ...node.data, sequence: plan.sequence } } : node),
    edges: [...workflow.edges.filter(edge => edge.targetNodeId !== nodeId), ...plan.artifacts.map((artifact, order) => ({
      id: `prepared-media-${order}`, sourceNodeId: artifact.nodeId, sourceHandle: artifact.role,
      targetNodeId: nodeId, targetHandle: 'sequenceMedia' as const, order,
    }))],
  }
}

function resolveRecipe(workflow: WorkflowDocument, request: Pick<CanvasLocalMediaRequest, 'nodeId'>) {
  const node = workflow.nodes.find(candidate => candidate.id === request.nodeId)
  if (node?.type !== 'local_media_recipe') return undefined
  const links = workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === 'localMedia')
  if (links.length !== 1 || !validateWorkflowConnection(workflow, links[0]!).ok) return undefined
  const source = workflow.nodes.find(candidate => candidate.id === links[0]!.sourceNodeId)
  if (!source) return undefined
  const recipe = node.data.recipe
  const action: FrozenRequest['action'] | undefined = recipe.kind === 'render_sequence'
    ? (source.type === 'edit_sequence' ? { ...recipe, expectedSequenceRevision: source.data.sequence.revision } : undefined)
    : recipe
  if (!action) return undefined
  const assetIdentity = (candidate: WorkflowDocument['nodes'][number] | undefined) =>
    candidate?.type === 'video_asset' || candidate?.type === 'image_asset' || candidate?.type === 'audio_asset'
      ? [candidate.id, candidate.type, candidate.data.assetId, candidate.data.assetUrl, candidate.data.placeholder === true]
      : null
  const identity = source.type === 'edit_sequence' ? [source.id, source.data.sequence,
    [...new Set(source.data.sequence.tracks.flatMap(track => track.clips.map(clip => clip.source.nodeId)))].map(id => [
      assetIdentity(workflow.nodes.find(candidate => candidate.id === id)),
      workflow.edges.some(edge => edge.targetNodeId === source.id && edge.targetHandle === 'sequenceMedia' && edge.sourceNodeId === id),
    ])] : assetIdentity(source)
  return { nodeId: source.id, action, fingerprint: fingerprint(JSON.stringify([identity, recipe])) }
}

/** Local jobs create managed results, not graph mutations. In-doubt jobs are observation-only. */
export class CanvasLocalMediaService {
  private readonly active = new Map<string, { controller: AbortController; actor: string; task: Promise<void> }>()
  private readonly directory: string
  private closed = false

  constructor(private readonly d: Dependencies) {
    this.directory = join(resolve(d.dataDirectory), 'canvas-local-media')
  }

  private path(id: CanvasLocalMediaIdentity) {
    return join(this.directory, `${fingerprint(JSON.stringify([id.workflowId, id.operationId]))}.json`)
  }
  private async stored(path: string): Promise<Stored | undefined> {
    try { return JSON.parse(await readFile(path, 'utf8')) as Stored }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
  }
  private async project(stored: Stored, path: string, workflow: WorkflowDocument): Promise<CanvasLocalMediaReceipt> {
    const receipt = stored.receipt
    const node = workflow.nodes.find(node => node.id === receipt.nodeId)
    const active = this.active.has(path)
    return { ...receipt,
      ...(receipt.state === 'running' && !active ? { state: 'unknown', errorCode: 'local_media_interrupted' } : {}),
      ...(stored.recipeFingerprint ? { current: resolveRecipe(workflow, receipt)?.fingerprint === stored.recipeFingerprint } :
        stored.sequenceId ? { current: node?.type === 'edit_sequence' && node.data.sequence.id === stored.sequenceId &&
        !node.data.editProjectId && node.data.sequence.revision === receipt.sequenceRevision } : {}),
    }
  }

  async readSequenceFilm(id: CanvasLocalMediaIdentity & { nodeId: string }, actor: string, authorize: Authorize) {
    await authorize()
    const workflow = await this.d.readWorkflow(id.workflowId)
    const stored = await this.stored(this.path(id))
    if (stored?.actor !== actor || stored.actionKind !== 'render_sequence' || stored.receipt.state !== 'succeeded' ||
        stored.receipt.workflowId !== id.workflowId || stored.receipt.operationId !== id.operationId || stored.receipt.nodeId !== id.nodeId)
      throw new Error('local_media_original_unavailable')
    return { name: stored.receipt.name ?? workflow.name, receipt: stored.receipt }
  }

  async saveOriginal(id: CanvasLocalMediaIdentity, role: ArtifactRole, actor: string, authorize: Authorize, name?: string) {
    await authorize()
    await this.d.readWorkflow(id.workflowId)
    const stored = await this.stored(this.path(id))
    const artifact = stored?.actor === actor && stored.receipt.state === 'succeeded'
      ? stored.receipt.artifacts?.find(item => item.role === role) : undefined
    if (!artifact || !this.d.saveOriginal) throw new Error('local_media_original_unavailable')
    return withContentPublication(this.d.dataDirectory, () => this.d.saveOriginal!(artifact.contentId, role, authorize, name ?? stored?.receipt.name))
  }

  /** A read of the latest admission only. A failed/interrupted newer run never falls back to an older one. */
  async getSequenceOutput(request: { workflowId: string; nodeId: string }, authorize: Authorize): Promise<CanvasSequenceOutputReceipt | undefined> {
    await authorize()
    const workflow = await this.d.readWorkflow(request.workflowId)
    const node = workflow.nodes.find(node => node.id === request.nodeId)
    if (node?.type !== 'local_media_recipe' || node.data.recipe.kind !== 'separate_av') return undefined
    const files = await readdir(this.directory).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
      throw error
    })
    let latest: { stored: Stored; path: string; time: number } | undefined
    for (const file of files) {
      if (!/^[a-f0-9]{64}\.json$/u.test(file)) continue
      const path = join(this.directory, file)
      const stored = await this.stored(path)
      if (!stored?.recipeFingerprint || stored.receipt.workflowId !== request.workflowId || stored.receipt.nodeId !== request.nodeId ||
          (stored.actionKind && stored.actionKind !== 'separate_av')) continue
      const time = stored.admittedAt ?? (await lstat(path)).birthtimeMs
      if (!latest || time > latest.time) latest = { stored, path, time }
    }
    if (!latest) return undefined
    const receipt = await this.project(latest.stored, latest.path, workflow)
    if (!receipt.current || receipt.state !== 'succeeded') return receipt
    const artifacts = await Promise.all((receipt.artifacts ?? []).map(async artifact => {
      if (artifact.role === 'image') return artifact
      try {
        const { durationMs } = await this.resolveManagedArtifact(artifact.contentId, artifact.role)
        return { ...artifact, durationMs }
      } catch { return artifact }
    }))
    await authorize()
    return { ...receipt, artifacts }
  }

  /** The admitted job, port, and managed original together authorize a frozen binding. */
  async resolveSequenceOutput(workflow: WorkflowDocument, nodeId: string, ref: EditSequenceOutputRef,
    requireCurrent: boolean, signal?: AbortSignal): Promise<EditSequenceSource & { filePath: string }> {
    const path = this.path({ workflowId: workflow.id, operationId: ref.operationId })
    const stored = await this.stored(path)
    if (!stored?.recipeFingerprint || stored.receipt.nodeId !== nodeId || stored.receipt.workflowId !== workflow.id ||
        stored.receipt.operationId !== ref.operationId || (stored.actionKind && stored.actionKind !== 'separate_av'))
      throw new SequenceOutputError('sequence_output_operation_unavailable')
    if (requireCurrent) {
      const recipe = resolveRecipe(workflow, { nodeId })
      if (recipe?.fingerprint !== stored.recipeFingerprint || recipe.action.kind !== 'separate_av')
        throw new SequenceOutputError('sequence_output_stale')
    }
    const receipt = await this.project(stored, path, workflow)
    if (receipt.state !== 'succeeded') throw new SequenceOutputError(`sequence_output_${receipt.state}`)
    if (requireCurrent) {
      const recipe = resolveRecipe(workflow, { nodeId })!
      const input = await this.d.resolveOriginal(workflow, recipe.nodeId).catch(() => undefined)
      if (!input || (stored.input && (input.nodeId !== stored.input.nodeId || input.assetId !== stored.input.assetId ||
          input.contentHash !== stored.input.contentHash))) throw new SequenceOutputError('sequence_output_input_changed')
    }
    const role = editSequenceSourceKind(ref.port)
    if (role === 'audio' && receipt.audioStatus === 'no_track') throw new SequenceOutputError('sequence_output_no_audio_track')
    const artifact = receipt.artifacts?.find(artifact => artifact.role === role)
    if (!artifact) throw managedArtifactUnavailable()
    const facts = await this.openManagedArtifact(artifact.contentId, role, signal)
    return { ...facts, nodeId, assetId: artifact.contentId, output: ref }
  }

  async getSequencePlayback(request: CanvasSequencePlaybackRequest, authorize: Authorize): Promise<CanvasSequencePlayback> {
    await authorize()
    const workflow = await this.d.readWorkflow(request.workflowId)
    if (workflow.revision !== request.expectedGraphRevision) throw new Error('graph_revision_conflict')
    const node = workflow.nodes.find(candidate => candidate.id === request.sequenceNodeId)
    if (node?.type === 'edit_sequence' && node.data.editProjectId) throw new Error('sequence_owned_by_edit_project')
    if (node?.type !== 'edit_sequence' || node.data.sequence.revision !== request.expectedSequenceRevision)
      throw new Error('sequence_revision_conflict')
    const connected = new Set(workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === 'sequenceMedia')
      .map(edge => edge.sourceNodeId))
    const inspected = new Map<string, string | undefined>()
    const sources = []
    for (const track of node.data.sequence.tracks) {
      if (track.kind === 'subtitle') continue
      for (const clip of track.clips) {
        const { source } = clip
        if (!source.output && !connected.has(source.nodeId)) continue
        const key = editSequenceSourceKey(source)
        if (!inspected.has(key)) inspected.set(key, source.output
          ? await this.verifyFrozenOutput(workflow, source).then(() => managedContentPreviewUrl(source.assetId)).catch(() => undefined)
          : await this.d.resolvePlayback?.(workflow, source).catch(() => undefined))
        const url = inspected.get(key)
        if (url) sources.push({ clipId: clip.id, url })
      }
    }
    await authorize()
    const latest = await this.d.readWorkflow(request.workflowId)
    if (latest.revision !== workflow.revision) throw new Error('graph_revision_conflict')
    return { sources }
  }

  async getSequenceSource(request: { workflowId: string; nodeId: string; sequenceNodeId: string; expectedGraphRevision: number }, authorize: Authorize): Promise<EditSequenceSource> {
    await authorize()
    const workflow = await this.d.readWorkflow(request.workflowId)
    if (workflow.revision !== request.expectedGraphRevision) throw new Error('graph_revision_conflict')
    if (!workflow.nodes.some(node => node.id === request.sequenceNodeId && node.type === 'edit_sequence') ||
        !workflow.edges.some(edge => edge.sourceNodeId === request.nodeId && edge.targetNodeId === request.sequenceNodeId && edge.targetHandle === 'sequenceMedia'))
      throw new Error('sequence_source_not_connected')
    const { nodeId, assetId, contentHash, durationMs } = await this.d.resolveOriginal(workflow, request.nodeId)
    await authorize()
    if (!durationMs || nodeId !== request.nodeId) throw new Error('sequence_source_binding_invalid')
    return { nodeId, assetId, contentHash, durationMs }
  }

  /** Main-only: reserve this journal's identity across routes without revealing the receipt or actor. */
  hasOperationIdentity(id: CanvasLocalMediaIdentity): Promise<boolean> {
    const path = this.path(id)
    return serializeJsonPathOperation(path, async () => {
      try { await lstat(path); return true }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
    })
  }

  async get(id: CanvasLocalMediaIdentity, actor: string, authorize: Authorize) {
    await authorize()
    const workflow = await this.d.readWorkflow(id.workflowId)
    const path = this.path(id), stored = await this.stored(path)
    if (!stored || stored.actor !== actor) return undefined
    return this.project(stored, path, workflow)
  }

  async cancel(id: CanvasLocalMediaIdentity, actor: string, authorize: Authorize) {
    await authorize()
    await this.d.readWorkflow(id.workflowId)
    const active = this.active.get(this.path(id))
    if (active?.actor === actor) active.controller.abort()
  }

  /** Main-only: resolve an exact managed input for adoption, without exposing its path. */
  async resolveManagedArtifact(contentId: string, role: SequenceArtifactRole): Promise<ManagedArtifactFacts> {
    const { contentHash, durationMs } = await this.openManagedArtifact(contentId, role)
    return { contentHash, durationMs }
  }

  async verifyFrozenOutput(workflow: WorkflowDocument, source: EditSequenceSource, signal?: AbortSignal) {
    if (!source.output) throw managedArtifactUnavailable()
    if (source.archive) {
      if (!await this.d.hasArchivedSequenceOriginal?.(workflow, source))
        throw new SequenceOutputError('sequence_archive_original_unavailable')
      const facts = await this.openManagedArtifact(source.assetId, editSequenceSourceKind(source.output.port), signal)
      if (facts.contentHash !== source.contentHash || facts.durationMs !== source.durationMs)
        throw managedArtifactUnavailable()
      return { ...source, filePath: facts.filePath }
    }
    const result = await this.resolveSequenceOutput(workflow, source.nodeId, source.output, false, signal)
    if (result.assetId !== source.assetId || result.contentHash !== source.contentHash || result.durationMs !== source.durationMs)
      throw managedArtifactUnavailable()
    return result
  }

  private async openManagedArtifact(contentId: string, role: SequenceArtifactRole, signal?: AbortSignal): Promise<ManagedArtifact> {
    try {
      if ((role !== 'video' && role !== 'audio') || typeof contentId !== 'string' || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(contentId))
        throw managedArtifactUnavailable()
      const original = await this.d.resolveManagedArtifact?.(contentId, role, signal)
      if (!original || original.contentHash !== contentId.slice(0, 64) || !Number.isSafeInteger(original.durationMs) || original.durationMs <= 0)
        throw managedArtifactUnavailable()
      return original
    } catch {
      signal?.throwIfAborted()
      throw managedArtifactUnavailable()
    }
  }

  start(request: CanvasLocalMediaRequest, actor: string, authorize: Authorize): Promise<CanvasLocalMediaReceipt> {
    return this.admit(request, actor, authorize)
  }

  /** Main-only: the graph and receipt identify the real target; the plan is projected only for rendering. */
  async renderPrepared(request: PreparedRenderRequest, actor: string, authorize: Authorize,
    plan: PreparedRenderPlan): Promise<CanvasLocalMediaReceipt> {
    if (request.action.kind !== 'render_sequence') throw new LocalVideoError('invalid_parameters')
    return this.admit(structuredClone(request), actor, authorize, snapshotPreparedPlan(plan))
  }

  private async admit(request: CanvasLocalMediaRequest, actor: string, authorize: Authorize,
    plan?: PreparedRenderPlan): Promise<CanvasLocalMediaReceipt> {
    await authorize()
    const path = this.path(request)
    return serializeJsonPathOperation(path, async () => {
      const workflow = await this.d.readWorkflow(request.workflowId)
      const idFingerprint = fingerprint(JSON.stringify(plan ? [request, plan] : request))
      const previous = await this.stored(path)
      if (previous) {
        if (previous.actor !== actor || previous.fingerprint !== idFingerprint) throw new Error('local_media_identity_conflict')
        return this.project(previous, path, workflow)
      }
      if (this.closed || this.active.size) throw new Error('local_media_busy')
      if (request.expectedGraphRevision !== workflow.revision) throw new Error('graph_revision_conflict')
      const recipe = request.action.kind === 'run_recipe' ? resolveRecipe(workflow, request) : undefined
      const frozen: FrozenRequest | undefined = request.action.kind === 'run_recipe'
        ? (recipe ? { ...request, nodeId: recipe.nodeId, action: recipe.action } : undefined)
        : { ...request, action: request.action }
      if (!frozen) throw new Error('local_media_source_invalid')
      const node = workflow.nodes.find(node => node.id === frozen.nodeId)
      const sequence = node?.type === 'edit_sequence' ? node.data.sequence : undefined
      if (frozen.action.kind === 'render_sequence') {
        if (node?.type === 'edit_sequence' && node.data.editProjectId) throw new Error('sequence_owned_by_edit_project')
        if (!sequence || sequence.revision !== frozen.action.expectedSequenceRevision) throw new Error('sequence_revision_conflict')
        if (plan && (plan.sequence.id !== sequence.id || plan.sequence.revision !== sequence.revision))
          throw new Error('sequence_revision_conflict')
        if (!plan && !sequence.tracks.some(track => track.clips.some(clip => clip.source.output)) && workflow.edges.some(edge => edge.targetNodeId === frozen.nodeId &&
            (isWorkflowSequenceTrackSourceHandle(edge.sourceHandle) || isWorkflowSequenceTrackTargetHandle(edge.targetHandle))))
          throw new Error('workflow_av_named_output_required')
      } else if (node?.type !== 'video_asset' && !(frozen.action.kind === 'crop_resize' && node?.type === 'image_asset')) {
        throw new Error('local_media_source_invalid')
      }
      await authorize()
      if (this.closed || this.active.size) throw new Error('local_media_busy')
      const receipt: CanvasLocalMediaReceipt = { workflowId: request.workflowId, operationId: request.operationId,
        nodeId: request.nodeId, state: 'running',
        ...(sequence && request.action.kind === 'run_recipe' && request.action.name ? { name: request.action.name } : {}), ...(sequence ? { sequenceRevision: sequence.revision } : {}) }
      const stored: Stored = { fingerprint: idFingerprint, actor, receipt, actionKind: frozen.action.kind, admittedAt: Date.now(), ...(sequence ? { sequenceId: sequence.id } : {}),
        ...(recipe ? { recipeFingerprint: recipe.fingerprint } : {}) }
      const executionWorkflow = plan ? projectPreparedWorkflow(workflow, request.nodeId, plan) : structuredClone(workflow)
      const controller = new AbortController()
      let accepted!: (success: boolean) => void
      const admission = new Promise<boolean>(resolve => { accepted = resolve })
      const task = admission.then(success => success ? this.run(path, stored, executionWorkflow, frozen, controller.signal, authorize, plan?.artifacts) : undefined)
        .catch(() => undefined).finally(() => this.active.delete(path))
      this.active.set(path, { controller, actor, task })
      try {
        await mkdir(this.directory, { recursive: true })
        await atomicWriteJson(path, stored)
      } catch (error) {
        accepted(false)
        throw error
      }
      accepted(true)
      return this.project(stored, path, workflow)
    })
  }

  async dispose() {
    this.closed = true
    const running = [...this.active.values()]
    for (const job of running) job.controller.abort()
    await Promise.all(running.map(job => job.task))
  }

  private async run(path: string, stored: Stored, workflow: WorkflowDocument, request: FrozenRequest,
    signal: AbortSignal, authorize: Authorize, bindings?: readonly ArtifactBinding[]) {
    let result: Execution | undefined
    let outcome: CanvasLocalMediaReceipt
    try {
      await authorize()
      result = await this.execute(workflow, request, signal, bindings)
      signal.throwIfAborted()
      await authorize()
      const files = result.files
      const artifacts = await withContentPublication(this.d.dataDirectory, async () => {
        const published = []
        for (const { role, file } of files) {
          await authorize()
          const { contentId } = await this.d.importOriginal(file, signal)
          published.push({ role, contentId, previewUrl: managedContentPreviewUrl(contentId) })
        }
        signal.throwIfAborted()
        await authorize()
        await this.d.retainOriginals?.(stored.receipt, published)
        return published
      })
      outcome = { ...stored.receipt, state: 'succeeded', ...result.facts, artifacts }
    } catch (error) {
      const cancelled = signal.aborted
      outcome = { ...stored.receipt, state: cancelled ? 'cancelled' : 'failed',
        errorCode: cancelled ? 'cancelled' : (error instanceof LocalVideoError || error instanceof SequenceOutputError) ? error.code :
          (error as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC' ? 'storage_full' : 'local_media_failed' }
    } finally {
      const paths = result?.files.map(({ file }) => file.filePath) ?? []
      await Promise.allSettled(paths.map(file => unlink(file)))
      await Promise.allSettled([...new Set(paths.map(file => dirname(file)))].map(directory => rmdir(directory)))
    }
    // On journal failure, an accepted job remains unknown and cannot be dispatched a second time.
    await atomicWriteJson(path, { ...stored, ...(outcome.state === 'succeeded' && result?.input ? { input: result.input } : {}), receipt: outcome })
  }

  private async execute(workflow: WorkflowDocument, request: FrozenRequest, signal: AbortSignal,
    artifacts?: readonly ArtifactBinding[]): Promise<Execution> {
    const bindings = artifacts && new Map(artifacts.map(binding => [binding.nodeId, binding]))
    const originals = new Map<string, Promise<Original>>()
    const frozenPaths = new Map<string, string>()
    const originalKey = (source: Pick<EditSequenceSource, 'nodeId' | 'assetId' | 'contentHash'>) =>
      JSON.stringify([source.nodeId, source.assetId, source.contentHash])
    const original = async (nodeId: string, source?: EditSequenceSource) => {
      let found = originals.get(nodeId)
      if (!found) {
        if (bindings) {
          const binding = bindings.get(nodeId)
          if (!binding || !source) throw managedArtifactUnavailable()
          found = this.openManagedArtifact(binding.contentId, binding.role, signal).then(resolved => {
            if (source.contentHash !== resolved.contentHash || source.durationMs !== resolved.durationMs)
              throw managedArtifactUnavailable()
            return { ...resolved, nodeId, assetId: source.assetId }
          })
        } else {
          found = this.d.resolveOriginal(workflow, nodeId).catch(() => { throw new LocalVideoError('source_missing') })
        }
        originals.set(nodeId, found)
      }
      return found
    }
    const media = new LocalVideoMediaService({ outputDirectory: join(this.directory, 'staging'), resolveOriginal: async ref => {
      const path = frozenPaths.get(originalKey(ref))
      if (path) return path
      const resolved = await original(ref.nodeId)
      return ref.assetId === resolved.assetId && ref.contentHash === resolved.contentHash ? resolved.filePath : undefined
    } })
    const { action } = request
    if (action.kind === 'render_sequence') {
      const node = workflow.nodes.find(node => node.id === request.nodeId)
      if (node?.type !== 'edit_sequence') throw new LocalVideoError('invalid_parameters')
      const connected = new Set(workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === 'sequenceMedia').map(edge => edge.sourceNodeId))
      const verifiedOutputs = new Set<string>()
      for (const track of node.data.sequence.tracks) for (const clip of track.clips) {
        if (clip.source.output) {
          const key = editSequenceSourceKey(clip.source)
          if (!verifiedOutputs.has(key)) {
            const result = await this.verifyFrozenOutput(workflow, clip.source, signal)
            frozenPaths.set(originalKey(clip.source), result.filePath)
            verifiedOutputs.add(key)
          }
          continue
        }
        if (!connected.has(clip.source.nodeId)) throw new LocalVideoError('source_missing')
        const source = await original(clip.source.nodeId, clip.source)
        if (source.durationMs !== clip.source.durationMs) throw new LocalVideoError('source_missing')
      }
      const result = await new SequenceRenderService(media).render(node.data.sequence, action, signal)
      return { facts: { durationMs: result.durationMs }, files: [{ role: 'video', file: result.video }] }
    }
    const source = await original(request.nodeId)
    if (action.kind === 'extract_frame') {
      const result = await media.extractFrame(source, action.frame, signal)
      return { files: [{ role: 'image', file: result.image }], facts: { timestampMs: result.timestampMs } }
    }
    if (action.kind === 'separate_av') {
      const result = await media.separateAv(source, signal, action.audioStreamIndex)
      return { files: [{ role: 'video', file: result.video }, ...(result.audio.status === 'extracted' ? [{ role: 'audio' as const, file: result.audio.artifact }] : [])], facts: { audioStatus: result.audio.status } }
    }
    const file = await media.cropResize(source, action, signal)
    return { files: [{ role: file.mimeType === 'image/png' ? 'image' : 'video', file }], facts: {} }
  }
}
