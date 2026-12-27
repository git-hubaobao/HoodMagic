import type { EditProjectService } from '../editProjects/EditProjectService'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { CreativeRequest } from '../../shared/creative/contracts'
import type { CreativeProjectService } from './CreativeProjectService'
import type { ChatTextService } from '../workbench/chatText/ChatTextService'
import { creativeLocationFailure, resolveCreativeCanvasResult, validateCreativeLocationScope } from './CreativeCanvasResultScope'
import { creativeObjectLinks } from './CreativeObjectIdentity'

type Dependencies = Readonly<{ projects: CreativeProjectService; core: MainCoreRuntime; workflows: MainWorkflowRuntime; chatText: ChatTextService; photoEditor?: Pick<import('../photo-editor/PhotoEditorService').PhotoEditorService, 'assertProject' | 'get'>; editProjects?: Pick<EditProjectService, 'get'> }>
export async function resolveCreativeEditProject(d: Pick<Dependencies, 'projects' | 'workflows' | 'editProjects'>, projectId: string, id: string, revision?: number) {
  const project = await d.editProjects?.get(id).catch(() => undefined)
  if (!project) throw creativeLocationFailure('creative_object_unavailable')
  if (project.canvas) {
    const { canvas } = project
    const { workflow } = await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() },
      { projectId, kind: 'canvas_node', id: canvas.nodeId, parentId: canvas.workflowId })
    const node = workflow.nodes.find(item => item.id === canvas.nodeId)
    if (workflow.projectId !== canvas.workflowOwnerId || node?.type !== 'edit_sequence' || node.data.editProjectId !== id)
      throw creativeLocationFailure('creative_object_scope_invalid')
  } else if (!creativeObjectLinks(await d.projects.list('link', projectId), { kind: 'edit_project', id }).length) {
    throw creativeLocationFailure('creative_object_scope_invalid')
  }
  if (revision !== undefined && project.revision < revision) throw creativeLocationFailure('creative_object_version_missing')
  return project
}

export function createCreativeNativeObjectLocation(d: Dependencies) {
  return async (request: Extract<CreativeRequest, { type: 'locateObject' }>): Promise<unknown> => {
    const { projectId, objectKind: kind, objectId: id, parentId, revision } = request
    validateCreativeLocationScope({ projectId, id, ...(parentId !== undefined ? { parentId } : {}), ...(revision !== undefined ? { revision } : {}) })
    await d.projects.requireProject(projectId, false)
    if (kind === 'workflow' || kind === 'canvas_node') {
      const { workflow, workspaceItemId } = await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() }, { projectId, kind, id, ...(parentId !== undefined ? { parentId } : {}), ...(revision !== undefined ? { revision } : {}) })
      return { kind: 'task', id: workspaceItemId, ...(kind === 'canvas_node' ? { targetId: id, source: { available: true, owner: { kind: 'canvas', workspaceItemId, workflowId: workflow.id, nodeId: id } } } : {}), sourceRevision: revision ?? workflow.revision }
    }
    if (kind === 'edit_project') {
      if (parentId !== undefined) throw creativeLocationFailure('creative_object_scope_invalid')
      const project = await resolveCreativeEditProject(d, projectId, id, revision)
      return { kind, id: project.id, sourceRevision: revision ?? project.revision }
    }
    const links = creativeObjectLinks(await d.projects.list('link', projectId), { kind, id, ...(parentId !== undefined ? { parentId } : {}) })
    const task = kind === 'task' ? (await d.projects.list('task', projectId)).find(record => record.value.workspaceItemId === id && record.value.phase === 'committed') : undefined
    if (!links.length && !task) throw creativeLocationFailure('creative_object_scope_invalid')
    if (new Set(links.map(link => typeof link.value.parentId === 'string' ? link.value.parentId : null)).size > 1) throw creativeLocationFailure('creative_object_ambiguous')
    const parent = parentId ?? links[0]?.value.parentId
    if (kind === 'task') return { kind: 'task', id }
    if (kind === 'chat_message' || kind === 'image_task' || kind === 'video_task') {
      if (typeof parent !== 'string') throw creativeLocationFailure('creative_object_scope_invalid')
      await d.projects.assertTask(projectId, parent)
      if (kind === 'chat_message') {
        const message = await d.chatText.get({ workspaceItemId: parent, messageId: id })
        if (!message || message.deletedAt) throw creativeLocationFailure('creative_object_unavailable')
        if (revision !== undefined && message.revision !== revision && !(await d.chatText.versions({ workspaceItemId: parent, messageId: id })).some(version => version.revision === revision)) throw creativeLocationFailure('creative_object_version_missing')
      }
      if (kind === 'image_task') {
        const image = (await d.core.getImageTaskCoordinator().list()).find(task => task.id === id)
        if (!image || image.request.origin.kind !== 'chat' || image.request.origin.workspaceItemId !== parent) throw creativeLocationFailure('creative_object_unavailable')
        if (revision !== undefined) throw creativeLocationFailure('creative_object_version_missing')
      }
      return { kind: 'task', id: parent, targetId: id, media: kind === 'chat_message' ? 'text' : kind === 'image_task' ? 'image' : 'video', ...(kind === 'chat_message' ? {} : { source: { available: true, owner: { kind: 'chat', workspaceItemId: parent, messageId: id }, legacyTaskId: id } }) }
    }
    if (kind === 'generation_run') {
      const run = await d.workflows.getGenerationRuntimeHost().queries.requireRun(id), owner = run.owner
      if (owner?.kind === 'chat' || owner?.kind === 'canvas') { await d.projects.assertTask(projectId, owner.workspaceItemId); return { kind: 'task', id: owner.workspaceItemId, targetId: owner.kind === 'canvas' ? owner.nodeId : owner.messageId, source: { available: true, owner, runId: run.id }, media: owner.kind === 'chat' ? run.mediaKind : undefined } }
      if (owner?.kind === 'storyboard') return { kind: 'storyboard', id: owner.bookId, rowId: owner.rowId }
      const { workflow, workspaceItemId } = await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() }, { projectId, kind: 'workflow', id: run.workflowId })
      return { kind: 'task', id: workspaceItemId, targetId: run.nodeId, source: { available: true, owner: { kind: 'canvas', workspaceItemId, workflowId: workflow.id, nodeId: run.nodeId }, runId: run.id } }
    }
    if (kind === 'photocraft') {
      if (!d.photoEditor || parentId !== undefined) throw creativeLocationFailure('creative_object_scope_invalid')
      d.photoEditor.assertProject(projectId)
      const photo = await d.photoEditor.get(id).catch(() => undefined)
      if (!photo || photo.id !== id) throw creativeLocationFailure('creative_object_unavailable')
      if (revision !== undefined && revision > photo.revision) throw creativeLocationFailure('creative_object_version_missing')
      return { kind, id, sourceRevision: revision ?? photo.revision }
    }
    if (kind === 'director_export') return { kind: 'director', id: (await d.core.getDirectorRuntime().api.getDirectorExport(id)).sceneId }
    if (['animation', 'storyboard', 'storyboard_book', 'director', 'director_scene', 'library_entry', 'asset', 'template'].includes(kind)) return { kind, id }
    throw creativeLocationFailure('creative_object_unavailable')
  }
}
