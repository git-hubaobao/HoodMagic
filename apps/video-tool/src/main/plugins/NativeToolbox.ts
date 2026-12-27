import {collectPluginAvailability} from './PluginAvailability'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import { attachSource } from './AttachSource'
import { PluginBoards } from './PluginBoards'
import { attachEdit } from './AttachEdit'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { canvasPlugins, type PluginBoard, type PluginCatalog, type PluginDocument, type PluginId, type PluginRequest } from '../../shared/plugins/catalog'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import type { AnimationService } from '../animation/AnimationService'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import type { EditProjectService } from '../editProjects/EditProjectService'
import type { WorkflowRepository } from '../workflows/workflowRepository'

type Dependencies = {
  projectId?: string
  projects: Pick<CreativeProjectService, 'list' | 'requireProject' | 'canvasWorkflowOwnerId'> & Partial<Pick<CreativeProjectService, 'session' | 'createTask'>>
  core: Pick<MainCoreRuntime, 'getStoryboardRuntime' | 'getDirectorRuntime' | 'readVideoToolData'>
  workflows: Pick<WorkflowRepository, 'getWorkflow' | 'applyCanvasCommand'> & Partial<Pick<WorkflowRepository, 'getPrimaryWorkflow'>>
  animation: Pick<AnimationService, 'listCatalog' | 'create'>
  edits?: EditProjectService
  photoEditor?: Pick<PhotoEditorService, 'list' | 'create' | 'get'>
  /** Enable file-domain writes only for verified archive codecs. */
  filePlugins: readonly PluginId[]
}
const invalid = () => new Error('Invalid toolbox request or unavailable native document.')
const validId = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v && !/\p{Cc}/u.test(v)
function validate(r: PluginRequest) {
  const fields = ['type', 'action']
  if ('localSessionId' in r) {
    if (!validId(r.localSessionId) || r.action === 'attach' || r.action === 'create' && !r.boardId) throw invalid()
    fields.push('localSessionId')
  }
  if (r.type !== 'canvasPlugin' || !['list','read','create','attach','createBoard'].includes(r.action)) throw invalid()
  if (r.action !== 'list' && r.action !== 'createBoard') {
    fields.push('pluginId')
    if (!canvasPlugins.some(p => p.pluginId === r.pluginId)) throw invalid()
  }
  if (r.action === 'attach' || r.action === 'read') {
    fields.push('id')
    if (!validId(r.id)) throw invalid()
  }
  if (r.action === 'createBoard' || r.action === 'create' || r.action === 'attach') {
    fields.push('operationId')
    if (!validId(r.operationId) || !/^[a-zA-Z0-9_-]{1,96}$/.test(r.operationId)) throw invalid()
  }
  if (r.action === 'create' || r.action === 'createBoard') {
    fields.push('title')
    if (typeof r.title !== 'string' || !r.title.trim() || r.title.length > 100 || /\p{Cc}/u.test(r.title)) throw invalid()
  }
  if (r.action === 'attach' || (r.action === 'create' && ('boardId' in r || 'expectedGraphRevision' in r))) {
    fields.push('boardId','expectedGraphRevision')
    if (!validId(r.boardId) || !Number.isSafeInteger(r.expectedGraphRevision) || r.expectedGraphRevision! < 0) throw invalid()
    if (r.action === 'attach') {
      fields.push('expectedRevision')
      if (!Number.isSafeInteger(r.expectedRevision) || r.expectedRevision < 0) throw invalid()
    }
  }
  if (Object.keys(r).some(k => !fields.includes(k))) throw invalid()
}

/** Ownership is the current Main profile, never a renderer-provided project ID.
 * Legacy project links are not standalone works. Native stores are authoritative. */
