import { createHash } from 'node:crypto'
import { canonicalJson } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import { parseAddChatResultToCanvasRequest } from '../../shared/ipc/chatResultCanvasTransferValidation'
import { libraryRecord } from '../../shared/workbench/libraryValidation'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { chatResultTransferOperationId, type PreparedChatResult } from '../workbench/canvasTransfer/ChatResultCanvasTransferService'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import type { CreativeProjectService } from './CreativeProjectService'
import type { GoalNativeRef, GoalOriginal, GoalReadContext } from './CreativeGoalTypes'
import type { CreativeBusinessPorts } from './tools/CreativeBusinessTools'
import { projectNativeChatCanvasResult } from './tools/NativeChatCanvasResultSchemas'

export type GoalTransferJournalSource = Readonly<{ operation: CreativeRecord; receipt: CreativeToolReceipt; scope: CreativeToolScope }>
const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : {}
const same = (a: unknown, b: unknown) => workbenchFingerprint(a) === workbenchFingerprint(b)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const invalid = (): never => { throw new Error('native_goal_chat_canvas_transfer_proof_unavailable') }

/** Joins the existing creative journal, native transfer outbox, graph CREATE
 * assignment and real transferred V1. It never invokes transfer.receipt(),
 * whose recovery path may write, nor manufactures a generation receipt. */
