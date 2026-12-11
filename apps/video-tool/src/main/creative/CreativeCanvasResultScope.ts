import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import type { CreativeProjectService } from './CreativeProjectService'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { WorkflowNotFoundError } from '../workflows/workflowRepositoryErrors'
import { CreativeAssistantFailure } from './CreativeAssistantErrors'

type Request = Readonly<{ projectId: string; kind: 'workflow' | 'canvas_node'; id: string; parentId?: string; revision?: number }>
type Dependencies = Readonly<{ projects: CreativeProjectService; repository: Pick<WorkflowRepository, 'getWorkflow'> }>
export const creativeLocationFailure = (code: 'creative_object_scope_invalid' | 'creative_object_ambiguous' | 'creative_object_version_missing' | 'creative_object_unavailable'): CreativeAssistantFailure => {
  const text = {
    creative_object_scope_invalid: ['成果的项目或原件归属不匹配，未打开其他作品。请刷新原会话后重试。', 'The result project or native owner does not match. No other work was opened. Refresh the original conversation and retry.'],
    creative_object_ambiguous: ['多个作品使用同一局部对象编号，无法确认原件。请从包含原件归属的成果卡打开。', 'Multiple works use this local object ID. Open a result card that includes the native owner.'],
    creative_object_version_missing: ['成果记录的版本不存在，未打开其他版本或作品。', 'The recorded result version is unavailable. No other version or work was opened.'],
    creative_object_unavailable: ['原作品或节点已不可用，未切换到其他作品。', 'The original work or node is unavailable. No other work was selected.'],
  }[code]!
  return new CreativeAssistantFailure({ code, messageZh: text[0]!, messageEn: text[1]!, scope: 'permission', retryable: false })
}
export function validateCreativeLocationScope(input: { projectId: string; id: string; parentId?: string; revision?: number }): void {
  const valid = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 500 && !/[\\/\u0000-\u001f]/u.test(value)
  if (!valid(input.projectId) || !valid(input.id) || input.parentId !== undefined && !valid(input.parentId) || input.revision !== undefined && (!Number.isSafeInteger(input.revision) || input.revision < 0)) throw creativeLocationFailure('creative_object_scope_invalid')
}

/** Read existing graphs only. Legacy node IDs are resolved solely among the
 * project's committed Canvas tasks; no getPrimaryWorkflow creation is allowed. */
export async function resolveCreativeCanvasResult(d: Dependencies, input: Request): Promise<{ workflow: WorkflowDocument; workspaceItemId: string }> {
  validateCreativeLocationScope(input)
  await d.projects.requireProject(input.projectId, false)
  const tasks = (await d.projects.list('task', input.projectId)).filter(task => task.value.phase === 'committed' && task.value.taskKind === 'canvas')
  const owned = new Set(tasks.map(task => String(task.value.workspaceItemId)))
  const authorizedWorkflows = new Map<string, { workspaceItemId: string; owner: string }>()
  for (const workspaceItemId of owned) {
    const owner = await d.projects.canvasWorkflowOwnerId(workspaceItemId)
    authorizedWorkflows.set(createPrimaryWorkflow(owner).id, { workspaceItemId, owner })
  }
  const read = async (workflowId: string) => {
    const authorized = authorizedWorkflows.get(workflowId)
    if (!authorized) throw creativeLocationFailure('creative_object_scope_invalid')
    const workflow = await d.repository.getWorkflow(workflowId)
    if (workflow.id !== workflowId || workflow.projectId !== authorized.owner) throw creativeLocationFailure('creative_object_scope_invalid')
    const workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
    if (!workspaceItemId || !owned.has(workspaceItemId)) throw creativeLocationFailure('creative_object_scope_invalid')
    return { workflow, workspaceItemId }
  }
  let result: { workflow: WorkflowDocument; workspaceItemId: string }
  if (input.kind === 'workflow' || input.parentId !== undefined) {
    try { result = await read(input.kind === 'workflow' ? input.id : input.parentId!) }
    catch (error) { if (error instanceof CreativeAssistantFailure) throw error; throw creativeLocationFailure('creative_object_unavailable') }
    if (input.kind === 'workflow' && input.parentId !== undefined && input.parentId !== result.workspaceItemId && input.parentId !== result.workflow.projectId) throw creativeLocationFailure('creative_object_scope_invalid')
  } else {
    const candidates: { workflow: WorkflowDocument; workspaceItemId: string }[] = []
    for (const workflowId of authorizedWorkflows.keys()) {
      let candidate
      try { candidate = await read(workflowId) }
      catch (error) { if (error instanceof WorkflowNotFoundError || (error as NodeJS.ErrnoException)?.code === 'ENOENT') continue; if (error instanceof CreativeAssistantFailure) throw error; throw creativeLocationFailure('creative_object_unavailable') }
      if (candidate.workflow.nodes.some(node => node.id === input.id)) candidates.push(candidate)
    }
    if (candidates.length > 1) throw creativeLocationFailure('creative_object_ambiguous')
    if (candidates.length !== 1) throw creativeLocationFailure('creative_object_unavailable')
    result = candidates[0]!
  }
  if (input.kind === 'canvas_node' && !result.workflow.nodes.some(node => node.id === input.id)) throw creativeLocationFailure('creative_object_unavailable')
  if (input.revision !== undefined && result.workflow.revision < input.revision) throw creativeLocationFailure('creative_object_version_missing')
  return result
}
