import { randomUUID } from 'node:crypto'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { CanvasIntentScope, CanvasIntentSelection, CanvasIntentSelectionRequest } from '../../shared/creative/canvasIntent'
import type { CreativeSession, CreativeTask } from '../../shared/creative/contracts'
import { creativeLocationFailure, validateCreativeLocationScope } from '../creative/CreativeCanvasResultScope'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { WorkflowRepository } from './workflowRepository'

type Repository = Pick<WorkflowRepository, 'getWorkflow'>
type Conversation = Pick<CanvasIntentScope, 'projectId' | 'sessionId'>
type Target = NonNullable<CanvasIntentSelection['target']>
type SavedSelection = Target & { sessionId: string; workflowId: string }
const deny = () => creativeLocationFailure('creative_object_scope_invalid')
const selectionId = ({ projectId, sessionId }: Conversation) => `canvas-target-${creativeFingerprint({ projectId, sessionId })}`
const targetOf = (task: CreativeTask): Target => ({ boardId: task.value.workspaceItemId, taskId: task.id, taskRevision: task.revision })

async function primary(projects: CreativeProjectService, projectId: string, sessionId: string, allowArchivedCreator=false) {
  const session = await projects.get<CreativeSession['value']>('session', sessionId)
  if (!session || session.projectId !== projectId || session.value.role !== 'primary' || (!allowArchivedCreator && session.value.lifecycle === 'archived')) throw deny()
  return session
}

async function context(projects: CreativeProjectService, scope: Conversation) {
  const { projectId, sessionId } = scope
  validateCreativeLocationScope({ projectId, id: sessionId })
  const project = await projects.requireProject(projectId)
  const session = await primary(projects, projectId, sessionId)
  const workspace = await projects.get('workspace', session.value.workspaceId)
  if (!workspace || workspace.projectId !== projectId) throw deny()
  const tasks = (await projects.list('task', projectId)) as readonly CreativeTask[]
  const boards = tasks.filter(t => t.projectId === projectId && t.value.phase === 'committed' && t.value.taskKind === 'canvas' && t.value.sessionId)
  const saved = await projects.get<SavedSelection>('settings', selectionId(scope))
  if (saved && (saved.projectId !== projectId || saved.value.sessionId !== sessionId)) throw deny()
  const binding=session.value.agentWork
  const own = boards.filter(t => binding?.kind==='canvas' ? t.value.workspaceItemId===binding.id : t.value.sessionId === sessionId)
  // A stale explicit target must never fall back to a different board, even if only one remains.
  const selected = saved ? boards.find(t => t.id === saved.value.taskId && t.revision === saved.value.taskRevision &&
    t.value.workspaceItemId === saved.value.boardId) : own.length === 1 ? own[0] : undefined
  const selection: CanvasIntentSelection = { projectId, sessionId, selectionRevision: saved?.revision ?? 0,
    ...(selected ? { target: targetOf(selected) } : {}) }
  return { project, workspace, session, tasks, boards, selection, saved }
}

/** Never create a workflow on lookup, or infer a missing task owner from the active tab. */
async function targetWorkflow(projects: CreativeProjectService, repository: Repository, ctx: Awaited<ReturnType<typeof context>>, target: Target) {
  const { projectId, sessionId } = ctx.selection
  const { boardId, taskId, taskRevision } = target
  validateCreativeLocationScope({ projectId, id: boardId, parentId: sessionId })
  if(ctx.session.value.agentWork && (ctx.session.value.agentWork.kind!=='canvas'||ctx.session.value.agentWork.id!==boardId)) throw deny()
  const task = ctx.boards.find(t => t.value.workspaceItemId === boardId)
  if (!task?.value.sessionId || task.id !== taskId || task.revision !== taskRevision ||
    ctx.tasks.filter(t => t.value.workspaceItemId === boardId).length !== 1) throw deny()
  const creator = task.value.sessionId === sessionId ? ctx.session : await primary(projects, projectId, task.value.sessionId,ctx.session.value.agentWork?.kind==='canvas')
  if (creator.value.workspaceId !== ctx.workspace.id) throw deny()
  const owner = await projects.canvasWorkflowOwnerId(boardId)
  const workflowId = createCanvasPrimaryWorkflow(owner).id
  const workflow = await repository.getWorkflow(workflowId)
  if (workflow.id !== workflowId || workflow.projectId !== owner || await projects.canvasWorkspaceItemId(owner) !== boardId) throw deny()
  return { workflow, task, creator }
}

export async function selectCanvasIntentScope(projects: CreativeProjectService, repository: Repository,
  input: CanvasIntentSelectionRequest): Promise<CanvasIntentSelection> {
  const ctx = await context(projects, input)
  if (input.action === 'selection') return ctx.selection
  const { projectId, sessionId, selectionRevision } = input
  if (selectionRevision !== ctx.selection.selectionRevision) throw deny()
  const { workflow, task, creator } = await targetWorkflow(projects, repository, ctx, input)
  const target = targetOf(task), id = selectionId(input)
  // Local conversation preference only. Do not include this grant in portable history.
  await projects.commit(`${id}:${randomUUID()}`, input, [{ kind: 'settings', id, projectId, expectedRevision: selectionRevision,
    value: { ...target, sessionId, workflowId: workflow.id } }], null, undefined,
    [ctx.project, ctx.workspace, ctx.session, creator, task].map(record => ({ kind: record.kind, id: record.id,
      expectedRevision: record.revision, ...(record.projectId ? { projectId: record.projectId } : {}) })))
  return { projectId, sessionId, selectionRevision: selectionRevision + 1, target }
}

export async function resolveCanvasIntentScope(projects: CreativeProjectService, repository: Repository, scope: CanvasIntentScope) {
  const ctx = await context(projects, scope)
  const { target, selectionRevision } = ctx.selection
  if (!target || target.boardId !== scope.boardId || selectionRevision !== (scope.selectionRevision ?? 0)) throw deny()
  const { workflow } = await targetWorkflow(projects, repository, ctx, target)
  if (ctx.saved && ctx.saved.value.workflowId !== workflow.id) throw deny()
  return workflow
}
