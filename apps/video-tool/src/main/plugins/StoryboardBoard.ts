import { createWorkspaceItem } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import { creativeObjectLinks } from '../creative/CreativeObjectIdentity'
import type { WorkflowRepository } from '../workflows/workflowRepository'

/** Never use the foreground tab as a billing or document owner. An independent
 * book gets a stable private board only when its first generation is requested. */
export async function resolveStoryboardBoard(bookId: string, projectId: string | undefined,
  projects: CreativeProjectService, core: MainCoreRuntime, repository: WorkflowRepository) {
  const {book} = await core.getStoryboardRuntime().api.getStoryboardBook(bookId)
  if (book.deletedAt || book.bookId !== bookId) throw new Error('Invalid storyboard.')
  const tasks = await projects.list('task')
  const fileProject = !!projectId
  if (!fileProject) {
    const links = creativeObjectLinks(await projects.list('link'), {kind:'storyboard', id:bookId})
    if (links.length) {
      const owners = new Set(links.filter(l => l.value.relation === 'owned' && l.value.access === 'write').map(l => l.projectId))
      projectId = [...owners][0]
      if (owners.size !== 1 || !projectId) throw new Error('Open this work in its owning project.')
    }
  }
  let workspaceItemId: string
  if (projectId) {
    await projects.requireProject(projectId)
    const boards = tasks.filter(t => t.projectId === projectId && t.value.taskKind === 'canvas' && t.value.phase === 'committed')
      .sort((a,b) => Number(a.value.sortOrder)-Number(b.value.sortOrder) || a.id.localeCompare(b.id))
    const main = boards[0]
    if (!main) throw new Error('Missing main board.')
    workspaceItemId = String(main.value.workspaceItemId)
    // Only the legacy single-project profile can use an unlinked main board.
    let linked = false
    for (const board of boards) {
      const id = String(board.value.workspaceItemId)
      const owner = await projects.canvasWorkflowOwnerId(id)
      const workflowId = createCanvasPrimaryWorkflow(owner).id
      const graph = await repository.getWorkflow(workflowId)
      if (graph.id !== workflowId || graph.projectId !== owner) throw new Error('Unexpected board identity.')
      if (graph.nodes.some(node => node.type === 'storyboard_source' && node.data.bookId === bookId)) {
        workspaceItemId = id
        linked = true
        break
      }
    }
    if (!fileProject && !linked) throw new Error('The storyboard is no longer linked to its project board.')
    await projects.assertTask(projectId,workspaceItemId)
  } else {
    workspaceItemId = `book-${creativeFingerprint(bookId)}`
    if (tasks.some(t => t.value.workspaceItemId === workspaceItemId)) throw new Error('This board is no longer independent.')
    const store = core.getVideoToolDataStore()
    if (!(await store.read()).workspaceItems.some(item => item.id === workspaceItemId)) await store.transact(data => {
      if (data.workspaceItems.some(item => item.id === workspaceItemId)) return data
      const created = createWorkspaceItem(data,{kind:'canvas',title:book.title.slice(0,60)},{id:workspaceItemId,createdAt:new Date().toISOString()})
      if (data.activeWorkspaceItem) created.data.activeWorkspaceItem = data.activeWorkspaceItem
      return created.data
    })
  }
  const owner = await projects.canvasWorkflowOwnerId(workspaceItemId)
  if (owner !== workspaceItemId) throw new Error('Unexpected board owner.')
  const workflowId = createCanvasPrimaryWorkflow(owner).id
  const graph = projectId ? await repository.getWorkflow(workflowId) : await repository.getPrimaryWorkflow(owner,createCanvasPrimaryWorkflow)
  if (graph.id !== workflowId || graph.projectId !== owner) throw new Error('Unexpected board identity.')
  return {workspaceItemId,workflowId}
}
