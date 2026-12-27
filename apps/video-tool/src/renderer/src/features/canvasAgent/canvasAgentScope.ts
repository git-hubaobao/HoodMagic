import { workStatusLabels } from '../creative/creativeActivityLabel'
import type { CanvasIntentSelection } from '../../../../shared/creative/canvasIntent'
import type {
  CanvasWorkerBatch,
  CanvasWorkerResult,
  CanvasWorkerScope,
  CanvasWorkerState,
  CanvasWorkerSummary,
} from '../../../../shared/creative/canvasWorker'
import type { CreativeApi, CreativeCanvasSelectionReference, CreativeSnapshot, CreativeTask } from '../../../../shared/creative/contracts'
import { creativeBridgeError } from '../../../../shared/creative/errorBridge'

export type Props = {
  api: CreativeApi
  language: 'zh' | 'en'
  task: CreativeTask
  projectId: string
  sessionId: string
  sessionTitle?: string
  boardTitle?: string
  onOpenSettings?(): void
  references: readonly CreativeCanvasSelectionReference[]
  draftCache?: Map<string, string>
  clearReferences(): void
  beforeSubmit(): Promise<void>
  onParent(): void
}

/** A conversation visible on another page never owns this board by implication. */
export function canvasAgentOwner(snapshot: CreativeSnapshot | undefined, boardId: string | undefined) {
  if (!snapshot || !boardId) return
  const matches = snapshot.tasks.filter(task => task.value.workspaceItemId === boardId)
  const task = matches[0]
  if (matches.length !== 1 || !task?.projectId || task.value.phase !== 'committed' || task.value.taskKind !== 'canvas') return
  const projectId = task.projectId
  if (!snapshot.projects.some(project => project.id === projectId && project.value.lifecycle === 'active')) return
  const session = snapshot.sessions.find(candidate => candidate.projectId === projectId && candidate.id === task.value.sessionId &&
    candidate.value.role === 'primary' && !candidate.value.agentWork && candidate.value.lifecycle !== 'archived')
  if (session) return { task, session, projectId }
}

export const states: Record<CanvasWorkerState, readonly [string, string]> = {
  ...workStatusLabels,
  answered: ['已回复，未修改画布', 'Replied without changing the canvas'],
}

const id = (value: unknown): value is string =>
  typeof value === 'string' && !!value && value.trim() === value && value.length <= 300 && !/\p{Cc}/u.test(value)
const revision = (value: number) => Number.isSafeInteger(value) && value >= 0

type SelectionProps = Pick<Props, 'references' | 'projectId' | 'sessionId' | 'task'>
export function currentReferences(p: SelectionProps, graphRevision: number) {
  return p.references.every(
    (ref) =>
      ref.kind === 'canvas_selection' &&
      ref.schemaVersion === 1 &&
      id(ref.id) &&
      ref.projectId === p.projectId &&
      ref.sessionId === p.sessionId &&
      ref.workItemId === p.task.value.workspaceItemId &&
      id(ref.workflowId) &&
      ref.workflowId === p.references[0]?.workflowId &&
      id(ref.nodeId) &&
      ref.sourceGraphRevision === graphRevision &&
      ref.inputSupport !== 'unsupported',
  )
}

export function selectedNodes(p: SelectionProps, graphRevision: number) {
  if (!currentReferences(p, graphRevision) || p.references.some((ref) => ref.target.type !== 'node')) return undefined
  const nodes = [...new Set(p.references.map((ref) => ref.nodeId))]
  return nodes.length <= 64 ? nodes : undefined
}

export function selectionKey(refs: Props['references']) {
  return JSON.stringify(
    refs.map((r) => [
      r.id,
      r.projectId,
      r.sessionId,
      r.workItemId,
      r.workflowId,
      r.nodeId,
      r.sourceGraphRevision,
      r.target,
    ]),
  )
}

function validBatch(batch: CanvasWorkerBatch) {
  return (
    batch &&
    id(batch.operationId) &&
    revision(batch.workflowRevision) &&
    Array.isArray(batch.changedNodeIds) &&
    batch.changedNodeIds.every(id) &&
    typeof batch.canRollback === 'boolean' &&
    typeof batch.rolledBack === 'boolean'
  )
}

