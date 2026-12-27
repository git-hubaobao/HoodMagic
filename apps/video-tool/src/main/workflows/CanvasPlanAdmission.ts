import { workflowExecutionInputEdges, type WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasPlanReceipt, CanvasPlanStep } from '../../shared/creative/canvasPlan'
import { readyCanvasModel } from '../../shared/nativeTools/canvasDefaults'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import { CreativeGenerationCloudPolicy, requiresCreativeCloudUpload } from '../creative/tools/CreativeGenerationCloudPolicy'
import type { CanvasGenerationApplicationService, CanvasGenerationTransferRequirements } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { resolveCanvasIntentScope } from './CanvasIntentScope'
import { conflict, planNode, planScope } from './CanvasPlanGraph'
import { busy, canPrepare, otherPendingNodes, summarize, type CanvasPlanJournal } from './CanvasPlanReceipts'

export type CanvasPlanDependencies = { core: MainCoreRuntime; projects: CreativeProjectService; workflows: MainWorkflowRuntime
  canvas: { application: Pick<CanvasGenerationApplicationService, 'preflight' | 'start'> } }
export const identity = (p: CanvasPlanReceipt, s: CanvasPlanStep) => ({ workflowId: p.workflowId, nodeId: s.nodeId, expectedWorkflowRevision: p.workflowRevision })