export class NativeToolbox {
  private readonly linking = new Set<string>()
  constructor(private readonly d: Dependencies) {}
  private enabled() {
    return canvasPlugins.map(p => p.pluginId).filter(id => (!this.d.projectId || this.d.filePlugins.includes(id)) && (id !== 'editing' || this.d.edits) && (id !== 'photocraft' || this.d.photoEditor))
  }
  private async boards() {
    const { core, projects, projectId, workflows } = this.d
    const [data,tasks] = await Promise.all([core.readVideoToolData(),projects.list('task')])
    const result: PluginBoard[] = []
    const linksByBoard = new PluginBoards()
    const order = new Map([...tasks].sort((a,b) => Number(a.value.sortOrder)-Number(b.value.sortOrder) || a.id.localeCompare(b.id))
      .map((task, index) => [task.value.workspaceItemId, index]))
    const items = projectId ? [...data.workspaceItems].sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity)) : data.workspaceItems
    for (const item of items) {
      if (item.kind !== 'canvas') continue
      const links = tasks.filter(t => t.value.workspaceItemId === item.id)
      if (projectId ? links.length !== 1 || links[0]?.projectId !== projectId || links[0].value.phase !== 'committed' || links[0].value.taskKind !== 'canvas' : links.length !== 0) continue
      const owner = await projects.canvasWorkflowOwnerId(item.id)
      const workflowId = createCanvasPrimaryWorkflow(owner).id
      // An unopened legacy workspace may not have a graph. Listing never creates one.
      const graph = await workflows.getWorkflow(workflowId).catch(error => { if (projectId) throw error; return undefined })
      if (!graph || graph.id !== workflowId || graph.projectId !== owner) {
        if (projectId) throw invalid()
        continue
      }
      result.push({ id: item.id, title: item.title, revision: graph.revision })
      if (projectId) linksByBoard.index(item.id, graph)
    }
    const active = result.find(b => b.id === data.activeWorkspaceItem?.id) ?? result[0]
    return { boards: result, linksByBoard, active }
  }
  private async documents(pluginId: PluginId, onlyId?: string): Promise<PluginDocument[]> {
    const { core, animation, edits, projects, projectId } = this.d
    const hidden = new Set(projectId ? [] : (await projects.list('link')).map(l => l.value.objectId))
    const result: PluginDocument[] = []
    const add = (id: string, title: string, revision: number, attachable = false, preview?:string) => {
      if (!hidden.has(id)) result.push({ pluginId, id, title, revision, attachable, ...(preview && (/^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/u.test(preview) || parseManagedContentLocator(preview)) ? {preview} : {}) })
    }
    if (pluginId === 'storyboard') {
      for (let offset = 0; ; ) {
        const page = await core.getStoryboardRuntime().api.listStoryboardBooks({ offset, limit: 50 })
        for (const b of page.items) if (!b.deletedAt) add(b.bookId,b.title,b.revision,true)
        offset += page.items.length
        if (!page.items.length || offset >= page.total) break
      }
    } else if (pluginId === 'photocraft' && this.d.photoEditor) {
      // Canvas reads one source per node. Avoid thumbnailing the entire library for each binding.
      const photos = onlyId ? [await this.d.photoEditor.get(onlyId)] : await this.d.photoEditor.list()
      for (const doc of photos) add(doc.id, doc.title, doc.revision, true, doc.preview)
    } else if (pluginId === 'editing' && edits) {
      const owned = new Set(projectId ? [] : (await projects.list('task')).map(t => t.value.workspaceItemId))
      for (const e of await edits.list()) {
        if (!projectId && e.canvas) {
          const item = (await core.readVideoToolData()).workspaceItems.find(i => i.kind === 'canvas' && i.workflowOwnerId === e.canvas?.workflowOwnerId)
          if (!item || owned.has(item.id)) continue
        }
        add(e.id,e.name,e.revision,!e.canvas)
      }
    } else if (pluginId === 'director' || pluginId === 'animation') {
      let cursor: string | undefined
      do {
        const query = { limit: 50, ...(cursor ? {cursor} : {}) }
        const page = pluginId === 'director' ? await core.getDirectorRuntime().api.listDirectorScenes(query) : await animation.listCatalog(query)
        for (const item of page.items) if (!item.deletedAt && (projectId || !('projectIds' in item) || !item.projectIds.length)) add(item.id,item.title,item.revision,true,'projectIds' in item ? item.previewUrl : item.preview?.dataUrl)
        cursor = page.nextCursor
      } while (cursor)
    }
    return result
  }
  async execute(r: PluginRequest, agentProjectId?: string) {
    validate(r)
    // The home store can contain several projects. Resolve an active primary
    // conversation here and only return documents actually bound to its boards.
    if (r.localSessionId) {
      if (agentProjectId !== undefined || this.d.projectId) throw invalid()
      const session = await this.d.projects.session?.(r.localSessionId)
      if (!session?.projectId || session.id !== r.localSessionId || session.value.role !== 'primary' ||
          session.value.lifecycle === 'archived' || /^home-(?:tool|canvas)-/.test(session.projectId)) throw invalid()
      return new NativeToolbox({ ...this.d, projectId: session.projectId }).executeScoped(r, true)
    }
    if (agentProjectId !== undefined) {
      if (!(r.action === 'read' || r.action === 'create' && r.boardId) || !agentProjectId || this.d.projectId && this.d.projectId !== agentProjectId) throw invalid()
      if (!this.d.projectId) return new NativeToolbox({ ...this.d, projectId: agentProjectId }).executeScoped(r, true)
    }
    return this.executeScoped(r)
  }
  private async executeScoped(r: PluginRequest, boundOnly = false) {
    const { projectId, projects, core, edits, animation } = this.d
    const root = projectId ? await projects.requireProject(projectId) : undefined
    const available = this.enabled()
    if (r.action === 'list') {
      const listing = await collectPluginAvailability(available,id=>this.documents(id))
      const { boards, linksByBoard, active } = await this.boards()
      return { ...(root ? { project: { id: root.id, title: root.value.title } } : {}),
        ...(root && active ? {activeBoardId:active.id} : {}), ...listing, boards,
        documents: listing.documents.map(doc => linksByBoard.locate(doc)).filter(doc => !boundOnly || !!doc.boardId) } satisfies PluginCatalog
    }
    if (r.action === 'createBoard') {
      const { workflows } = this.d
      if (!projectId || !projects.createTask || !workflows.getPrimaryWorkflow) throw invalid()
      const sessionId = r.localSessionId ?? (await projects.list('session', projectId))
        .find(session => session.value.role === 'primary' && session.value.lifecycle !== 'archived')?.id
      if (!sessionId) throw invalid()
      const task = await projects.createTask({
        operationId: 'toolbox-board-' + r.operationId, projectId, sessionId, kind: 'canvas', title: r.title.trim(),
      }) as {workspaceItemId: string}
      const owner = await projects.canvasWorkflowOwnerId(task.workspaceItemId)
      await workflows.getPrimaryWorkflow(owner, createCanvasPrimaryWorkflow)
      const board = (await this.boards()).boards.find(item => item.id === task.workspaceItemId)
      if (!board) throw invalid()
      return { board }
    }
    if (!available.includes(r.pluginId)) throw invalid()
    if (r.action === 'create') {
      if (!projectId && r.boardId) throw invalid()
      const scope = projectId ? await this.boards() : undefined
      const target = r.boardId ? scope?.boards.find(b => b.id === r.boardId) : scope?.active
      if (projectId && (!target || (r.expectedGraphRevision !== undefined && target.revision !== r.expectedGraphRevision))) throw invalid()
      const title = r.title.trim(), operationId = `toolbox-${r.operationId}`
      let id: string
      switch (r.pluginId) {
        case 'storyboard': id = (await core.getStoryboardRuntime().api.createStoryboardBook({commandId: operationId,title})).book.bookId; break
        case 'editing': if (!edits) throw invalid(); id = (await edits.create({operationId,name:title})).id; break
        case 'photocraft':
          if (!this.d.photoEditor) throw invalid()
          id = (await this.d.photoEditor.create({ operationId, title })).id
          break
        case 'animation': id = (await animation.create({operationId,title,template:'blank'})).id; break
        case 'director': id = (await core.getDirectorRuntime().api.createDirectorScene({operationId,title,editor:'agentic'})).id; break
      }
      if (!target) return this.read(r.pluginId,id)
      const doc = await this.read(r.pluginId,id)
      const linked = scope!.linksByBoard.locate(doc)
      if (linked.boardId === target.id) return linked
      if (linked.boardId) throw invalid()
      const receipt = await this.attach({ type:'canvasPlugin', action:'attach', pluginId:r.pluginId, id,
        operationId:r.operationId, boardId:target.id, expectedGraphRevision:target.revision, expectedRevision:doc.revision })
      const created = await this.read(r.pluginId,id)
      const result = (await this.boards()).linksByBoard.locate(created)
      if (result.boardId !== target.id || result.nodeId !== receipt.nodeId) throw invalid()
      return result
    }
    if (r.action === 'attach') return this.attach(r)
    const document = await this.read(r.pluginId, r.id)
    const located = projectId ? (await this.boards()).linksByBoard.locate(document) : document
    if (boundOnly && !located.boardId) throw invalid()
    return located
  }
  private async attach(r: Extract<PluginRequest,{action:'attach'}>) {
    const key = r.pluginId + '/' + r.id
    if (this.linking.has(key)) throw invalid()
    this.linking.add(key)
    try {
      const document = await this.read(r.pluginId,r.id)
      const { boards, linksByBoard } = await this.boards()
      if (!boards.some(b => b.id === r.boardId)) throw invalid()
      const linked = linksByBoard.locate(document)
      if (linked.boardId && linked.boardId !== r.boardId) throw invalid()
      const owner = await this.d.projects.canvasWorkflowOwnerId(r.boardId)
      if (linked.boardId) {
        const graph = await this.d.workflows.getWorkflow(createCanvasPrimaryWorkflow(owner).id)
        const prefix = r.pluginId === 'editing' ? 'toolbox-edit-' : r.pluginId === 'storyboard' ? 'toolbox-' : 'toolbox-source-'
        if (!graph.appliedCanvasCommands?.some(c => c.commandId === prefix + r.operationId &&
          c.nodeIdentityAssignments?.some(n => n.permanentNodeId === linked.nodeId))) throw invalid()
      }
      return await this.writeAttachment(r,document,owner)
    } finally {
      this.linking.delete(key)
    }
  }
  private async writeAttachment(r: Extract<PluginRequest,{action:'attach'}>, document: PluginDocument, owner: string) {
    const { edits, core } = this.d
    if (r.pluginId === 'editing' && edits) {
      return attachEdit(r,owner,edits,this.d.workflows)
    }
    if (!document.attachable || document.revision !== r.expectedRevision) throw invalid()
    if (r.pluginId === 'director' || r.pluginId === 'animation' || r.pluginId === 'photocraft') return attachSource(r,document,owner,this.d.workflows)
    if (r.pluginId === 'storyboard') return core.getStoryboardRuntime().api.addStoryboardToCanvas({
      commandId: `toolbox-${r.operationId}`, bookId:r.id, workspaceItemId:r.boardId, expectedGraphRevision:r.expectedGraphRevision,
      expectedBookRevision:r.expectedRevision,
    })
    throw invalid()
  }
  private async read(pluginId: PluginId,id: string) {
    const doc = (await this.documents(pluginId, id)).find(d => d.id === id)
    if (!doc) throw invalid()
    return doc
  }
}
