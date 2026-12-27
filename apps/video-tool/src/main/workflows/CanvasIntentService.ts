import { randomUUID } from 'node:crypto'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasIntentBoardRequest, CanvasIntentReceipt, CanvasIntentRequest, CanvasIntentResult, CanvasIntentScope, CanvasIntentSelection, CanvasIntentSelectionRequest } from '../../shared/creative/canvasIntent'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { ImageCreationPreferences } from '../../shared/imageCreationPreferences'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import { KnownToolRejectionError } from '../creative/CreativeToolRejection'
import { CreativeCanvasHistoryService } from '../creative/tools/CreativeCanvasHistoryService'
import { CreativeGenerationCloudPolicy } from '../creative/tools/CreativeGenerationCloudPolicy'
import type { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { intentHistory } from '../projects/files/ProjectIntentHistory'
import { resolveVideoProductPolicy } from '../media/registry/VideoProductPolicy'
import { buildIntentDraft, validateIntent, type PinnedSource, type PrepareIntent } from './CanvasIntentDraft'
import { resolveCanvasIntentScope, selectCanvasIntentScope } from './CanvasIntentScope'

type Dependencies = { core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService;
  readImagePreferences?: () => Promise<ImageCreationPreferences | undefined>
  canvas: { application: Pick<CanvasGenerationApplicationService, 'preflight' | 'start'> } }
type Journal = { kind: 'canvas_intent'; requestHash: string; receipt: CanvasIntentReceipt; modelConfigId: string; commandId: string; cancelClaimed?: true }
const identity = (r: CanvasIntentReceipt) => ({ workflowId: r.workflowId, nodeId: r.nodeId, expectedWorkflowRevision: r.workflowRevision })
const belongs = (r: CanvasIntentReceipt, s: CanvasIntentScope, workflowId: string) => r.projectId === s.projectId &&
  r.sessionId === s.sessionId && r.boardId === s.boardId && r.workflowId === workflowId
const conflict = () => new Error('The original Canvas action or its target changed. Refresh before continuing.')
const journalId = (operationId: string) => `canvas-intent-${creativeFingerprint(operationId)}`
const cancellationUnknown = '取消结果待核对，原任务可能仍在执行。 / Cancellation unconfirmed. The original task may still be running.'
function failureReason(run: GenerationRun) {
  // Do not send provider messages, identifiers or raw transport errors to the assistant.
  switch (run.error?.providerDiagnosticCategory ?? run.error?.providerFailureCategory) {
    case 'authorization': return '请检查模型权限和连接凭据。 / Check model access and connection credentials.'
    case 'quota': return '额度不足或请求受限，请检查余额和频率限制。 / Check the provider quota and rate limits.'
    case 'network': return '供应商网络连接失败。 / Provider connection failed.'
    case 'provider_input_rejected':
    case 'request_rejected': return '供应商拒绝了请求，请检查输入。 / Provider rejected the request. Check the inputs.'
    default: return '请在画板原节点查看失败详情。 / See the original canvas node for failure details.'
  }
}
const rejected = (receipt: CanvasIntentReceipt, diagnostics: readonly string[]): CanvasIntentReceipt => {
  const { fingerprint: _discard, ...rest } = receipt
  return { ...rest, state: 'rejected', diagnostics }
}

/** One native draft, one admission claim. A missing post-dispatch acknowledgment
 * is never evidence that it is safe to resubmit, including after a restart. */
export class CanvasIntentService {
  private readonly history: CreativeCanvasHistoryService
  private readonly cloud: CreativeGenerationCloudPolicy
  private readonly pending = new Map<string, { key: string; work: Promise<CanvasIntentResult | CanvasIntentSelection> }>()
  constructor(private readonly d: Dependencies) {
    this.history = new CreativeCanvasHistoryService({ projects: d.projects, repository: d.workflows.getWorkflowRepository() })
    this.cloud = new CreativeGenerationCloudPolicy(d)
  }
  private resolve(scope: CanvasIntentScope) {
    return resolveCanvasIntentScope(this.d.projects, this.d.workflows.getWorkflowRepository(), scope)
  }
  execute(request: CanvasIntentBoardRequest): Promise<CanvasIntentResult>
  execute(request: CanvasIntentSelectionRequest): Promise<CanvasIntentSelection>
  execute(request: CanvasIntentRequest): Promise<CanvasIntentResult | CanvasIntentSelection>
  async execute(request: CanvasIntentRequest): Promise<CanvasIntentResult | CanvasIntentSelection> {
    validateIntent(request)
    const input = structuredClone(request)
    if (input.action === 'list') return this.list(input)
    const select = (scope: CanvasIntentSelectionRequest) => selectCanvasIntentScope(this.d.projects, this.d.workflows.getWorkflowRepository(), scope)
    if (input.action === 'selection') return select(input)
    // Never switch targets during an in-flight prepare or admission in this conversation.
    const session = creativeFingerprint([input.projectId, input.sessionId]), key = creativeFingerprint(input)
    const active = this.pending.get(session)
    if (active) {
      if (active.key !== key || input.action === 'select') throw conflict()
      return active.work
    }
    const work = (input.action === 'select' ? select(input) : this.write(input)).finally(() => this.pending.delete(session))
    this.pending.set(session, { key, work })
    return work
  }
  private async write(input: Exclude<CanvasIntentBoardRequest, { action: 'list' }>) {
    const workflow = await this.resolve(input)
    const id = journalId(input.operationId)
    const record = await this.d.projects.get<Journal>('operation', id)
    // A fresh explicit selection can stop an existing run on this same board,
    // but can never revive a confirmation granted by an earlier selection.
    const stoppingRun = input.action === 'cancel' && input.runId !== undefined
    if (record && (record.projectId !== input.projectId || record.value.kind !== 'canvas_intent' ||
        !belongs(record.value.receipt, input, workflow.id) ||
        (!stoppingRun && (record.value.receipt.selectionRevision ?? 0) !== (input.selectionRevision ?? 0)) ||
        record.value.receipt.operationId !== input.operationId)) throw conflict()
    if (input.action === 'prepare') {
      if (record && record.value.requestHash !== creativeFingerprint(input)) throw conflict()
      if (!record) await this.prepare(input, workflow)
    } else {
      if (!record) throw conflict()
      if (input.action === 'cancel') await this.cancel(record, input)
      else if (record.value.receipt.state === 'ready') await this.confirm(record, input.fingerprint)
    }
    return this.list(input)
  }
  private async persist(journal: Journal, expectedRevision: number) {
    const { projectId, operationId } = journal.receipt
    const id = journalId(operationId)
    // A distinct CAS key is required: replaying a successful commit must not
    // give a second dispatcher permission to invoke the generation host.
    await this.d.projects.commit(`${id}:${randomUUID()}`, { id, expectedRevision }, [
      { kind: 'operation', id, projectId, expectedRevision, value: journal },
    ], { id })
  }
  private async prepare(input: PrepareIntent, workflow: WorkflowDocument) {
    if (workflow.revision !== input.expectedWorkflowRevision) throw conflict()
    const { projectId, sessionId, boardId, operationId, kind, prompt, sourceNodeIds } = input
    const sources: PinnedSource[] = []
    if ((await this.histories(input, workflow.id)).some(doc => (doc.value.receipt as CanvasIntentReceipt).operationId === operationId)) throw conflict()
    if (sourceNodeIds.length) {
      const previous = await this.list(input)
      for (const nodeId of sourceNodeIds) {
        const source = previous.receipts.find(item => item.nodeId === nodeId)
        // One output per shortcut. Never substitute the latest selection if the
        // user has since re-generated the node or selected a different version.
        const output = source?.outputRefs[0]
        if (!source || source.state !== 'succeeded' || !output || source.outputRefs.length !== 1 || !workflow.nodes.some(n => n.id === nodeId && n.type === `${source.kind}_generation`)) throw conflict()
        sources.push({ kind: source.kind, nodeId, runId: output.runId, artifactId: output.artifactId })
      }
    }
    const catalog = await this.d.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
    const key = creativeFingerprint({ projectId, sessionId, boardId, operationId })
    const imagePreferences = input.kind === 'image' ? await this.d.readImagePreferences?.() : undefined
    const { command, modelLabel } = buildIntentDraft(input, workflow, catalog, sources, `draft-${key}`, imagePreferences)
    const saved = await this.history.applyIntent(command, { projectId, sessionId, operationId: command.commandId }, async () => {
      if ((await this.resolve(input)).revision !== input.expectedWorkflowRevision) throw conflict()
    })
    const nodeId = saved.nodeIdentityAssignments[0]?.permanentNodeId
    const node = saved.workflow.nodes.find(n => n.id === nodeId)
    if (!nodeId || saved.workflow.id !== workflow.id || saved.nodeIdentityAssignments.length !== 1 ||
        !node || (node.type !== 'image_generation' && node.type !== 'video_generation') || node.type !== `${kind}_generation`) throw conflict()
    const receipt: CanvasIntentReceipt = { scopeId: projectId, projectId, sessionId, boardId, operationId, selectionRevision: input.selectionRevision ?? 0,
      workflowId: workflow.id, workflowRevision: saved.graphRevision, nodeId, kind, prompt, modelLabel, sourceNodeIds,
      ...(kind === 'video' ? { videoMode: input.videoMode ?? 'reference' } : {}), state: 'ready', outputRefs: [], diagnostics: [] }
    const journal: Journal = { kind: 'canvas_intent', requestHash: creativeFingerprint(input), receipt,
      commandId: `generate-${key}`, modelConfigId: node.data.modelConfigId ?? '' }
    await this.persist({ ...journal, receipt: await this.check(journal) }, 0)
  }
  private async check(journal: Journal): Promise<CanvasIntentReceipt> {
    const { receipt: r, modelConfigId } = journal
    const workflow = await this.resolve(r)
    if (workflow.revision !== r.workflowRevision || !workflow.nodes.some(n => n.id === r.nodeId && n.type === `${r.kind}_generation`))
      return rejected(r, ['画板已修改，请在原节点继续。 / Canvas changed. Continue on the original node.'])
    const result = await this.d.canvas.application.preflight(identity(r))
    if (!result.ok || !result.fingerprint || result.workflowId !== r.workflowId || result.workflowRevision !== r.workflowRevision ||
        result.mediaKind !== r.kind || result.nodeId !== r.nodeId || !modelConfigId || result.diagnostics.length) {
      return rejected(r, result.diagnostics.length ? result.diagnostics.map(d => d.message) : ['画板预检未通过 / Canvas preflight failed.'])
    }
    try {
      const hasVideoReferences = r.sourceNodeIds.some(id => workflow.nodes.some(n => n.id === id && n.type === 'video_generation'))
      if (r.kind === 'video') {
        const binding = await this.d.core.getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId, 'video')
        const review = resolveVideoProductPolicy({ providerDefinitionId: binding.providerDefinitionId ?? '', adapterId: binding.adapterId,
          contractVersion: binding.contractVersion, upstreamModel: binding.upstreamModel, baseUrl: binding.transport?.endpoint ?? binding.endpointConfig.baseUrl, endpointSchemaId: binding.endpointSchemaId })
        if (!review.ok || (r.videoMode === 'edit' && !review.policy.sourceEdit) || (!r.sourceNodeIds.length && !review.policy.promptOnly))
          return rejected(r, ['此视频模型或输入未通过审核。 / Unsupported video binding or input.'])
      }
      await this.cloud.authorizePrepared({ kind: r.kind, modelConfigId, hasReferences: !!r.sourceNodeIds.length, hasVideoReferences }, r)
    } catch (error) {
      return rejected(r, [error instanceof KnownToolRejectionError ? error.message : '模型或上传权限不可用。 / Model or upload permission unavailable.'])
    }
    return { ...r, fingerprint: creativeFingerprint({ request: journal.requestHash, snapshot: result.fingerprint, modelConfigId }) }
  }
  private async confirm(record: CreativeRecord<Journal>, fingerprint: string) {
    const journal = record.value, r = journal.receipt
    if (!r.fingerprint || r.fingerprint !== fingerprint) throw conflict()
    const fresh = await this.check(journal)
    if (fresh.state !== 'ready' || fresh.fingerprint !== fingerprint) {
      await this.persist({ ...journal, receipt: fresh.state === 'rejected' ? fresh : rejected(r, ['预检已变化 / Preflight changed.']) }, record.revision)
      return
    }
    const { fingerprint: _discard, ...base } = r
    const dispatch: Journal = { ...journal, receipt: { ...base, state: 'unknown' } }
    await this.persist(dispatch, record.revision)
    let authorized = false
    let run: GenerationRun
    try {
      run = await this.d.canvas.application.start({ ...identity(r), commandId: journal.commandId }, async transfer => {
        if (transfer.kind !== r.kind || transfer.modelConfigId !== journal.modelConfigId || transfer.hasReferences !== !!r.sourceNodeIds.length) throw conflict()
        await this.cloud.authorizePrepared(transfer, r)
        if ((await this.check(journal)).fingerprint !== fingerprint || (await this.resolve(r)).revision !== r.workflowRevision) throw conflict()
        authorized = true
      })
    } catch {
      // The callback runs after native compilation and before host admission.
      if (!authorized) await this.persist({ ...dispatch, receipt: rejected(r, ['提交前校验失败 / Admission check failed.']) }, record.revision + 1)
      return
    }
    this.verifyRun(run, journal)
    await this.persist({ ...dispatch, receipt: { ...base, state: 'accepted', runId: run.id } }, record.revision + 1)
  }
  private verifyRun(run: GenerationRun, journal: Pick<Journal, 'receipt' | 'commandId'>) {
    const r = journal.receipt
    if (run.workflowId !== r.workflowId || run.nodeId !== r.nodeId || run.mediaKind !== r.kind || run.commandId !== journal.commandId ||
        (r.runId && run.id !== r.runId) || (run.owner && (run.owner.kind !== 'canvas' || run.owner.workspaceItemId !== r.boardId ||
          run.owner.workflowId !== r.workflowId || run.owner.nodeId !== r.nodeId))) throw conflict()
  }
  private async canCancel(run: GenerationRun) {
    // Both native image and video executors need a bound task to cancel it.
    return run.owner?.kind === 'canvas' && (!run.purpose || run.purpose === 'generation') &&
      (run.status === 'queued' || run.status === 'running') && !!run.providerBinding?.providerTaskId &&
      (await this.d.workflows.getGenerationRuntimeHost().executionActionsFor(run)).canCancel
  }
  private async cancel(record: CreativeRecord<Journal>, input: Extract<CanvasIntentBoardRequest, { action: 'cancel' }>) {
    const journal = record.value, r = journal.receipt
    if (!input.runId) {
      // A late click on the draft must never cancel a subsequently admitted run.
      if (r.state !== 'ready') return
      const { fingerprint: _discard, ...draft } = r
      await this.persist({ ...journal, receipt: { ...draft, state: 'cancelled',
        diagnostics: ['已撤回，未提交，已保留节点。 / Withdrawn before submission. Draft saved.'] } }, record.revision)
      return
    }
    if (r.state !== 'accepted' && r.state !== 'unknown') throw conflict()
    const host = this.d.workflows.getGenerationRuntimeHost()
    const run = await host.queries.getCommandRun(r.workflowId, journal.commandId)
    if (!run || run.id !== input.runId || run.owner?.kind !== 'canvas') throw conflict()
    this.verifyRun(run, journal)
    if (journal.cancelClaimed || !await this.canCancel(run)) return
    // Claim before calling the executor. A lost cancellation reply must never
    // authorize a second remote call, even in a different Main instance.
    await this.persist({ ...journal, receipt: { ...r, runId: run.id }, cancelClaimed: true }, record.revision)
    if ((await this.resolve(input)).id !== r.workflowId) throw conflict()
    try {
      await host.cancel({ type: 'cancel_generation', reason: 'user', runId: run.id, commandId: `cancel-${journal.commandId}` })
    } catch {
      // Only the native record can prove cancellation, failure or a racing success.
    }
  }
  private async project(journal: Journal, workflow: WorkflowDocument, selectionRevision: number): Promise<CanvasIntentReceipt> {
    const r = journal.receipt
    if (r.state === 'ready' && (r.selectionRevision ?? 0) !== selectionRevision) return rejected(r, ['目标画板已切换，请重新预检。 / Target changed. Prepare again.'])
    if (r.state === 'ready' && workflow.revision !== r.workflowRevision) return rejected(r, ['画板已修改 / Canvas changed.'])
    if (r.state !== 'unknown' && r.state !== 'accepted') return r
    const { queries } = this.d.workflows.getGenerationRuntimeHost()
    const run = await queries.getCommandRun(r.workflowId, journal.commandId)
    if (!run) return { ...r, state: 'unknown', diagnostics: journal.cancelClaimed ? [cancellationUnknown] : r.diagnostics }
    this.verifyRun(run, journal)
    if (journal.cancelClaimed && !['cancelled', 'failed', 'succeeded'].includes(run.status))
      return { ...r, runId: run.id, state: 'unknown', diagnostics: [cancellationUnknown] }
    const receipt = await this.projectRun(r, run)
    return await this.canCancel(run) ? { ...receipt, canCancel: true } : receipt
  }
  private async projectRun(r: CanvasIntentReceipt, run: GenerationRun): Promise<CanvasIntentReceipt> {
    const artifacts = run.artifactIds.length ? await this.d.workflows.getGenerationRuntimeHost().queries.getArtifacts(run.id) : []
    const outputRefs: CanvasIntentReceipt['outputRefs'][number][] = []
    for (const a of artifacts) {
      if (!run.artifactIds.includes(a.id) || a.availability !== 'available' || a.nodeId !== r.nodeId || a.workflowId !== r.workflowId ||
          a.mediaKind !== r.kind || a.runId !== run.id || a.locator.kind !== 'controlled_local') continue
      if (!await createControlledGenerationArtifactPathResolver(this.d.core.getVideoToolDataDir())(a)) continue
      outputRefs.push({ runId: run.id, artifactId: a.id, outputIndex: a.outputIndex, previewUrl: a.locator.url })
    }
    if (run.status === 'succeeded' && !outputRefs.length) {
      return { ...r, state: 'failed', runId: run.id, outputRefs, diagnostics: ['原件缺失或校验失败。 / Original missing or invalid.'] }
    }
    const uncertain = run.status === 'submission_unknown' || run.status === 'interrupted' ||
      (run.status === 'failed' && /submission_unknown|cancel(?:lation)?_unknown/u.test(run.error?.code ?? ''))
    const state = uncertain ? 'unknown'
      : run.status === 'accepted' || run.status === 'failed' || run.status === 'cancelled' ? run.status
      : run.status === 'finalizing' ? 'retrieving'
      : run.status === 'succeeded' ? 'succeeded' : 'running'
    return { ...r, state, runId: run.id, outputRefs, ...(state === 'failed' ? { diagnostics: [failureReason(run)] } : {}),
      ...(state === 'running' && run.progress?.providerPercent !== undefined ? { progress: run.progress.providerPercent } : {}) }
  }
  private async histories(scope: CanvasIntentScope, workflowId: string) {
    return (await this.d.projects.list('document', scope.projectId)).filter(record => record.value.documentKind === intentHistory &&
      record.projectId === scope.projectId && record.value.foreignHistory === true && record.value.executable === false &&
      belongs(record.value.receipt as CanvasIntentReceipt, scope, workflowId))
  }
  private async imported(receipt: CanvasIntentReceipt): Promise<CanvasIntentReceipt> {
    // A restored history is never a grant to resume or confirm an old command.
    const { fingerprint: _discard, canCancel: _cancel, ...r } = receipt
    if (r.state === 'ready' || r.state === 'rejected') return rejected(r, ['仅保留草稿 / Draft only.'])
    if (!r.runId || r.state !== 'succeeded') return { ...r, outputRefs: [] }
    const run = await this.d.workflows.getGenerationRuntimeHost().queries.getRun(r.runId)
    if (!run || run.purpose !== 'result_transfer' || run.status !== 'succeeded') return { ...r, state: 'unknown', outputRefs: [] }
    this.verifyRun(run, { receipt: r, commandId: run.commandId })
    return this.projectRun(r, run)
  }
  private async list(scope: CanvasIntentScope): Promise<CanvasIntentResult> {
    const workflow = await this.resolve(scope)
    const records = (await this.d.projects.list('operation', scope.projectId)).filter(record => record.value.kind === 'canvas_intent' &&
      record.projectId === scope.projectId && belongs(record.value.receipt as CanvasIntentReceipt, scope, workflow.id))
    const histories = await this.histories(scope, workflow.id)
    const receipts = await Promise.all([...histories, ...records].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(record =>
      record.kind === 'document' ? this.imported(record.value.receipt as CanvasIntentReceipt) : this.project(record.value as Journal, workflow, scope.selectionRevision ?? 0)))
    if ((await this.resolve(scope)).id !== workflow.id) throw conflict()
    return { projectId: scope.projectId, sessionId: scope.sessionId, boardId: scope.boardId, selectionRevision: scope.selectionRevision ?? 0,
      workflowId: workflow.id, workflowRevision: workflow.revision, receipts }
  }
}