export async function readGoalChatCanvasTransfer(d: Readonly<{ projects: CreativeProjectService; ports: CreativeBusinessPorts }>, context: GoalReadContext, saved: GoalTransferJournalSource) {
  if (saved.receipt.tool !== 'chat_result_to_canvas' || saved.receipt.phase !== 'completed') return invalid()
  const nativeId = chatResultTransferOperationId(saved.operation.id)
  const native = await d.projects.store.workbench({ type: 'getOperation', input: { id: nativeId } })
  const intent = record(native?.privateData), receipt = record(native?.publicResult)
  if (!native || native.id !== nativeId || native.kind !== 'chat_result_canvas_transfer' || native.state !== 'published' || intent.version !== 1 || intent.conversion !== undefined || receipt.conversion !== undefined) return invalid()
  const request = parseAddChatResultToCanvasRequest(intent.request)
  const strictTargetRevision = request.target.kind === 'existing' ? request.target.expectedGraphRevision : undefined
  if (request.operationId !== saved.operation.id || intent.strictTargetRevision !== strictTargetRevision
    || native.fingerprint !== workbenchFingerprint({ request, ...(strictTargetRevision !== undefined ? { strictTargetRevision } : {}) })
    || saved.operation.value.fingerprint !== workbenchFingerprint({ tool: 'chat_result_to_canvas', input: { source: request.source, target: request.target }, projectId: saved.scope.projectId, sessionId: saved.scope.sessionId, workItemId: saved.scope.workItemId })
    || !same(projectNativeChatCanvasResult('chat_result_to_canvas', receipt), saved.receipt.result)
    || receipt.operationId !== saved.operation.id || receipt.state !== 'published' || receipt.targetWorkspaceItemId !== intent.targetWorkspaceItemId
    || typeof receipt.targetWorkspaceItemId !== 'string' || typeof receipt.workflowId !== 'string' || typeof receipt.nodeId !== 'string' || typeof receipt.runId !== 'string' || typeof receipt.artifactId !== 'string'
    || !Number.isSafeInteger(receipt.graphRevision) || intent.nodeId !== receipt.nodeId || intent.targetEstablished !== true) return invalid()
  await d.projects.assertTask(context.projectId, request.source.workspaceItemId)
  await d.projects.assertTask(context.projectId, receipt.targetWorkspaceItemId)
  if (request.target.kind === 'existing' && receipt.targetWorkspaceItemId !== request.target.workspaceItemId) return invalid()
  if (request.target.kind === 'new' && receipt.targetWorkspaceItemId !== `canvas-transfer-${digest(nativeId).slice(0, 32)}`) return invalid()
  if (!d.ports.getWorkflow || !d.ports.getCanvasTransferredResultProof) throw new Error('native_goal_port_unavailable:getCanvasTransferredResultProof')
  const workflow = await d.ports.getWorkflow(receipt.workflowId)
  const before = intent.beforeWorkflow as WorkflowDocument | undefined, published = intent.publishedWorkflow as WorkflowDocument | undefined, draft = intent.draftNode as WorkflowNode | undefined
  const graphCommandId = `chat-result-canvas:${digest(nativeId)}`
  if (!libraryRecord(before) || !libraryRecord(published) || !libraryRecord(draft) || !Array.isArray(before.nodes) || !Array.isArray(published.nodes)
    || before.id !== workflow.id || published.id !== workflow.id || workflow.id !== receipt.workflowId
    || workflow.projectId !== await d.projects.canvasWorkflowOwnerId(receipt.targetWorkspaceItemId) || before.projectId !== workflow.projectId || published.projectId !== workflow.projectId
    || published.revision !== receipt.graphRevision || before.nodes.some(node => node.id === receipt.nodeId)
    || draft.id !== `chat-result-draft-${digest(nativeId).slice(0, 40)}`) return invalid()
  const command = published.appliedCanvasCommands?.find(command => command.commandId === graphCommandId)
  const currentCommand = workflow.appliedCanvasCommands?.find(command => command.commandId === graphCommandId)
  if (!command || !currentCommand || !same(command, currentCommand) || command.graphRevision !== before.revision + 1
    || command.changedNodeIds.length !== 1 || command.changedNodeIds[0] !== receipt.nodeId || command.changedEdgeIds.length !== 0
    || command.nodeIdentityAssignments?.length !== 1 || command.nodeIdentityAssignments[0]?.draftNodeId !== draft.id || command.nodeIdentityAssignments[0]?.permanentNodeId !== receipt.nodeId
    || command.payloadFingerprint !== canvasCommandFingerprint({ commandId: graphCommandId, workflowId: before.id, expectedGraphRevision: before.revision, operations: [{ type: 'add_nodes', nodes: [draft] }] })
    || !published.nodes.some(node => node.id === receipt.nodeId) || !workflow.nodes.some(node => node.id === receipt.nodeId)) return invalid()
  const prepared = intent.prepared as PreparedChatResult | undefined, resolved = record(intent.resolved), resolvedOriginal = record(resolved.original)
  if (!prepared || !['image', 'video', 'audio'].includes(prepared.mediaKind) || prepared.node.type !== `${prepared.mediaKind}_generation` || draft.type !== prepared.node.type
    || resolved.mediaKind !== prepared.mediaKind || resolved.sourceCreatedAt !== prepared.sourceCreatedAt
    || typeof resolvedOriginal.contentHash !== 'string' || !/^[a-f0-9]{64}$/u.test(resolvedOriginal.contentHash)
    || resolvedOriginal.contentIdentity !== `sha256:${resolvedOriginal.contentHash}` || !Number.isSafeInteger(resolvedOriginal.sizeBytes) || Number(resolvedOriginal.sizeBytes) <= 0
    || prepared.artifact.contentIdentity !== resolvedOriginal.contentIdentity || prepared.artifact.metadata.sizeBytes !== resolvedOriginal.sizeBytes
    || workflow.nodes.find(node => node.id === receipt.nodeId)?.type !== prepared.node.type) return invalid()
  const target = await d.ports.getCanvasTransferredResultProof({ workflowId: workflow.id, nodeId: receipt.nodeId, runId: receipt.runId, artifactId: receipt.artifactId, scope: saved.scope })
  const { run, artifact, original } = target, transferSource = { sourceCreatedAt: prepared.sourceCreatedAt, sourceIdentity: request.source }
  const artifactInput = { role: 'primary', locator: prepared.artifact.locator, contentIdentity: prepared.artifact.contentIdentity, metadata: prepared.artifact.metadata }
  const fingerprint = `result-transfer:${digest(canonicalJson({ workflowId: workflow.id, nodeId: receipt.nodeId, mediaKind: prepared.mediaKind, inputSnapshot: prepared.inputSnapshot, configurationSnapshot: prepared.configurationSnapshot, transferSource, artifact: artifactInput }))}`
  if (run.id !== receipt.runId || run.commandId !== `${graphCommandId}:v1` || run.commandFingerprint !== fingerprint || run.purpose !== 'result_transfer' || run.status !== 'succeeded'
    || run.workflowId !== workflow.id || run.nodeId !== receipt.nodeId || run.mediaKind !== prepared.mediaKind || run.owner?.kind !== 'canvas' || run.owner.workspaceItemId !== receipt.targetWorkspaceItemId || run.owner.workflowId !== workflow.id || run.owner.nodeId !== receipt.nodeId
    || !same(run.transferSource, transferSource) || !same(run.inputSnapshot, prepared.inputSnapshot) || !same(run.configurationSnapshot, prepared.configurationSnapshot)
    || run.artifactIds.length !== 1 || run.artifactIds[0] !== artifact.id || artifact.id !== receipt.artifactId || artifact.runId !== run.id || artifact.workflowId !== workflow.id || artifact.nodeId !== receipt.nodeId || artifact.mediaKind !== run.mediaKind
    || artifact.origin !== 'transferred_generation' || artifact.availability !== 'available' || artifact.role !== 'primary' || artifact.outputIndex !== 0 || !artifact.isPrimary
    || !same({ role: artifact.role, locator: artifact.locator, contentIdentity: artifact.contentIdentity, metadata: artifact.metadata }, artifactInput)
    || original.id !== artifact.id || original.sha256 !== resolvedOriginal.contentHash || original.sizeBytes !== resolvedOriginal.sizeBytes) return invalid()
  const sourceRef: GoalNativeRef = request.source.kind === 'image_artifact' ? { kind: 'image_task', id: request.source.taskId, parentId: request.source.workspaceItemId }
    : request.source.kind === 'video_task' ? { kind: 'video_task', id: request.source.taskId, parentId: request.source.workspaceItemId }
      : { kind: 'generation_run', id: request.source.runId }
  const sourceOriginal: GoalOriginal = { id: request.source.kind === 'video_task' ? request.source.taskId : request.source.artifactId, sha256: original.sha256, sizeBytes: original.sizeBytes }
  return { native, workflow, request, receipt, run, artifact, original, sourceRef, sourceOriginal,
    createdRef: { kind: 'canvas_node', id: receipt.nodeId, parentId: workflow.id, revision: Number(receipt.graphRevision) } as GoalNativeRef }
}
