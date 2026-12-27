import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import type { WorkflowRepository } from '../workflows/workflowRepository'

/** A local installation key is never a portable project/board ID or a path from IPC. */
export function projectPaths(host: string, key: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(key)) {
    throw new Error('Invalid project instance.')
  }
  const domains = resolve(host, 'project-domains')
  const directory = join(domains, key)
  return { domains, directory, profile: join(directory, 'profile'), descriptor: join(directory, 'instance.json') }
}

/** Run before publishing a new domain. Both writes have durable identities, so
 * restarting between the DB commit, workspace write and graph write is safe. */
export async function initializeMainBoard(projects: CreativeProjectService, workflows: Pick<WorkflowRepository, 'getPrimaryWorkflow'>,
  input: { operationId: string; title: string }) {
  const { projectId, sessionId } = await projects.createProject({ ...input, creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const { workspaceItemId: boardId } = await projects.createTask({ operationId: `${input.operationId}:main-board`,
    projectId, sessionId, kind: 'canvas', title: '主画板' }) as { workspaceItemId: string }
  await projects.assertTask(projectId, boardId)
  const owner = await projects.canvasWorkflowOwnerId(boardId)
  const graph = await workflows.getPrimaryWorkflow(owner, createCanvasPrimaryWorkflow)
  if (graph.projectId !== owner || graph.id !== createCanvasPrimaryWorkflow(owner).id) throw new Error('Invalid main board ownership.')
  return { projectId, sessionId, boardId, workflowId: graph.id }
}