// Scope of possible local uploads, not a separate grant. Include the consuming
// node for embedded inputs which have no source card of their own.
function uploads(graph: WorkflowDocument, s: CanvasPlanStep) {
  const node = planNode(graph, s.nodeId)
  const sources = workflowExecutionInputEdges(graph, node.id).filter(e => e.targetHandle !== 'prompt').map(e => e.sourceNodeId)
  if ((node.type === 'image_generation' && (node.data.invocationInputs?.length || node.data.imageReferenceAssets?.length || node.data.imageEditorSource)) ||
      (node.type === 'video_generation' && (node.data.storyboardInput || node.data.operationReferenceAssets?.length || node.data.primarySource)) ||
      (node.type === 'audio_generation' && node.data.audioReferenceAssets?.length)) sources.push(node.id)
  return [...new Set(sources)]
}
export class CanvasPlanAdmission {
  private readonly cloud: CreativeGenerationCloudPolicy
  constructor(private readonly d: CanvasPlanDependencies) { this.cloud = new CreativeGenerationCloudPolicy(d) }
  async current(plan: CanvasPlanReceipt) {
    const { projects, workflows } = this.d
    const graph = await resolveCanvasIntentScope(projects, workflows.getWorkflowRepository(), plan)
    if (graph.revision !== plan.workflowRevision || graph.id !== plan.workflowId || (await projects.session(plan.sessionId)).value.paused ||
        (await projects.list('lease', plan.projectId)).some(r => r.value.active && [plan.boardId, graph.id, ...plan.steps.map(s => s.nodeId)].includes(String(r.value.targetId)))) throw conflict()
    return graph
  }
  private async check(plan: CanvasPlanReceipt, step: CanvasPlanStep, graph: WorkflowDocument): Promise<CanvasPlanStep> {
    const { runId: _run, inputFingerprint: _fp, ...base } = step
    const reject = (message: string): CanvasPlanStep => ({ ...base, state: 'rejected', outputRefs: [], diagnostics: [message] })
    const node = planNode(graph, step.nodeId), modelConfigId = node.data.modelConfigId
    const { queries } = this.d.workflows.getGenerationRuntimeHost()
    if (!modelConfigId || (node.type === 'image_generation' && node.data.count !== 1))
      return reject('请选择模型及单输出节点。 / Select a configured single-output node.')
    for (const id of step.dependsOn) {
      const dependency = plan.steps.find(s => s.nodeId === id)
      const selected = await queries.getSelection(graph.id, id)
      if (dependency?.state !== 'succeeded' || selected?.availability !== 'available' ||
          !dependency.outputRefs.some(a => a.runId === selected.runId && a.artifactId === selected.artifactId))
        return reject('请选择本计划的上游原件。 / Select the exact upstream plan result.')
    }
    let cursor: import('@hoodmagic/generation-core').NodeRunCursor | undefined
    do {
      const page = await queries.listNodeRuns(graph.id, node.id, cursor)
      if (page.items.some(busy)) return reject('节点已有未完成任务。 / Check the existing run first.')
      cursor = page.nextCursor
    } while (cursor)
    const result = await this.d.canvas.application.preflight(identity(plan, step))
    if (!result.ok || !result.fingerprint || result.diagnostics.length || result.workflowId !== graph.id || result.nodeId !== node.id ||
        result.workflowRevision !== graph.revision || result.mediaKind !== step.kind)
      return reject(result.diagnostics.map(d => d.message).join(' / ') || '原生预检失败 / Native preflight failed')
    const media = this.d.core.getMediaConfigurationV5Service()
    const model = readyCanvasModel(await media.listRendererGenerationRuntimeCatalog(), step.kind, modelConfigId)
    if (!model) return reject('模型未就绪 / Model unavailable')
    const binding = await media.resolveRuntimeBinding(modelConfigId, step.kind)
    if (binding.modelConfigId !== modelConfigId || binding.mediaKind !== step.kind) throw conflict()
    const refs = uploads(graph, step)
    const hasVideoReferences = workflowExecutionInputEdges(graph, step.nodeId).some(e => e.sourceHandle === 'video')
    const transfer = { kind: step.kind, modelConfigId, hasReferences: !!refs.length, hasVideoReferences }
    await this.cloud.authorizePrepared(transfer, plan)
    const grant = requiresCreativeCloudUpload(transfer, binding)
      ? await this.d.projects.get('settings', `cloud-upload-${plan.projectId}`) : undefined
    const inputFingerprint = creativeFingerprint({ snapshot: result.fingerprint, grantRevision: grant?.revision, modelConfigId, connection: binding.providerConnectionId,
      credential: binding.credentialBindingId, adapter: binding.adapterId, version: binding.contractVersion, upstream: binding.upstreamModel,
      endpoint: binding.transport?.endpoint ?? binding.endpointConfig.baseUrl, capabilities: binding.capabilityValues })
    return { ...base, state: 'ready', modelLabel: model.display.modelLabel, inputFingerprint, diagnostics: [], outputRefs: [] }
  }
  async wave(journal: CanvasPlanJournal): Promise<CanvasPlanReceipt> {
    const { receipt: plan } = journal, graph = await this.current(plan)
    const pending = otherPendingNodes(plan, await this.d.projects.list('operation', plan.projectId))
    const steps: CanvasPlanStep[] = []
    for (const s of plan.steps) {
      if (!canPrepare(s, plan.steps)) {
        steps.push(s.state === 'ready' ? { ...s, state: 'blocked' } : s)
        continue
      }
      if (pending.has(s.nodeId)) {
        steps.push({ ...s, state: 'rejected', diagnostics: ['先核对原计划。 / Reconcile the original plan first.'] })
        continue
      }
      try { steps.push(await this.check(plan, s, graph)) }
      catch { steps.push({ ...s, state: 'rejected', diagnostics: ['请核对模型和上传授权。 / Check model and upload permissions.'] }) }
    }
    const ready = steps.filter(s => s.state === 'ready')
    const budget = { maxCalls: ready.length, uploadNodeIds: [...new Set(ready.flatMap(s => uploads(graph, s)))] }
    const { fingerprint: _discard, ...rest } = plan
    const fingerprint = creativeFingerprint({ ...planScope(plan), operationId: plan.operationId, workflowId: graph.id, revision: graph.revision,
      targets: plan.targetNodeIds, round: journal.approvals.length, budget, ready })
    return summarize({ ...rest, steps, budget, diagnostics: [], ...(ready.length ? { fingerprint } : {}) })
  }
  async authorize(plan: CanvasPlanReceipt, step: CanvasPlanStep, transfer: CanvasGenerationTransferRequirements) {
    const graph = await this.current(plan)
    if (transfer.kind !== step.kind || transfer.modelConfigId !== planNode(graph, step.nodeId).data.modelConfigId ||
        ((transfer.hasReferences || transfer.hasVideoReferences) && !uploads(graph, step).length)) throw conflict()
    await this.cloud.authorizePrepared(transfer, plan)
    const checked = await this.check(plan, step, graph)
    if (checked.state !== 'ready' || checked.inputFingerprint !== step.inputFingerprint) throw conflict()
    await this.current(plan)
  }
}
