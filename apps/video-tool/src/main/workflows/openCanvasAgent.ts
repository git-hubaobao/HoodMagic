import type { CreativeMutation, CreativeTask } from '../../shared/creative/contracts'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { projectAgentSession } from '../creative/HomeToolAgent'
import { creativeFingerprint } from '../creative/CreativeStore'

/** A click on a standalone board creates its private conversation exactly once.
 * Never attach it to the last active conversation or change a file board's owner. */
export async function openCanvasAgent(projects: CreativeProjectService, boundProjectId: string | undefined, boardId: string) {
  if (typeof boardId !== 'string' || !boardId.trim() || boardId.trim() !== boardId || boardId.length > 300)
    throw new Error('Invalid board.')
  const workflowOwnerId = await projects.canvasWorkflowOwnerId(boardId)
  const matches = (await projects.list('task')).filter(task => task.value.workspaceItemId === boardId)
  const task = matches[0]
  if (matches.length > 1 || (task && (task.value.phase !== 'committed' || task.value.taskKind !== 'canvas')) ||
      (boundProjectId && task?.projectId !== boundProjectId)) throw new Error('Canvas ownership conflict.')
  const key = creativeFingerprint({ boardId, workflowOwnerId })
  const projectId = task?.projectId ?? 'home-canvas-' + key
  if (task?.projectId) await projects.requireProject(projectId)
  if (!task?.value.sessionId) {
    const workspaceId = task?.projectId ? (await projects.list('workspace', projectId))[0]?.id : 'home-board-workspace-' + key
    if (!workspaceId) throw new Error('Canvas workspace unavailable.')
    const sessionId = 'home-board-session-' + key
    const taskId = task?.id ?? 'home-board-task-' + key
    const operationId = 'open-canvas-agent-' + key
    const title = '画板 Agent'
    const mutations: CreativeMutation[] = []
    if (!task?.projectId) {
      mutations.push(
        { kind: 'project', id: projectId, expectedRevision: 0, value: { title, creationMode: 'canvas', lifecycle: 'active', brief: '' } },
        { kind: 'workspace', id: workspaceId, projectId, expectedRevision: 0, value: { runtimeKind: 'hoodmagic', runtimeProfileRevision: 1, contextRevision: 1 } },
      )
    }
    mutations.push(
      { kind: 'session', id: sessionId, projectId, expectedRevision: 0, value: { title, workspaceId, role: 'primary', messages: [], draft: '' } },
      { kind: 'task', id: taskId, projectId, expectedRevision: task?.revision ?? 0, value: {
        workspaceItemId: boardId, taskKind: 'canvas', phase: 'committed', sortOrder: 0, operationId, ...task?.value, sessionId,
      } },
    )
    await projects.commit(operationId, { boardId, workflowOwnerId, projectId, taskId }, mutations, { taskId })
  }
  const current = await projects.get<CreativeTask['value']>('task', task?.id ?? 'home-board-task-' + key)
  if (!current || current.projectId !== projectId || current.value.workspaceItemId !== boardId ||
      current.value.phase !== 'committed' || !current.value.sessionId) throw new Error('Canvas task unavailable.')
  const session = await projects.session(current.value.sessionId)
  if (session.projectId !== projectId || session.value.role !== 'primary')
    throw new Error('Canvas conversation unavailable.')
  if(projectId.startsWith('home-canvas-') || session.id.startsWith('home-board-session-')) {
    if(session.value.lifecycle==='archived')throw new Error('Canvas conversation unavailable.')
    return current
  }
  // The task keeps its original creator. Only the panel uses this private session.
  const agent=await projectAgentSession(projects,projectId,{kind:'canvas',id:boardId},'画布 Agent',session.value.workspaceId)
  return {...current,value:{...current.value,sessionId:agent.sessionId}}
}
