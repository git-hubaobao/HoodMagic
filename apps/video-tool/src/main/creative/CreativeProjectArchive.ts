import { isLegacyVideoArchive } from '../projects/files/LegacyVideoArchive'
import { capturePlans } from '../projects/files/ProjectPlanHistory'
import { privateDirectorSignature, collectProjectFileDirectors, restoreProjectFileDirectors } from '../projects/files/ProjectFileDirectors'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { Dialog } from 'electron'
import { capturePhotos, photoRecords, restorePhotos } from '../photo-editor/PhotoFiles'
import type { AnimationContent, AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import { parseAnimationContent } from '../../shared/animation/model'
import type { CreativeArchiveReceipt, ImportedChatHistoryEntry, ImportedChatOutput } from '../../shared/creative/archive'
import type { CreativeRecord, CreativeSession } from '../../shared/creative/contracts'
import type { PortableStoryboardDocument } from '../../shared/workbench/portableStoryboard'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { AnimationService } from '../animation/AnimationService'
import type { ChatTextService } from '../workbench/chatText/ChatTextService'
import { managedContentUrl } from '../workbench/library/ManagedContentStore'
import type { ManagedWorkbenchContent, WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { stageProjectContainer, type StagedProjectContainer } from '../workbench/projects/ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from '../workbench/projects/ProjectContainerWriter'
import { validateStagedPortableProject } from '../workbench/projects/PortableProjectValidation'
import { allocateProjectIdentities, type ProjectIdentityMap } from '../workbench/projects/PortableProjectIdentityMap'
import { ProjectImportPublication, type ProjectImportIntent } from '../workbench/projects/ProjectImportPublication'
import type { PortableProjectBundle } from '../../shared/workbench/portableProject'
import type { LibraryFolder, LibraryPage, LibraryScope } from '../../shared/workbench/libraryContracts'
import { libraryScopeKey } from '../../shared/workbench/libraryValidation'
import { allocateStoryboardIdentities, parsePortableStoryboard, remapPortableStoryboard } from '../workbench/storyboard/StoryboardPortable'
import { copyDirectorSceneIdentities } from '../workbench/director/DirectorSceneService'
import { registerPortableTransferredHistory } from '../features/generation/GenerationRuntimeHostPortableTransferredHistory'
import type { GenerationStore } from '../features/generation/GenerationStore'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { creativePortableValue, creativeIdentityReferences, parseCreativeManifest, parseCreativePayload, remapCreativeIdentities, type CreativeArchiveLibrary, type CreativeArchiveManifest, type CreativeArchivePayload } from './CreativeArchiveModel'

import { captureIntents, intentHistory } from '../projects/files/ProjectIntentHistory'
import type { AtomicGenerationRuntimeProjection } from '../features/generation/GenerationRuntimeReadModel'
import { ProjectFileStore, type OpenProjectFile, type SaveProjectFile } from '../projects/files/ProjectFileStore'
import { libraryArtifactMetadata } from '../workbench/library/WorkbenchLibrarySources'
import { bindLibraryViews, restoredArtifacts, restoreLibraryViews, type RestoredArtifacts } from '../projects/files/ProjectFileLibrary'
import { captureProjectStoryboards } from '../projects/files/ProjectFileStoryboards'
import { preservedStoryboardIds } from '../projects/files/ProjectFileStoryboardCopy'
import { privateLibraryRevision, privateStoryboardInventory } from '../projects/files/ProjectFilePreflight'
import { captureWorkerHistory, projectWorkerHistoryLinks } from '../projects/files/ProjectFileWorkerHistory'
import { collectProjectFileAnimations, projectFileAnimationsRevision, restoreProjectFileAnimations } from '../projects/files/ProjectFileAnimations'
import { collectProjectFileEdits, projectFileEditsRevision, restoreProjectFileEdits, withProjectFileEditCapture } from '../projects/files/ProjectFileEdits'
import { assembleCheckpoint, boardIdentities, contentIds, creativeMutations, jsonEntry, subContainer, unsupported, type ProjectCapture } from '../projects/files/ProjectFileModel'
import { canvasProjectSnapshotSignature } from '../workbench/projects/CanvasProjectCollector'

type Dependencies = { projects: CreativeProjectService; core: MainCoreRuntime; workflows: MainWorkflowRuntime; animation: AnimationService; chatText: ChatTextService; dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog'> }
type Plan = { identities: Record<string, string>; canvases: Record<string, ProjectIdentityMap>; storyboard: ReturnType<typeof allocateStoryboardIdentities>; libraryFolderNames?: Record<string, string> }
function librarySelections(payload: unknown) {
  const entries = new Set<string>(), placements = new Map<string, string>()
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return
    const row = value as Record<string, unknown>
    if (row.documentKind === 'imported_library_provenance') return
    const entryId = row.kind === 'library_entry' ? row.id : row.objectKind === 'library_entry' ? row.objectId : row.entryId
    if (typeof entryId === 'string') {
      entries.add(entryId)
      if (typeof row.placementId === 'string') {
        if (placements.has(row.placementId) && placements.get(row.placementId) !== entryId) throw new Error('Conflicting project library selections.')
        placements.set(row.placementId, entryId)
      }
    }
    for (const item of Object.values(value)) visit(item)
  }
  visit(payload)
  return { entries, placements }
}

/** A closed, hash-bound project archive. Import publishes business documents only;
 * no runtime, extension, code compilation, rendering or supplier request is started. */
export class CreativeProjectArchive {
  private readonly store: WorkbenchStorePort
  private readonly active = new Map<string, Promise<unknown>>()
  constructor(private readonly d: Dependencies) { this.store = d.projects.store }
  private exclusive<T>(key: string, work: () => Promise<T>): Promise<T> { const prior = this.active.get(key); if (prior) return prior as Promise<T>; const promise = work().finally(() => this.active.delete(key)); this.active.set(key, promise); return promise }

  /** Main-only. The destination has already been chosen by the host, never by Renderer. */
  saveFile(input: SaveProjectFile): Promise<CreativeArchiveReceipt> { return this.checkpoint(input, false) }
  saveCopy(input: SaveProjectFile): Promise<CreativeArchiveReceipt> { return this.checkpoint(input, true) }

  async templateCapture(projectId: string) {
    const before = await this.privateSignature(projectId)
    const capture = await withProjectFileEditCapture(() => this.collect(projectId, `template-${randomUUID()}`, true))
    if (before !== await this.privateSignature(projectId)) throw new Error('The project changed while preparing the template.')
    return capture
  }

  private async checkpoint(input: SaveProjectFile, copy: boolean) {
    const { core, projects } = this.d
    const files = new ProjectFileStore(projects, core.getVideoToolDataDir())
    return files.save(input, copy, async () => {
      const before = await this.privateSignature(input.projectId)
      const capture = await withProjectFileEditCapture(() => this.collect(input.projectId, `file-${randomUUID()}`, true))
      const assembled = await assembleCheckpoint(capture, copy, id => core.getWorkbenchLibraryService().managed.resolve(id))
      return { entries: assembled.entries, projectId: assembled.payload.project.sourceId, check: async () => {
        if (before !== await this.privateSignature(input.projectId)) throw new Error('The project changed during save. Retry the checkpoint.')
      } }
    })
  }

  private async privateSignature(projectId: string) {
    const { core, projects, workflows } = this.d
    const project = await projects.requireProject(projectId), data = await core.readVideoToolData(), tasks = await projects.list('task', projectId)
    if ((await projects.list('project')).length !== 1 || !tasks.length || data.workspaceItems.length !== tasks.length ||
        tasks.some(t => t.value.phase !== 'committed' || t.value.taskKind !== 'canvas') ||
        (await projects.list('session', projectId)).some(s => s.value.role !== 'primary') ||
        (await projects.list('document', projectId)).some(d => ['imported_chat_history','chat_media_history'].includes(String(d.value.documentKind)))) throw unsupported()
    const graphs = []
    for (const task of tasks) {
      const id = String(task.value.workspaceItemId)
      if (await projects.canvasWorkflowOwnerId(id) !== id) throw unsupported()
      const workflow = await workflows.getWorkflowRepository().getWorkflow(createPrimaryWorkflow(id).id)
      if (workflow.projectId !== id || workflow.nodes.some(n => n.type === 'compatibility' && !isLegacyVideoArchive(n))) throw unsupported()
      const projection = await core.getGenerationStorageRuntime().readModel.readAtomicProjection(workflow.id)
      graphs.push(canvasProjectSnapshotSignature(workflow, projection))
    }
    const checks = await projects.readChecks(projectId, ['session','task','link','document','work','operation'])
    const library = core.getWorkbenchLibraryService()
    await library.initialize(); await library.sources.sync(true)
    const libraryRevision = await privateLibraryRevision(core.getVideoToolDataDir())
    const storyboards = await privateStoryboardInventory(core.getVideoToolDataDir())
    const directors = await privateDirectorSignature(core.getVideoToolDataDir())
    const animations = await projectFileAnimationsRevision(this.store)
    const photos = await photoRecords(projects,projectId)
    const edits = await projectFileEditsRevision(core.getVideoToolDataDir())
    return creativeFingerprint({ project, checks, graphs, libraryRevision, storyboards, edits, animations, directors, photos, boards: data.workspaceItems.map(item => [item.id, item.title]) })
  }

  openFile(input: OpenProjectFile): Promise<CreativeArchiveReceipt> {
    const { core, projects } = this.d
    const files = new ProjectFileStore(projects, core.getVideoToolDataDir())
    return files.open(input, async ({ manifest, payload, boards, edits, animations, directors, photos }, staged, resume) => {
      const existing = (await core.readVideoToolData()).workspaceItems
      if (existing.some(item => !resume || item.kind !== 'canvas' || item.workflowOwnerId !== item.id || !boards.has(item.id))) throw new Error('Open requires an empty workspace.')
      const operationId = `restore-${manifest.packageId}`
      const inventory = await privateStoryboardInventory(core.getVideoToolDataDir())
      const storyboard = preservedStoryboardIds(payload.storyboards)
      if (inventory.some(book => !resume || !Object.hasOwn(storyboard.books, book.bookId))) throw unsupported()
      await this.installOriginals(operationId, payload, staged)
      await restoreProjectFileDirectors(core.getVideoToolDataDir(), directors, resume)
      if (payload.storyboards.books.length) {
        await this.store.workbench({ type: 'importStoryboardPortable', input: { operationId: `${operationId}:storyboards`, document: payload.storyboards } })
      }
      const projections = new Map<string, AtomicGenerationRuntimeProjection>()
      const ids: Record<string, string> = Object.create(null)
      for (const task of payload.tasks) {
        const board = boards.get(task.workspaceItemId)!
        const imported = await this.importCanvas(operationId, task, board, subContainer(staged, task.canvasPath!), boardIdentities(board, task.workspaceItemId, storyboard), payload.storyboards, true)
        projections.set(imported.workflow.id, await core.getGenerationStorageRuntime().readModel.readAtomicProjection(imported.workflow.id))
      }
      await restoreProjectFileEdits(core.getVideoToolDataDir(), edits, resume, this.d.workflows.getWorkflowRepository())
      if (payload.library) {
        const identities = Object.fromEntries([...creativeIdentityReferences(payload.library)].map(id => [id, id]))
        const outputs = new Set([...(edits.deliveries ?? []).map(d => d.contentId), ...animations.renders.flatMap(r => r.contentId ? [r.contentId] : [])])
        await this.importLibrary(operationId, manifest.projectId, payload.library, { identities, canvases: {}, storyboard }, ids, restoredArtifacts(payload.library, [...projections.values()]), outputs)
        await core.getVideoToolDataStore().transact(data => restoreLibraryViews(payload.library!, ids, data))
      }
      await restoreProjectFileAnimations(this.store, animations, resume, ids)
      return [...creativeMutations(payload, ids, projections), ...await restorePhotos(core.getVideoToolDataDir(),photos,staged,manifest.projectId)]
    })
  }

  async listImportedChatHistory(workspaceItemId: string): Promise<readonly ImportedChatHistoryEntry[]> {
    const data = await this.d.core.readVideoToolData()
    if (!data.workspaceItems.some(item => item.id === workspaceItemId && item.kind === 'chat')) throw new Error('Chat task is unavailable.')
    return (await this.d.projects.list('document')).filter(record => ['imported_chat_history', 'chat_media_history'].includes(String(record.value.documentKind)) && record.value.workspaceItemId === workspaceItemId).flatMap(record => (record.value.entries as readonly ImportedChatHistoryEntry[]).map(entry => ({ ...entry, outputs: entry.outputs.map(output => ({ ...output, ...(output.contentId && output.availability === 'available' ? { previewUrl: managedContentUrl(output.contentId) } : {}) })) })))
  }

  exportProject(input: { operationId: string; projectId: string }): Promise<CreativeArchiveReceipt | { cancelled: true }> {
    return this.exclusive(`export:${input.operationId}`, async () => {
      const prior = await this.d.projects.replay(input.operationId, input); if (prior) return prior.result as CreativeArchiveReceipt
      const project = await this.d.projects.requireProject(input.projectId, false)
      const choice = await this.d.dialog.showSaveDialog({ title: '导出创作项目 / Export creative project', defaultPath: `${project.value.title.replace(/[<>:"/\\|?*]/gu, '_')}.hoodcreative`, filters: [{ name: 'HoodMagic creative project', extensions: ['hoodcreative'] }] })
      if (choice.canceled || !choice.filePath) return { cancelled: true }
      const assembled = await this.collect(input.projectId, input.operationId)
      const result = await writeProjectContainer({ destination: choice.filePath, format: 'zip', entries: assembled.entries, protectedDataDirectory: this.d.core.getVideoToolDataDir() })
      const receipt: CreativeArchiveReceipt = { operationId: input.operationId, projectId: input.projectId, fileCount: result.entries, originalCount: assembled.payload.originals.length, taskCount: assembled.payload.tasks.length }
      await this.d.projects.commit(input.operationId, input, [], receipt, { projectId: input.projectId, type: 'project_exported', data: receipt })
      return receipt
    })
  }

  /** Main-only explicit path methods make local contract tests and recovery reproducible. */
  async collect(projectId: string, operationId: string, privateFile = false): Promise<ProjectCapture> {
    const editGraphs: import('@hoodmagic/video-core').WorkflowDocument[] = []
    const boards: ProjectCapture['boards'] = new Map()
    const project = await this.d.projects.requireProject(projectId, false), data = await this.d.core.readVideoToolData(), snapshot = await this.d.projects.snapshot(projectId)
    const entries: ProjectWriteEntry[] = [], tasks: CreativeArchivePayload['tasks'][number][] = []
    const books = new Map<string, PortableStoryboardDocument['books'][number]>(), sbContents = new Map<string, PortableStoryboardDocument['contents'][number]>()
    const mergeStoryboards = (document: PortableStoryboardDocument) => { for (const book of document.books) { const id = book.document.book.bookId, prior = books.get(id); if (prior && creativeFingerprint(prior) !== creativeFingerprint(book)) throw new Error('A shared storyboard changed during project capture. Save and retry.'); books.set(id, book) } for (const content of document.contents) sbContents.set(creativeFingerprint(content), content) }
    for (const task of [...snapshot.tasks].sort((a, b) => a.value.sortOrder - b.value.sortOrder || a.createdAt.localeCompare(b.createdAt))) {
      const item = data.workspaceItems.find(item => item.id === task.value.workspaceItemId); if (!item) throw new Error('A project child task is missing.')
      const base = { id: task.id, workspaceItemId: item.id, kind: item.kind, title: item.title, sortOrder: task.value.sortOrder }
      if (item.kind === 'canvas') {
        const workflow = await this.d.workflows.getWorkflowRepository().getPrimaryWorkflow(await this.d.projects.canvasWorkflowOwnerId(item.id)), prefix = `canvases/canvas-${tasks.length}`
        const portable = await this.d.core.getWorkbenchProjectRuntime().collector.collect({ operationId: `${operationId}:canvas:${task.id}`, workspaceItemId: item.id, expectedRevision: workflow.revision, snapshotScope: 'project' })
        if (privateFile) { boards.set(item.id, portable); editGraphs.push(workflow) }
        entries.push(...portable.entries.map(entry => ({ ...entry, path: `${prefix}/${entry.path}` })))
        if (!privateFile && portable.bundle.storyboards) mergeStoryboards(portable.bundle.storyboards)
        tasks.push({ ...base, ...(privateFile && task.value.sessionId ? { sessionId: task.value.sessionId } : {}), kind: 'canvas', canvasPath: prefix, sourceWorkflowId: workflow.id })
      } else {
        const messages = []; let cursor: string | undefined
        do { const page = await this.d.chatText.messages({ workspaceItemId: item.id, limit: 100, ...(cursor ? { cursor } : {}) }); for (const message of page.items) messages.push({ message, versions: await this.d.chatText.versions({ workspaceItemId: item.id, messageId: message.id }) }); cursor = page.nextCursor } while (cursor)
        tasks.push({ ...base, kind: 'chat', text: messages, draft: (await this.d.chatText.draft(item.id)).text, media: await this.captureChatMedia(item.id, operationId) })
      }
    }
    const linkedBooks = snapshot.links.filter(link => ['storyboard', 'storyboard_book'].includes(String(link.value.objectKind))).map(link => String(link.value.objectId))
    if (!privateFile && linkedBooks.length) mergeStoryboards(await this.store.workbench({ type: 'captureStoryboardPortable', input: { bookIds: [...new Set(linkedBooks)], includeHistory: true } }))
    const storyboards = privateFile ? await captureProjectStoryboards(this.store, this.d.core.getVideoToolDataDir())
      : { version: 1 as const, scope: 'history' as const, books: [...books.values()], contents: [...sbContents.values()] }
    const directors: CreativeArchivePayload['directors'][number][] = [], animations: CreativeArchivePayload['animations'][number][] = []
    if (!privateFile) for (const identity of new Set(snapshot.links.filter(l => ['director_scene', 'director'].includes(String(l.value.objectKind))).map(l => String(l.value.objectId)))) { const scene = await this.d.core.getDirectorRuntime().scenes.get(identity); directors.push({ scene, versions: await this.d.core.getDirectorRuntime().scenes.versions(identity) }) }
    if (!privateFile) for (const identity of new Set(snapshot.links.filter(l => l.value.objectKind === 'animation').map(l => String(l.value.objectId)))) { const animation = await this.d.animation.get(identity); animations.push({ id: identity, current: animation.content, versions: await this.d.animation.versions(identity), renders: await this.d.animation.renders(identity) }) }
    const raw = { version: 1 as const, project: { sourceId: project.id, title: project.value.title, brief: project.value.brief, creationMode: project.value.creationMode }, sessions: await this.d.projects.list('session',projectId) as readonly CreativeSession[], documents: snapshot.documents.filter(doc => !['imported_chat_history', 'chat_media_history'].includes(String(doc.value.documentKind))), links: snapshot.links, tasks, storyboards, directors, animations, originals: [], workHistory: snapshot.work }
    const projections = new Map<string, AtomicGenerationRuntimeProjection>()
    if (privateFile) {
      for (const task of tasks) if (task.sourceWorkflowId) projections.set(task.sourceWorkflowId, await this.d.core.getGenerationStorageRuntime().readModel.readAtomicProjection(task.sourceWorkflowId))
      const operations = await this.d.projects.list('operation',projectId)
      const history = captureIntents([...operations, ...raw.documents], projections)
      const workers = captureWorkerHistory(projectId, snapshot.work, operations)
      raw.links = projectWorkerHistoryLinks(raw.links, workers)
      history.push(...workers, ...capturePlans(operations, projections))
      raw.workHistory = []
      raw.documents = [...raw.documents.filter(doc => doc.value.documentKind !== intentHistory), ...history].map(doc =>
        doc.value.kind === undefined && doc.value.documentKind === undefined && typeof doc.value.text === 'string' && typeof doc.value.title === 'string'
          ? { ...doc, value: { ...doc.value, kind: 'text' } } : doc)
    }
    const selected = await this.captureLibrary(raw, operationId, privateFile)
    const library = privateFile ? bindLibraryViews(selected, [...boards.values()].map(b => b.bundle), [...projections.values()], data) : selected
    if (privateFile) raw.sessions = raw.sessions.map(s => {
      const { title, workspaceId, role, messages, draft, draftContext, lifecycle, agentWork } = s.value
      return { ...s, value: { title, workspaceId, role, messages, draft, ...(agentWork ? {agentWork} : {}), ...(draftContext ? { draftContext } : {}), ...(lifecycle ? { lifecycle } : {}) } }
    })
    const payloadBase = creativePortableValue({ ...raw, library }) as CreativeArchivePayload
    const originals: CreativeArchivePayload['originals'][number][] = []
    const directorFile = privateFile ? await collectProjectFileDirectors(this.d.core.getVideoToolDataDir()) : undefined
    const animationFile = privateFile ? await collectProjectFileAnimations(this.store) : undefined
    const edits = privateFile ? await collectProjectFileEdits(this.d.core.getVideoToolDataDir(), editGraphs) : undefined
    for (const id of contentIds({ payloadBase, directorOriginals: directorFile?.originals, editOriginals: edits?.originals, animationOriginals: animationFile?.originals })) {
      const original = await this.d.core.getWorkbenchLibraryService().managed.resolve(id)
      originals.push({ contentId: original.content.id, sha256: original.content.sha256, sizeBytes: original.content.sizeBytes, mimeType: original.content.mimeType, name: original.content.originalName, path: `blobs/${id}` })
      entries.push({ path: `blobs/${id}`, sha256: original.content.sha256, sizeBytes: original.content.sizeBytes, source: { kind: 'file', filePath: original.filePath } })
    }
    const payload = parseCreativePayload({ ...payloadBase, originals })
    const photos = await photoRecords(this.d.projects,projectId)
    if (photos.length && !privateFile) throw new Error('请另存 .hoodcreative 以保留 图片编辑器文档。 / Save a project file to include image documents.')
    if (edits && animationFile && directorFile) {
      await capturePhotos(this.d.core.getVideoToolDataDir(),photos,entries)
      return { payload, entries, boards, edits, directors: directorFile, animations: animationFile, photos }
    }
    entries.push(jsonEntry('project.json', payload))
    const manifest: CreativeArchiveManifest = { format: 'hoodmagic-creative', version: 1, packageId: randomUUID(), createdAt: new Date().toISOString(), files: entries.map(({ path, sha256, sizeBytes }) => ({ path, sha256, sizeBytes })) }
    entries.push(jsonEntry('manifest.json', manifest)); return { payload, entries, boards }
  }

  private async captureLibrary(payload: Omit<CreativeArchivePayload, 'library'>, operationId: string, privateFile: boolean): Promise<CreativeArchiveLibrary> {
    const { entries: requestedEntries, placements: requestedPlacements } = librarySelections(payload), requestedFolders = new Set<string>()
    for (const link of payload.links) { if (link.value.objectKind === 'library_entry') requestedEntries.add(String(link.value.objectId)); if (link.value.objectKind === 'library_folder') requestedFolders.add(String(link.value.objectId)) }
    if (!privateFile && !requestedEntries.size && !requestedFolders.size) return { entries: [], folders: [], placements: [] }
    const library = this.d.core.getWorkbenchLibraryService(); await library.initialize()
    const scopes = new Map<string, LibraryScope>([['local', { kind: 'local' }]])
    if (!privateFile) for (const connection of await library.dependencies.listCloudConnections()) if (connection.connectionId) { const scope: LibraryScope = { kind: 'cloud', connectionId: connection.connectionId }; scopes.set(libraryScopeKey(scope), scope) }
    if (!privateFile) for (const id of requestedEntries) for (const placement of (await library.sources.requireEntry(id)).placements) scopes.set(libraryScopeKey(placement.scope), placement.scope)
    const folders = new Map<string, LibraryFolder>(), rows = new Map<string, LibraryPage['items'][number]>(), revisions = new Set<number>()
    for (const scope of scopes.values()) for (const trash of privateFile ? [false] : [false, true]) {
      let cursor: string | undefined
      do { const page = await this.store.workbench({ type: 'list', input: { scope, trash, limit: 100, ...(cursor ? { cursor } : {}) } }); revisions.add(page.revision); for (const folder of page.folders) folders.set(folder.id, folder); for (const row of page.items) rows.set(row.placement.id, row); cursor = page.nextCursor } while (cursor)
    }
    if (revisions.size !== 1) throw new Error('The library changed during project capture. Save and retry.')
    for (const id of requestedFolders) if (!folders.has(id)) throw new Error('A project library folder is unavailable.')
    const subtree = new Set(privateFile ? folders.keys() : requestedFolders)
    let changed = true
    while (changed) { changed = false; for (const folder of folders.values()) if (folder.parentId && subtree.has(folder.parentId) && !subtree.has(folder.id)) { subtree.add(folder.id); changed = true } }
    // An entry grants its bytes, not the names or ancestry of its other placements.
    for (const [placementId, entryId] of requestedPlacements) {
      if (rows.get(placementId)?.entry.id !== entryId) throw new Error('A project library selection is unavailable.')
    }
    const placements: CreativeArchiveLibrary['placements'][number][] = []
    const placed = new Set<string>()
    for (const { entry, placement } of rows.values()) {
      const inFolder = placement.folderId !== null && subtree.has(placement.folderId)
      if (!privateFile && !inFolder && !requestedPlacements.has(placement.id)) continue
      if (privateFile && placement.folderId !== null && !inFolder) throw unsupported()
      requestedEntries.add(entry.id); placed.add(entry.id)
      placements.push({ id: placement.id, entryId: entry.id, folderId: inFolder ? placement.folderId : null,
        revision: placement.revision, origin: placement.scope.kind, ...(placement.deletedAt ? { deletedAt: placement.deletedAt } : {}) })
    }
    const captured: CreativeArchiveLibrary['entries'][number][] = []
    for (const id of requestedEntries) {
      const stored = await library.sources.requireEntry(id)
      if (privateFile && (!placed.has(id) || stored.placements.some(p => p.scope.kind !== 'local' || p.deletedAt))) throw unsupported()
      if (!placed.has(id)) placements.push({ id: `portable-${creativeFingerprint(id).slice(0, 32)}`, entryId: id, folderId: null, revision: 1, origin: 'local' })
      const original = await library.sources.resolveLocal(stored.entry)
      const imported = 'filePath' in original ? (await library.managed.importFile(original.filePath, { originalName: original.originalName, ownerOperationId: operationId, preserveUndecodable: true })).content : await library.managed.importText(stored.entry.title, original.text, original.mimeType === 'text/markdown' ? 'markdown' : 'plain', operationId)
      if (imported.contentKind !== stored.entry.contentKind) throw new Error('A project library original has a different media kind.')
      const current = await library.sources.requireEntry(id)
      if (current.entry.revision !== stored.entry.revision || creativeFingerprint(current.placements) !== creativeFingerprint(stored.placements)) throw new Error('A project library entry changed during capture. Save and retry.')
      const { title, contentKind, revision, createdAt, source, width, height, durationMs } = stored.entry
      captured.push({ id, title, contentKind, revision, createdAt, source, contentId: imported.id, categories: stored.entry.categories ?? [], ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), ...(durationMs !== undefined ? { durationMs } : {}) })
    }
    const finalPage = await this.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 1 } })
    if (!revisions.has(finalPage.revision)) throw new Error('The library changed during project capture. Save and retry.')
    return { entries: captured, placements, folders: [...subtree].map(id => {
      const { name, parentId, position, revision, scope } = folders.get(id)!
      return { id, name, parentId: parentId && subtree.has(parentId) ? parentId : null, position, revision, origin: scope.kind }
    }) }
  }

  private async captureChatMedia(workspaceItemId: string, operationId: string): Promise<readonly ImportedChatHistoryEntry[]> {
    const data = await this.d.core.readVideoToolData(), histories: ImportedChatHistoryEntry[] = [...await this.listImportedChatHistory(workspaceItemId)]
    const fileOutput = async (id: string, kind: ImportedChatOutput['mediaKind'], path: string | undefined, name: string): Promise<ImportedChatOutput> => {
      if (!path) return { id, mediaKind: kind, name, availability: 'missing' }
      const imported = await this.d.core.getWorkbenchLibraryService().managed.importFile(path, { originalName: name, ownerOperationId: `${operationId}:chat:${id}`, preserveUndecodable: true })
      const c = imported.content
      await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: operationId, referenceId: id, contentId: c.id } })
      return { id, mediaKind: kind, name, availability: 'available', contentId: c.id, sha256: c.sha256, mimeType: c.mimeType, sizeBytes: c.sizeBytes }
    }
    for (const task of data.imageTasks) if (task.request.origin.kind === 'chat' && task.request.origin.workspaceItemId === workspaceItemId) {
      const outputs = []; for (const artifact of data.imageArtifacts.filter(a => a.taskId === task.id)) outputs.push(await fileOutput(artifact.id, 'image', artifact.filePath, `image.${artifact.mimeType === 'image/jpeg' ? 'jpg' : artifact.mimeType.split('/')[1]}`))
      histories.push({ id: task.id, workspaceItemId, kind: 'image', prompt: task.request.prompt, state: task.status, createdAt: task.createdAt, foreignHistory: true, outputs })
    }
    for (const task of data.tasks.filter(t => t.conversationId === workspaceItemId)) histories.push({ id: task.id, workspaceItemId, kind: 'video', prompt: task.prompt ?? '', state: task.status, createdAt: task.createdAt, foreignHistory: true, outputs: [await fileOutput(`${task.id}:video`, 'video', task.localFilePath, 'video.mp4')] })
    const resolveArtifact = createControlledGenerationArtifactPathResolver(this.d.core.getVideoToolDataDir()); let cursor: string | undefined
    do {
      const page = await this.d.core.getChatAudioService().messages({ workspaceItemId, limit: 100, ...(cursor ? { cursor } : {}) })
      for (const item of page.items) { const outputs = []; for (const artifact of item.generation.artifacts) if (artifact.mediaKind === 'audio' || artifact.mediaKind === 'video') outputs.push(await fileOutput(artifact.id, artifact.mediaKind, artifact.availability === 'available' ? await resolveArtifact(artifact) : undefined, artifact.mediaKind === 'audio' ? `audio.${artifact.metadata.mimeType === 'audio/wav' ? 'wav' : artifact.metadata.mimeType === 'audio/mp4' ? 'm4a' : 'mp3'}` : 'soundtrack.mp4')); histories.push({ id: item.message.id, workspaceItemId, kind: 'audio', prompt: item.message.prompt, state: item.generation.runs.at(-1)?.status ?? 'interrupted', createdAt: item.message.createdAt, foreignHistory: true, outputs }) }
      cursor = page.nextCursor
    } while (cursor)
    return histories
  }

  importProject(input: { operationId: string }): Promise<CreativeArchiveReceipt | { cancelled: true }> {
    return this.exclusive(`import:${input.operationId}`, async () => {
      const prior = await this.d.projects.replay(input.operationId, input); if (prior) return prior.result as CreativeArchiveReceipt
      const selectionKey = `${input.operationId}:source`; let selection = await this.d.projects.replay(selectionKey, input)
      if (!selection) { const choice = await this.d.dialog.showOpenDialog({ title: '导入创作项目 / Import creative project', properties: ['openFile'], filters: [{ name: 'HoodMagic creative project', extensions: ['hoodcreative'] }] }); if (choice.canceled || !choice.filePaths[0]) return { cancelled: true }; const result = { sourcePath: choice.filePaths[0] }; await this.d.projects.commit(selectionKey, input, [], result); selection = { result } }
      return this.importFile(input.operationId, (selection.result as { sourcePath: string }).sourcePath)
    })
  }

  async importFile(operationId: string, sourcePath: string): Promise<CreativeArchiveReceipt> {
    const input = { operationId }, prior = await this.d.projects.replay(operationId, input); if (prior) return prior.result as CreativeArchiveReceipt
    const staged = await stageProjectContainer(sourcePath, join(this.d.core.getVideoToolDataDir(), 'creative', 'archive-staging'))
    try {
      const manifestFile = staged.files.get('manifest.json'); if (!manifestFile) throw new Error('Creative manifest missing.')
      const manifest = parseCreativeManifest(JSON.parse(await readFile(manifestFile.filePath, 'utf8')))
      if (staged.files.size !== manifest.files.length + 1) throw new Error('Creative archive contains undeclared files.')
      for (const expected of manifest.files) { const actual = staged.files.get(expected.path); if (!actual || actual.sha256 !== expected.sha256 || actual.sizeBytes !== expected.sizeBytes) throw new Error('Creative archive hash mismatch.') }
      const payload = parseCreativePayload(JSON.parse(await readFile(staged.files.get('project.json')!.filePath, 'utf8')))
      const storyboards = parsePortableStoryboard(payload.storyboards), canvases = new Map<string, PortableProjectBundle>()
      for (const task of payload.tasks) if (task.kind === 'canvas') canvases.set(task.workspaceItemId, await validateStagedPortableProject(subContainer(staged, task.canvasPath!)))
      for (const animation of payload.animations) { parseAnimationContent(animation.current); for (const version of animation.versions) parseAnimationContent(version.content) }
      const declared = new Map(payload.originals.map(original => [original.contentId, original]))
      for (const id of contentIds(payload)) if (!declared.has(id)) throw new Error('Creative archive original closure is incomplete.')
      for (const original of payload.originals) { const file = staged.files.get(original.path); if (!file || file.sha256 !== original.sha256 || file.sizeBytes !== original.sizeBytes) throw new Error('Creative original hash mismatch.') }
      // All package metadata, nested Canvas documents and originals are verified before mutation.
      const planInput = { packageId: manifest.packageId, files: manifest.files }, planKey = `${operationId}:identities`
      let frozen = await this.d.projects.replay(planKey, planInput)
      if (!frozen) {
        const identities: Record<string, string> = {}, canvasMaps: Record<string, ProjectIdentityMap> = {}, storyboard = allocateStoryboardIdentities(storyboards)
        for (const task of payload.tasks) if (task.kind === 'canvas') { const map = allocateProjectIdentities(canvases.get(task.workspaceItemId)!); canvasMaps[task.workspaceItemId] = { ...map, storyboards: storyboard }; identities[task.workspaceItemId] = map.workspaceItemId; identities[task.sourceWorkflowId ?? createPrimaryWorkflow(task.workspaceItemId).id] = map.workflowId; for (const field of ['nodes', 'edges', 'groups', 'materials', 'snapshots', 'outputs', 'documents', 'annotations', 'scenes', 'dependencies'] as const) Object.assign(identities, map[field]) }
        for (const record of [...payload.sessions, ...payload.documents, ...payload.links, ...payload.workHistory]) identities[record.id] = `imported-${randomUUID()}`
        for (const animation of payload.animations) { identities[animation.id] = `animation-${randomUUID()}`; for (const v of [...animation.versions.map(v => v.content), animation.current, ...animation.renders.map(r => r.snapshot)]) for (const entry of [...v.layers, ...v.assets, ...v.audio]) identities[entry.id] ??= `animation-object-${randomUUID()}`; for (const render of animation.renders) identities[render.id] = `animation-render-${randomUUID()}` }
        for (const director of payload.directors) identities[director.scene.id] = `scene-${randomUUID()}`
        for (const task of payload.tasks) for (const history of task.media ?? []) { identities[history.id] ??= `imported-chat-${randomUUID()}`; for (const output of history.outputs) identities[output.id] ??= `imported-output-${randomUUID()}` }
        for (const part of Object.values(storyboard)) Object.assign(identities, part); for (const identity of creativeIdentityReferences(payload)) identities[identity] ??= `imported-identity-${randomUUID()}`;
        const rootNames = new Set((await this.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 1 } })).folders.filter(folder => folder.parentId === null).map(folder => folder.name.normalize('NFKC').toLocaleLowerCase('en-US'))), libraryFolderNames: Record<string, string> = {}
        for (const folder of [...payload.library?.folders ?? []].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))) { let name = folder.name; if (folder.parentId === null) { const key = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-US'); for (let suffix = 0; rootNames.has(key(name)); suffix++) name = `${folder.name.slice(0, 195)} (import-${creativeFingerprint([operationId, folder.id, suffix]).slice(0, 12)})`; rootNames.add(key(name)) } libraryFolderNames[folder.id] = name }
        const result: Plan = { identities, canvases: canvasMaps, storyboard, libraryFolderNames }; await this.d.projects.commit(planKey, planInput, [], result); frozen = { result }
      }
      const plan = frozen.result as Plan, ids = { ...plan.identities }
      await this.installOriginals(operationId, payload, staged)
      const parent = await this.d.projects.createProject({ operationId: `${operationId}:project`, title: payload.project.title, creationMode: payload.project.creationMode }) as { projectId: string; workspaceId: string; sessionId: string }
      ids[payload.project.sourceId] = parent.projectId
      await this.d.projects.updateProject({ operationId: `${operationId}:brief`, projectId: parent.projectId, expectedRevision: 1, brief: payload.project.brief })
      await this.importLibrary(operationId, parent.projectId, payload.library, plan, ids)
      // A single shared book is published once for the entire project closure.
      const sbMap = { ...plan.storyboard, history: { ...plan.storyboard.history, ...ids } }, mappedStoryboards = remapPortableStoryboard(storyboards, sbMap)
      if (storyboards.books.length) await this.store.workbench({ type: 'importStoryboardPortable', input: { operationId: `${operationId}:storyboards`, document: mappedStoryboards } })
      for (const part of Object.values(plan.storyboard)) Object.assign(ids, part)
      for (const task of payload.tasks) {
        if (task.kind === 'canvas') { const imported = await this.importCanvas(operationId, task, canvases.get(task.workspaceItemId)!, subContainer(staged, task.canvasPath!), { ...plan.canvases[task.workspaceItemId]!, storyboards: sbMap }, mappedStoryboards); ids[task.workspaceItemId] = imported.workspaceItemId; const association = await this.d.projects.moveTask({ operationId: `${operationId}:associate:${task.id}`, workspaceItemId: imported.workspaceItemId, projectId: parent.projectId, expectedRevision: 0 }) as { workspaceItemId: string }; void association; const relation = (await this.d.projects.list('task', parent.projectId)).find(record => record.value.workspaceItemId === imported.workspaceItemId); if (relation) ids[task.id] = relation.id }
        else { const created = await this.d.projects.createTask({ operationId: `${operationId}:chat:${task.id}`, projectId: parent.projectId, kind: 'chat', title: task.title }) as { taskId: string; workspaceItemId: string }; ids[task.id] = created.taskId; ids[task.workspaceItemId] = created.workspaceItemId; await this.importChat(operationId, parent.projectId, task, created.workspaceItemId, ids) }
      }
      await this.importAnimations(operationId, payload, ids)
      for (const director of payload.directors) { const sceneId = ids[director.scene.id]!, source = [...director.versions].sort((a, b) => a.revision - b.revision); if (!source.length) source.push({ sceneId: director.scene.id, revision: director.scene.revision, content: director.scene.content, savedAt: director.scene.updatedAt }); let revision = 0; for (const version of source) { const content = copyDirectorSceneIdentities(version.content, sceneId); const result = revision === 0 ? await this.store.workbench({ type: 'createDirectorScene', input: { operationId: `${operationId}:director:${sceneId}:v${version.revision}`, sceneId, content } }) : await this.store.workbench({ type: 'saveDirectorScene', input: { operationId: `${operationId}:director:${sceneId}:v${version.revision}`, sceneId, expectedRevision: revision, content } }); revision = result.revision } }
      const primary = payload.sessions.filter(session => session.value.role === 'primary')
      for (let index = 0; index < primary.length; index++) { const session = primary[index]!; const target = index === 0 ? { sessionId: parent.sessionId } : await this.d.projects.createSession({ operationId: `${operationId}:session:${session.id}`, projectId: parent.projectId, title: session.value.title }) as { sessionId: string }; ids[session.id] = target.sessionId }
      for (const session of primary) { const target = await this.d.projects.session(ids[session.id]!); await this.d.projects.commit(`${operationId}:session-content:${session.id}`, { session, targetId: target.id }, [{ kind: 'session', id: target.id, projectId: parent.projectId, expectedRevision: target.revision, value: { ...target.value, title: session.value.title, draft: session.value.draft, messages: session.value.messages.map(message => ({ ...message, id: `imported-message-${creativeFingerprint([operationId, message.id]).slice(0, 32)}`, ...(message.refs ? { refs: remapCreativeIdentities(message.refs, ids) } : {}) })) } }], { sessionId: target.id }) }
      for (const document of payload.documents) await this.d.projects.commit(`${operationId}:document:${document.id}`, document, [{ kind: 'document', id: ids[document.id]!, projectId: parent.projectId, expectedRevision: 0, value: remapCreativeIdentities(document.value, ids) as Record<string, unknown> }], { documentId: ids[document.id] })
      for (const link of payload.links) { const objectId = ids[String(link.value.objectId)]; if (!objectId) continue; const nativeRevision = ids[`native-revision:${String(link.value.objectId)}`]; await this.d.projects.commit(`${operationId}:link:${link.id}`, link, [{ kind: 'link', id: ids[link.id]!, projectId: parent.projectId, expectedRevision: 0, value: { ...remapCreativeIdentities(link.value, ids) as Record<string, unknown>, objectId, ...(nativeRevision ? { revision: Number(nativeRevision) } : {}), foreignHistory: true } }], { linkId: ids[link.id] }) }
      if (payload.workHistory.length) await this.d.projects.commit(`${operationId}:work-history`, payload.workHistory, [{ kind: 'document', id: `imported-work-${creativeFingerprint(operationId).slice(0, 32)}`, projectId: parent.projectId, expectedRevision: 0, value: { documentKind: 'imported_agent_work_history', title: 'Imported Agent work history', foreignHistory: true, executable: false, entries: remapCreativeIdentities(payload.workHistory, ids) } }], { imported: payload.workHistory.length })
      const receipt: CreativeArchiveReceipt = { operationId, projectId: parent.projectId, fileCount: staged.files.size, originalCount: payload.originals.length, taskCount: payload.tasks.length, imported: true }
      await this.d.projects.commit(operationId, input, [], receipt, { projectId: parent.projectId, type: 'project_imported', data: receipt }); return receipt
    } finally { await staged.dispose() }
  }

  private async installOriginals(operationId: string, payload: CreativeArchivePayload, staged: StagedProjectContainer) {
      for (const original of payload.originals) { const imported = await this.d.core.getWorkbenchLibraryService().managed.importFile(staged.files.get(original.path)!.filePath, { originalName: basename(original.name), ownerOperationId: operationId, preserveUndecodable: true }); if (imported.content.id !== original.contentId || imported.content.sha256 !== original.sha256 || imported.content.mimeType !== original.mimeType) throw new Error('Imported original identity or MIME mismatch.'); await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: operationId, referenceId: original.contentId, contentId: imported.content.id } }) }
      for (const entry of payload.library?.entries ?? []) if ((await this.d.core.getWorkbenchLibraryService().managed.resolve(entry.contentId)).content.contentKind !== entry.contentKind) throw new Error('Creative library original media kind mismatch.')
  }

  private async importLibrary(operationId: string, projectId: string, library: CreativeArchiveLibrary | undefined, plan: Plan, ids: Record<string, string>, artifacts?: RestoredArtifacts, outputs?: ReadonlySet<string>): Promise<void> {
    if (!library || (!library.entries.length && !library.folders.length)) return
    const pending = new Map([...library.folders].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)).map(folder => [folder.id, folder]))
    while (pending.size) {
      let changed = false
      for (const [id, folder] of pending) if (folder.parentId === null || !pending.has(folder.parentId)) {
        const created = await this.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: `${operationId}:library-folder:${id}`, scope: { kind: 'local' }, parentId: folder.parentId === null ? null : ids[folder.parentId]!, name: plan.libraryFolderNames?.[id] ?? folder.name } })
        if (!created.folderId) throw new Error('Imported library folder receipt is missing.')
        ids[id] = created.folderId; pending.delete(id); changed = true
      }
      if (!changed) throw new Error('Creative library folder hierarchy cannot be restored.')
    }
    for (const folder of (await this.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 1 } })).folders) { const source = library.folders.find(item => ids[item.id] === folder.id); if (source) ids[`native-revision:${source.id}`] = String(folder.revision) }
    const entries = new Map(library.entries.map(entry => [entry.id, entry])), canonical = new Set<string>(), importedPlacements: Record<string, { entryId: string; placementId: string }> = {}
    // Native library has one placement per entry/scope. A foreign cloud placement is a local
    // independent copy, never a synthetic cloud connection or an alias of a user's existing entry.
    for (const placement of [...library.placements].sort((a, b) => Number(!!a.deletedAt) - Number(!!b.deletedAt) || Number(a.origin === 'cloud') - Number(b.origin === 'cloud') || a.id.localeCompare(b.id))) {
      const source = entries.get(placement.entryId)!, original = (await this.d.core.getWorkbenchLibraryService().managed.resolve(source.contentId)).content
      const artifact = artifacts?.get(source.id)
      const [registered] = await this.store.workbench({ type: 'syncSources', input: { sources: [{
        creativeOutput: outputs?.has(source.contentId) ?? false,
        source: artifact ? { kind: 'generation_artifact', artifactId: artifact.id } : artifacts && (source.source.kind === 'director_export' || ((source.source.kind === 'managed_file' || source.source.kind === 'creative_text' && source.contentKind === 'text') && source.source.fileId === source.contentId)) ? source.source : { kind: 'imported_result', snapshotId: plan.identities[placement.id]!, outputId: plan.identities[source.id]! },
        title: source.title, contentKind: source.contentKind, createdAt: source.createdAt,
        metadata: artifact ? libraryArtifactMetadata(artifact) : { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes, previewUrl: managedContentUrl(original.id), ...(source.width !== undefined ? { width: source.width } : {}), ...(source.height !== undefined ? { height: source.height } : {}), ...(source.durationMs !== undefined ? { durationMs: source.durationMs } : {}) }, placements: [{ scope: { kind: 'local' }, folderId: placement.folderId === null ? null : ids[placement.folderId]! }] }] } })
      const actual = registered?.placements.find(item => item.scope.kind === 'local')
      if (!registered || !actual) throw new Error('Imported library original registration receipt is missing.')
      await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: registered.entry.id, referenceId: 'retained-original', contentId: original.id } })
      await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: projectId, referenceId: actual.id, contentId: original.id } })
      if (source.categories.includes('portrait')) await this.store.workbench({ type: 'mutate', input: { type: 'set_entry_category', operationId: `${operationId}:library-category:${placement.id}`, entryId: registered.entry.id, expectedRevision: 1, category: 'portrait', included: true } })
      if (artifact) await this.store.workbench({ type: 'mutate', input: { type: 'rename_entry', operationId: `${operationId}:library-name:${placement.id}`, entryId: registered.entry.id, expectedRevision: source.categories.includes('portrait') ? 2 : 1, title: source.title } })
      if (placement.deletedAt) await this.store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: `${operationId}:library-trash:${placement.id}`, placementIds: [actual.id], expectedRevisions: [1] } })
      const current = await this.store.workbench({ type: 'getEntry', input: { entryId: registered.entry.id } }), currentPlacement = current?.placements.find(item => item.id === actual.id)
      if (!current || !currentPlacement) throw new Error('Imported library publication is unavailable.')
      ids[placement.id] = actual.id; ids[`placement-entry:${placement.id}`] = registered.entry.id
      ids[`entry-revision:${placement.id}`] = String(current.entry.revision); ids[`placement-revision:${placement.id}`] = String(currentPlacement.revision)
      if (!canonical.has(source.id)) { ids[source.id] = registered.entry.id; ids[`entry-revision:${source.id}`] = String(current.entry.revision); ids[`native-revision:${source.id}`] = String(current.entry.revision); canonical.add(source.id) }
      importedPlacements[placement.id] = { entryId: registered.entry.id, placementId: actual.id }
    }
    if (artifacts) return
    await this.d.projects.commit(`${operationId}:library-provenance`, library, [{ kind: 'document', id: `imported-library-${creativeFingerprint(operationId).slice(0, 32)}`, projectId, expectedRevision: 0, value: { documentKind: 'imported_library_provenance', title: 'Imported library provenance', foreignHistory: true, executable: false, source: library, folderIdentities: Object.fromEntries(library.folders.map(folder => [folder.id, ids[folder.id]])), entryIdentities: Object.fromEntries(library.entries.map(entry => [entry.id, ids[entry.id]])), placementIdentities: importedPlacements } }], { entries: library.entries.length, placements: library.placements.length, folders: library.folders.length })
  }

  private async importChat(operationId: string, projectId: string, task: CreativeArchivePayload['tasks'][number], workspaceItemId: string, ids: Record<string, string>): Promise<void> {
    for (const item of task.text ?? []) { const versions = [...item.versions].sort((a, b) => a.revision - b.revision); if (!versions.length) versions.push({ messageId: item.message.id, revision: item.message.revision, text: item.message.text, savedAt: item.message.updatedAt }); let current: Awaited<ReturnType<ChatTextService['write']>> | undefined; for (const version of versions) current = await this.d.chatText.write({ operationId: `${operationId}:text:${item.message.id}:${version.revision}`, workspaceItemId, ...(current ? { messageId: current.id } : {}), expectedRevision: current?.revision ?? 0, role: item.message.role, text: version.text }); if (current) ids[item.message.id] = current.id }
    await this.d.chatText.saveDraft({ operationId: `${operationId}:draft:${task.id}`, workspaceItemId, expectedRevision: 0, text: task.draft ?? '', modelConfigId: null })
    if (task.media?.length) { const entries = task.media.map(entry => ({ ...remapCreativeIdentities(entry, ids) as ImportedChatHistoryEntry, workspaceItemId, foreignHistory: true as const })); for (const entry of entries) for (const output of entry.outputs) if (output.contentId) await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: projectId, referenceId: output.id, contentId: output.contentId } }); await this.d.projects.commit(`${operationId}:media:${task.id}`, task.media, [{ kind: 'document', id: `imported-chat-history-${creativeFingerprint([operationId, task.id]).slice(0, 32)}`, projectId, expectedRevision: 0, value: { documentKind: 'imported_chat_history', workspaceItemId, foreignHistory: true, entries } }], { count: entries.length }) }
  }

  private async importAnimations(operationId: string, payload: CreativeArchivePayload, ids: Readonly<Record<string, string>>): Promise<void> {
    for (const animation of payload.animations) {
      const animationId = ids[animation.id]!, versions = [...animation.versions].sort((a, b) => a.revision - b.revision)
      if (!versions.length) versions.push({ animationId: animation.id, revision: 1, content: animation.current, createdAt: new Date().toISOString() })
      let revision = 0; const revisionMap = new Map<number, number>()
      const remap = (content: AnimationContent) => parseAnimationContent(remapCreativeIdentities(content, ids))
      for (const version of versions) { const content = remap(version.content), result = await this.store.workbench({ type: 'animationCall', input: revision === 0 ? { type: 'create', input: { operationId: `${operationId}:animation:${animation.id}:${version.revision}`, animationId, content } } : { type: 'save', input: { operationId: `${operationId}:animation:${animation.id}:${version.revision}`, animationId, expectedRevision: revision, content } } }) as AnimationDocument; revision = result.revision; revisionMap.set(version.revision, revision) }
      if (creativeFingerprint(versions.at(-1)!.content) !== creativeFingerprint(animation.current)) { const result = await this.store.workbench({ type: 'animationCall', input: { type: 'save', input: { operationId: `${operationId}:animation:${animation.id}:current`, animationId, expectedRevision: revision, content: remap(animation.current) } } }) as AnimationDocument; revision = result.revision }
      for (const source of animation.renders) { const mapped = remapCreativeIdentities(source, ids) as AnimationRender; const {entryId: _oldEntry, ...safeRender} = mapped; let entryId: string | undefined = source.entryId && payload.library?.entries.some(entry => entry.id === source.entryId) ? ids[source.entryId] : undefined; if (source.contentId && !entryId) { const original = await this.d.core.getWorkbenchLibraryService().managed.resolve(source.contentId); const registered = await this.store.workbench({type:'syncSources',input:{sources:[{source:{kind:'managed_file',fileId:source.contentId},contentKind:original.content.contentKind,title:source.snapshot.title,createdAt:source.createdAt,metadata:{availability:'available',mimeType:original.content.mimeType,sizeBytes:original.content.sizeBytes,width:source.snapshot.width,height:source.snapshot.height,previewUrl:managedContentUrl(source.contentId)},placements:[{scope:{kind:'local'},folderId:null}]}]}}); entryId = registered[0]?.entry.id; if (!entryId) throw new Error('Imported animation result registration receipt is missing.'); } const render: AnimationRender = { ...safeRender, ...(entryId ? {entryId}:{}), animationId, sourceRevision: revisionMap.get(source.sourceRevision) ?? revision, snapshot: remap(source.snapshot), state: source.state === 'succeeded' && source.contentId ? 'succeeded' : source.state === 'failed' || source.state === 'cancelled' ? source.state : 'interrupted', ...(source.contentId ? { previewUrl: managedContentUrl(source.contentId) } : {}), environment: `${source.environment}; imported history; no execution` }; await this.store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: creativeFingerprint([operationId, source]), render } } }); if (render.contentId) await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: `animation-output:${render.id}`, referenceId: 'original', contentId: render.contentId } }) }
    }
  }

  private async importCanvas(operationId: string, task: CreativeArchivePayload['tasks'][number], bundle: PortableProjectBundle, staged: StagedProjectContainer, ids: ProjectIdentityMap, shared: PortableStoryboardDocument, verifiedFile = false) {
    const op = `${operationId}:canvas:${task.id}`, runtime = this.d.core.getWorkbenchProjectRuntime()
    await runtime.transfers.prepareInternal(op, { bundle, entries: [...staged.files.values()].map(file => ({ path: file.path, sha256: file.sha256, sizeBytes: file.sizeBytes, source: { kind: 'file' as const, filePath: file.filePath } })) }, `${operationId}:${bundle.manifest.packageId}`)
    let record = await this.store.workbench({ type: 'getOperation', input: { id: op } }); if (!record) throw new Error('Canvas archive preparation receipt missing.')
    const intent = record.privateData as ProjectImportIntent
    if (!intent.ids) record = await this.store.workbench({ type: 'updateOperation', input: { id: op, expectedRevision: record.revision, state: 'allocating', privateData: { ...intent, ids, title: task.title }, publicResult: record.publicResult } })
    const allowedBooks = new Set(shared.books.map(book => book.document.book.bookId))
    const sharedStore: WorkbenchStorePort = { workbench: (async request => { if (request.type === 'importStoryboardPortable') { const document = (request.input as { document: PortableStoryboardDocument }).document; const books = document.books.map(book => book.document.book.bookId); if (books.some(id => !allowedBooks.has(id))) throw new Error('Canvas requested a storyboard outside the verified project closure.'); return { bookIds: books } } return this.store.workbench(request as never) }) as WorkbenchStorePort['workbench'] }
    // v2 owns one exact scene history at the root, already installed above.
    // The legacy Canvas importer would instead mint a derived scene per board.
    const installInputs:typeof runtime.inputs.install = (source, map, assets, key) => runtime.inputs.install(
      verifiedFile ? {...source,inputs:source.inputs.filter(i=>i.kind!=='scene')} : source,map,assets,key)
    const publication = new ProjectImportPublication({ dataDirectory: this.d.core.getVideoToolDataDir(), store: sharedStore, managed: this.d.core.getWorkbenchLibraryService().managed, readData: () => this.d.core.readVideoToolData(), transactData: update => this.d.core.getVideoToolDataStore().transact(update), getWorkflow: id => this.d.workflows.getWorkflowRepository().getWorkflow(id), installInputs, loadAnnotation: ref => this.d.core.getVideoAnnotationService().load(ref), restoreTransferredHistory: request => registerPortableTransferredHistory(request, { store: this.store as WorkbenchStorePort & GenerationStore, clock: { now: () => new Date().toISOString() }, ids: { nextId: () => randomUUID() }, assertAccepting: () => {}, getWorkflow: id => this.d.workflows.getWorkflowRepository().getWorkflow(id), notifyRunUpdated: () => {} }) })
    return publication.publish(record)
  }
}
