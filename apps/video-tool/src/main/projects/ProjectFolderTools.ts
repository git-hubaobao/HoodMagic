import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { AnimationService } from '../animation/AnimationService'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { creativePortableValue } from '../creative/CreativeArchiveModel'
import { creativeObjectIdentity, creativeObjectLinks } from '../creative/CreativeObjectIdentity'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { EditProjectService } from '../editProjects/EditProjectService'
import type { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import { photoKey, type PhotoRecord } from '../photo-editor/PhotoFiles'
import { pluginSources } from '../plugins/PluginBoards'
import type { WorkflowRepository } from '../workflows/workflowRepository'

type Dependencies = {
  core: MainCoreRuntime
  animation: AnimationService
  editProjects?: EditProjectService | undefined
  photoEditor: PhotoEditorService
  projects: CreativeProjectService
  workflows?: Pick<WorkflowRepository, 'getWorkflow'>
}
type Source = { kind: string; id: string; owned?: boolean; node?: { workflowId: string; workflowOwnerId: string; nodeId: string } }
const kinds = { storyboard: 'storyboard', editing: 'edit_project', director: 'director_scene', animation: 'animation', photocraft: 'photocraft' }

async function sources(d: Dependencies, projectId: string) {
  const { projects, workflows } = d
  const selected = new Map<string, Source>()
  for (const link of await projects.list('link', projectId)) {
    if (link.projectId !== projectId || link.value.unlinkedAt || link.value.relation !== 'owned') continue
    const { objectKind, objectId: id } = link.value
    if (typeof objectKind !== 'string' || typeof id !== 'string' || !id) continue
    const kind = objectKind === 'storyboard_book' ? 'storyboard' : objectKind === 'director' || objectKind === 'scene' ? 'director_scene' : objectKind
    if (Object.values(kinds).includes(kind)) selected.set(creativeObjectIdentity({ kind, id }), { kind, id, owned: true })
  }
  if (!workflows) return selected.values()

  // Older toolbox builds recorded attachments without an explicit owner link.
  // An arbitrary node or derivative cannot grant access to a shared native store.
  let allLinks: Awaited<ReturnType<CreativeProjectService['list']>> | undefined
  for (const task of await projects.list('task', projectId)) {
    if (task.projectId !== projectId || task.value.phase !== 'committed' || task.value.taskKind !== 'canvas') continue
    const workflowOwnerId = await projects.canvasWorkflowOwnerId(String(task.value.workspaceItemId))
    const workflowId = createCanvasPrimaryWorkflow(workflowOwnerId).id
    const graph = await workflows.getWorkflow(workflowId)
    if (graph.id !== workflowId || graph.projectId !== workflowOwnerId) throw new Error('Invalid project folder board owner.')
    for (const { pluginId, id, nodeId } of pluginSources(graph)) {
      const kind = kinds[pluginId], key = creativeObjectIdentity({ kind, id })
      const existing = selected.get(key)
      if (existing && kind !== 'edit_project') continue
      if (!existing) {
        const prefix = pluginId === 'storyboard' ? 'toolbox-' : 'toolbox-source-'
        if (kind !== 'edit_project' && !graph.appliedCanvasCommands?.some(command => command.commandId.startsWith(prefix) &&
          command.nodeIdentityAssignments?.some(item => item.permanentNodeId === nodeId))) continue
        allLinks ??= await projects.list('link')
        if (creativeObjectLinks(allLinks, { kind, id }).length) continue
        if ((await projects.get('link', 'link-' + creativeFingerprint({ projectId, kind, id })))?.value.unlinkedAt) continue
      }
      selected.set(key, { ...existing, kind, id, node: { workflowId, workflowOwnerId, nodeId } })
    }
  }
  return selected.values()
}

async function readTool(d: Dependencies, projectId: string, { kind, id, node, owned }: Source) {
  switch (kind) {
    case 'storyboard': {
      const document = await d.projects.store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [id], includeHistory: true } })
      if (document.books.length === 1 && document.books[0]?.document.book.bookId === id) return document
      break
    }
    case 'director_scene': {
      const scenes = d.core.getDirectorRuntime().scenes
      const scene = await scenes.get(id)
      if (scene.id === id) return { scene, versions: await scenes.versions(id) }
      break
    }
    case 'animation': {
      const current = await d.animation.get(id)
      if (current.id === id) return { current, versions: await d.animation.versions(id), renders: await d.animation.renders(id) }
      break
    }
    case 'edit_project': {
      const edit = await d.editProjects?.inspectSaved(id)
      if (!edit || edit.id !== id) break
      if (edit.canvas && node ? edit.canvas.workflowOwnerId === node.workflowOwnerId && edit.canvas.workflowId === node.workflowId &&
          edit.canvas.nodeId === node.nodeId : owned) return edit
      break
    }
    case 'photocraft': {
      d.photoEditor.assertProject(projectId)
      // Keep the layer history and content hashes without generating a new thumbnail on every save.
      const record = await d.projects.get<PhotoRecord>('settings', photoKey(id))
      if (record && (!record.projectId || record.projectId === projectId) && record.value.id === id &&
          record.value.versions.at(-1)?.action !== 'trash') return record.value
    }
  }
  return undefined
}

export async function readFolderTools(d: Dependencies, projectId: string): Promise<Array<{ kind: string; id: string; data: unknown }>> {
  const records: Array<{ kind: string; id: string; data: unknown }> = []
  for (const source of await sources(d, projectId)) {
    const data = await readTool(d, projectId, source)
    if (data !== undefined) records.push({ kind: source.kind, id: source.id, data: creativePortableValue(data) })
  }
  return records
}