// Reconciliation is not a running job: stopping again cannot resolve an unknown effect.
const stoppable = new Set<CanvasWorkerState>([
  'queued',
  'ready',
  'running',
  'waiting_dependency',
  'waiting_generation',
  'waiting_user',
  'paused',
])
export function canStop(work: CanvasWorkerSummary) {
  return !work.historical && stoppable.has(work.state)
}

// Only a published batch of this exact work is eligible. Never rebase on a newer graph.
export function matchingBatch(result: CanvasWorkerResult, work: CanvasWorkerSummary) {
  const current = result.workers.find((item) => item.workItemId === work.workItemId)
  const batch = current?.batch
  if (
    !batch ||
    work.historical ||
    current?.historical ||
    current?.state !== 'succeeded' ||
    batch.operationId !== work.batch?.operationId ||
    batch.workflowRevision !== work.batch.workflowRevision
  )
    return
  return batch
}

export function canRollback(result: CanvasWorkerResult, work: CanvasWorkerSummary) {
  const batch = matchingBatch(result, work)
  return (
    !!batch &&
    !result.takenOver &&
    work.state === 'succeeded' &&
    batch.canRollback &&
    !batch.rolledBack &&
    batch.workflowRevision === result.workflowRevision
  )
}

export function validateWorker(value: unknown, scope: CanvasWorkerScope) {
  const result = value as CanvasWorkerResult | undefined
  if (
    !result ||
    result.projectId !== scope.projectId ||
    result.sessionId !== scope.sessionId ||
    result.boardId !== scope.boardId ||
    result.selectionRevision !== scope.selectionRevision ||
    !revision(result.workflowRevision) ||
    typeof result.takenOver !== 'boolean' ||
    (result.delegated !== undefined && (!Array.isArray(result.delegated) ||
      !result.delegated.every(w => w && id(w.workItemId) && id(w.role) && typeof w.objective === 'string' &&
        Object.hasOwn(states, w.state) && (w.answer === undefined || typeof w.answer === 'string')))) ||
    !Array.isArray(result.workers) ||
    new Set(result.workers.map((w) => w?.workItemId)).size !== result.workers.length ||
    !result.workers.every(
      (w) =>
        w &&
        id(w.workItemId) &&
        (w.historical === undefined || typeof w.historical === 'boolean') &&
        typeof w.objective === 'string' &&
        Object.hasOwn(states, w.state) &&
        (w.batch === undefined || validBatch(w.batch)) &&
        (w.answer === undefined || typeof w.answer === 'string'),
    )
  )
    throw new Error('Invalid worker scope')
  return result
}

export async function request(api: CreativeApi, input: Parameters<CreativeApi['creative']>[0]) {
  const response = await api.creative(input)
  if (response.error) throw creativeBridgeError(response.error)
  return response.result
}

export type Board = Pick<CanvasWorkerScope, 'projectId' | 'sessionId' | 'boardId'> & {
  taskId: string
  taskRevision: number
}

/** A workspace item alone cannot identify an authorized task or its current revision. */
export async function readSelection(api: CreativeApi, board: Board, selectRevision?: number) {
  const { projectId, sessionId, boardId, taskId, taskRevision } = board
  const base = { type: 'canvasIntent' as const, projectId, sessionId }
  const selection = (await request(
    api,
    selectRevision === undefined
      ? { ...base, action: 'selection' }
      : { ...base, action: 'select', boardId, taskId, taskRevision, selectionRevision: selectRevision },
  )) as CanvasIntentSelection | undefined
  if (
    !selection ||
    selection.projectId !== projectId ||
    selection.sessionId !== sessionId ||
    !revision(selection.selectionRevision)
  )
    throw new Error('Invalid parent')
  const target = selection.target
  const selected = target?.boardId === boardId
  if (
    (selected && (target.taskId !== taskId || target.taskRevision !== taskRevision)) ||
    (selectRevision !== undefined && (!selected || selection.selectionRevision <= selectRevision))
  )
    throw new Error('Stale board')
  return { selected, selectionRevision: selection.selectionRevision }
}

export async function readWorkers(api: CreativeApi, scope: CanvasWorkerScope) {
  return validateWorker(await request(api, { type: 'canvasWorker', action: 'list', ...scope }), scope)
}
