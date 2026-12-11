import type { GenerationRun } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkflowDocument } from '@hoodmagic/video-core'

/** Main preflight shared by membership moves and permanent project deletion. */
export function createCreativeNativeTaskActivity(d: {
  readData(): Promise<VideoToolData>
  listActiveRunReferences(): Promise<readonly { runId: string }[]>
  getRun(id: string): Promise<GenerationRun | undefined>
  getWorkflow(id: string): Promise<WorkflowDocument>
}) {
  return async (workspaceItemId: string): Promise<boolean> => {
    const data = await d.readData(), item = data.workspaceItems.find(item => item.id === workspaceItemId)
    const terminal = new Set(['succeeded', 'failed', 'cancelled'])
    if (item?.kind === 'chat' && data.tasks.some(task => task.conversationId === workspaceItemId && !terminal.has(task.status))) return true
    if (item?.kind === 'chat' && data.imageTasks.some(task => task.request.origin.kind === 'chat' && task.request.origin.workspaceItemId === workspaceItemId && !terminal.has(task.status))) return true
    for (const reference of await d.listActiveRunReferences()) {
      const run = await d.getRun(reference.runId)
      if (run?.owner && 'workspaceItemId' in run.owner && run.owner.workspaceItemId === workspaceItemId) return true
      // Older Canvas runs predate explicit GenerationOwner. Their persisted
      // workflow is authoritative; a task ID is never substituted for its owner.
      if (run && !run.owner && item?.kind === 'canvas') {
        const workflow = await d.getWorkflow(run.workflowId)
        if (workflow.projectId === item.workflowOwnerId) return true
      }
    }
    return false
  }
}
