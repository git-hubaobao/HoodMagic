import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { createWorkbenchProjectRuntime } from '../workbench/projects/WorkbenchProjectRuntime'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { getWorkflowFilePath } from '../workflows/workflowRepositorySupport'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationContent } from '../../shared/animation/model'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeProjectArchive } from './CreativeProjectArchive'
import { archiveDigest, archiveJsonBytes, creativePortableValue, parseCreativeManifest, parseCreativePayload, remapCreativeIdentities } from './CreativeArchiveModel'
import { stageProjectContainer } from '../workbench/projects/ProjectContainerReader'
import { writeProjectContainer } from '../workbench/projects/ProjectContainerWriter'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { StoryboardMediaService } from '../workbench/storyboard/StoryboardMediaService'
import { AnimationAdoptionService } from '../animation/AnimationAdoptionService'
import type { AnimationRender } from '../../shared/animation/contracts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function setup() {
  const parent = resolve('../../tmp/creative-harness/archive'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, 'case-')), profile = join(root, 'profile'); await mkdir(profile)
  const store = new SqliteGenerationRepository(join(profile, 'generation.sqlite')); cleanup.push(() => store.close())
  let data = createDefaultVideoToolData()
  const dataStore = { read: async () => data, transact: async (update: (value: typeof data) => typeof data) => { data = update(data); return data } }
  const managed = new ManagedContentStore(profile, store), projects = new CreativeProjectService(store, dataStore), workflows = new WorkflowRepository({ dataDirectory: profile })
  const chatText = new ChatTextService({ store, chatExists: async id => data.workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const neverExecute = vi.fn(async () => { throw new Error('Import must not execute code, render or call a supplier.') })
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, directory: join(profile, 'animation'), assets: { read: neverExecute, import: neverExecute, publish: neverExecute, exportFile: neverExecute }, createFrames: neverExecute }); cleanup.push(() => animation.dispose())
  const runtime = createWorkbenchProjectRuntime({ dataDirectory: profile, store, managed, readData: dataStore.read, transactData: dataStore.transact, getWorkflow: id => workflows.getWorkflow(id), getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }), applyCommand: neverExecute, dialog: { showOpenDialog: neverExecute, showSaveDialog: neverExecute }, documents: {} as never, annotations: {} as never }); cleanup.push(() => runtime.dispose())
  const exported = join(root, 'fixture.hoodcreative')
  const library = new WorkbenchLibraryService({ dataDirectory: profile, store, readData: dataStore.read, transactData: dataStore.transact, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: neverExecute, headObject: neverExecute }, dialog: { showOpenDialog: neverExecute, showSaveDialog: neverExecute, showMessageBox: neverExecute }, fetchImpl: neverExecute }); cleanup.push(() => library.dispose())
  const core = { getVideoToolDataDir: () => profile, readVideoToolData: dataStore.read, getVideoToolDataStore: () => dataStore, getWorkbenchLibraryService: () => library, getWorkbenchProjectRuntime: () => runtime, getChatAudioService: () => ({ messages: async () => ({ items: [], total: 0 }) }), getVideoAnnotationService: () => ({}), getDirectorRuntime: () => ({ scenes: { get: neverExecute, versions: neverExecute } }) }
  const archive = new CreativeProjectArchive({ projects, core: core as never, workflows: { getWorkflowRepository: () => workflows } as never, animation, chatText, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: exported }), showOpenDialog: async () => ({ canceled: false, filePaths: [exported] }) } })
  return { root, profile, store, dataStore, projects, managed, chatText, animation, neverExecute, archive, exported, workflows, library }
}

describe('creative project archive business closure', () => {
  it('round-trips real ZIP, two Canvas sharing one book, native Chat versions/media, animation sources/assets, sessions and idempotent receipt without execution', async () => {
    const f = await setup(), created = await f.projects.createProject({ operationId: 'source-project', title: '完整创作', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const chat = await f.projects.createTask({ operationId: 'source-chat', projectId: created.projectId, kind: 'chat', title: 'Native copy' }) as { workspaceItemId: string }
    const message = await f.chatText.write({ operationId: 'text-v1', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, role: 'assistant', text: '第一版' })
    await f.chatText.write({ operationId: 'text-v2', workspaceItemId: chat.workspaceItemId, messageId: message.id, expectedRevision: 1, role: 'assistant', text: '人工修订' })
    await f.chatText.saveDraft({ operationId: 'chat-draft', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, text: '下一条草稿', modelConfigId: null })
    const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'source-book', title: 'Shared book' } })
    for (let index = 0; index < 2; index++) {
      const task = await f.projects.createTask({ operationId: `source-canvas-${index}`, projectId: created.projectId, kind: 'canvas', title: `Canvas ${index}` }) as { workspaceItemId: string }
      const ownerId = index === 0 ? 'legacy-archive-owner' : task.workspaceItemId
      if (index === 0) await f.dataStore.transact(data => ({ ...data, workspaceItems: data.workspaceItems.map(item => item.id === task.workspaceItemId && item.kind === 'canvas' ? { ...item, workflowOwnerId: ownerId } : item) }))
      const workflow = createPrimaryWorkflow(ownerId); workflow.nodes = [{ id: `node-${index}`, type: 'storyboard_source', position: { x: 0, y: 0 }, data: { bookId: book.book.bookId, rowScope: { kind: 'all' } } }]
      const path = getWorkflowFilePath(join(f.profile, 'workflows'), workflow.id); await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify(workflow))
      await f.projects.commit(`source-graph-link-${index}`, {}, [{ kind: 'link', id: `source-graph-link-${index}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'workflow', objectId: workflow.id, relation: 'owned', access: 'write' } }, { kind: 'link', id: `source-node-link-${index}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'canvas_node', objectId: `node-${index}`, parentId: workflow.id, relation: 'owned', access: 'write' } }], null)
    }
    const originalPath = join(f.root, 'asset.png'); await writeFile(originalPath, await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer())
    const original = (await f.managed.importFile(originalPath)).content
    const source = createAnimationContent('Animation editable', 'product', key => `source-${key}`), animation = await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'source-animation', animationId: 'source-animation', content: { ...source, assets: [{ id: 'source-asset', contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, name: original.originalName }] } } } }) as { id: string }
    const sourceEntries = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Frozen result', contentKind: 'image', createdAt: original.createdAt, metadata: { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
    const sourceDocument = await f.animation.get(animation.id)
    await f.store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'source-frozen-image', render: { id: 'source-frozen-image', animationId: animation.id, sourceRevision: 1, sourceHash: archiveDigest(Buffer.from(source.source)), environment: 'portable-image-fixture', format: 'png', snapshot: sourceDocument.content, state: 'succeeded', completedFrames: 1, totalFrames: 1, contentId: original.id, entryId: sourceEntries[0]!.entry.id, createdAt: original.createdAt, updatedAt: original.createdAt } } } })
    await f.projects.commit('source-links', {}, [{ kind: 'link', id: 'source-animation-link', projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'animation', objectId: animation.id, relation: 'owned', access: 'write' } }, { kind: 'link', id: 'source-storyboard-link', projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'storyboard_book', objectId: book.book.bookId, relation: 'owned', access: 'write' } }, { kind: 'document', id: 'media-history', projectId: created.projectId, expectedRevision: 0, value: { documentKind: 'imported_chat_history', workspaceItemId: chat.workspaceItemId, entries: [{ id: 'source-image-history', workspaceItemId: chat.workspaceItemId, kind: 'image', prompt: 'Original image', state: 'succeeded', createdAt: new Date().toISOString(), foreignHistory: true, outputs: [{ id: 'source-image-output', mediaKind: 'image', name: 'asset.png', availability: 'available', contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, sizeBytes: original.sizeBytes }] }] } }], {})
    await f.projects.appendMessage(created.sessionId, { id: 'source-assistant-message', role: 'assistant', text: '保留会话正文' }, 'source-session-message')
    const exported = await f.archive.exportProject({ operationId: 'export-one', projectId: created.projectId }); expect(exported).toMatchObject({ taskCount: 3, originalCount: 1 })
    expect((await readFile(f.exported)).subarray(0, 2).toString()).toBe('PK')
    const destination = await setup(); const imported = await destination.archive.importFile('import-one', f.exported); expect(imported).toMatchObject({ taskCount: 3, imported: true }); if (!('projectId' in imported)) throw new Error('import canceled')
    expect(imported.projectId).not.toBe(created.projectId)
    const snapshot = await destination.projects.snapshot(imported.projectId), importedChat = snapshot.tasks.find(task => task.value.taskKind === 'chat')!
    const text = await destination.chatText.messages({ workspaceItemId: importedChat.value.workspaceItemId }); expect(text.items[0]?.text).toBe('人工修订'); expect(text.items[0]?.id).not.toBe(message.id)
    expect(await destination.chatText.versions({ workspaceItemId: importedChat.value.workspaceItemId, messageId: text.items[0]!.id })).toHaveLength(2)
    const media = await destination.archive.listImportedChatHistory(importedChat.value.workspaceItemId); expect(media[0]?.outputs[0]).toMatchObject({ availability: 'available', contentId: original.id }); expect(media[0]?.id).not.toBe('source-image-history')
    const canvasBooks = []; for (const task of snapshot.tasks.filter(task => task.value.taskKind === 'canvas')) { const workflow = await destination.workflows.getWorkflow(createPrimaryWorkflow(task.value.workspaceItemId).id); const node = workflow.nodes[0]!; if (node.type !== 'storyboard_source') throw new Error('Wrong Canvas node'); canvasBooks.push(node.data.bookId) }
    expect(new Set(canvasBooks).size).toBe(1); expect(canvasBooks[0]).not.toBe(book.book.bookId)
    const graphLinks = snapshot.links.filter(link => link.value.objectKind === 'workflow'), nodeLinks = snapshot.links.filter(link => link.value.objectKind === 'canvas_node')
    expect(graphLinks).toHaveLength(2); expect(nodeLinks).toHaveLength(2)
    for (const link of graphLinks) {
      const workflow = await destination.workflows.getWorkflow(String(link.value.objectId))
      const nativeId = await destination.projects.canvasWorkspaceItemId(workflow.projectId)
      expect(snapshot.tasks.some(task => task.value.workspaceItemId === nativeId)).toBe(true)
      const nodeLink = nodeLinks.find(node => node.value.parentId === workflow.id)!
      expect(nodeLink).toBeDefined(); expect(workflow.nodes.some(node => node.id === nodeLink.value.objectId)).toBe(true)
    }
    expect((await f.dataStore.read()).workspaceItems.some(item => item.kind === 'canvas' && item.id !== item.workflowOwnerId && item.workflowOwnerId === 'legacy-archive-owner')).toBe(true)
    expect(await destination.store.workbench({ type: 'getStoryboardBook', input: { bookId: canvasBooks[0]! } })).toBeDefined()
    const importedAnimationId = String(snapshot.links.find(link => link.value.objectKind === 'animation')!.value.objectId), importedAnimation = await destination.animation.get(importedAnimationId)
    expect(importedAnimationId).not.toBe(animation.id); expect(importedAnimation.content.source).toBe(source.source); expect(importedAnimation.content.assets[0]?.contentId).toBe(original.id); expect(importedAnimation.content.assets[0]?.id).not.toBe('source-asset')
    const importedRender = (await destination.animation.renders(importedAnimationId))[0]!
    expect(importedRender).toMatchObject({ state: 'succeeded', contentId: original.id, sourceRevision: 1 }); expect(importedRender.id).not.toBe('source-frozen-image'); expect(await destination.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'library', ownerId: importedRender.entryId!, referenceId: 'retained-original' } })).toMatchObject({ id: original.id, sha256: original.sha256 }); expect(await destination.library.sources.resolveLocal((await destination.library.sources.requireEntry(importedRender.entryId!)).entry)).toMatchObject({ mimeType: original.mimeType, sizeBytes: original.sizeBytes })
    expect(snapshot.sessions[0]?.value.messages[0]?.text).toBe('保留会话正文')
    const replay = await destination.archive.importFile('import-one', f.exported); expect(replay).toEqual(imported); expect((await destination.projects.snapshot(imported.projectId)).tasks).toHaveLength(3)
    expect(destination.neverExecute).not.toHaveBeenCalled()
    const output = resolve('../../output/creative-harness/archive'); await mkdir(output, { recursive: true }); await writeFile(join(output, 'archive-acceptance.json'), JSON.stringify({ status: 'Passed', realZip: true, emptyDestinationProfile: true, sqlite: true, sharedStoryboard: true, chatVersions: 2, tasks: 3, mediaOriginals: 1, codeOrSupplierExecutions: 0, receipt: imported }, null, 2))
  }, 30000)

  it('exports every persisted primary message beyond the bounded UI snapshot page', async () => {
    const f=await setup(),created=await f.projects.createProject({operationId:'long-project',title:'Long history',creationMode:'mixed'}) as {projectId:string;sessionId:string}
    const session=await f.projects.session(created.sessionId),messages=Array.from({length:230},(_,i)=>({id:`history-${i}`,role:'user' as const,text:`Message ${i}`,createdAt:new Date(1000+i).toISOString()}))
    await f.projects.commit('long-session',{},[{kind:'session',id:session.id,projectId:created.projectId,expectedRevision:session.revision,value:{...session.value,messages}}],null)
    expect((await f.projects.snapshot()).sessions[0]!.value.messages).toHaveLength(100)
    const captured=await f.archive.collect(created.projectId,'long-export')
    expect(captured.payload.sessions[0]!.value.messages).toEqual(messages)
    await f.archive.exportProject({operationId:'long-export-file',projectId:created.projectId})
    const destination=await setup(),receipt=await destination.archive.importFile('long-import',f.exported)
    expect('projectId' in receipt).toBe(true)
    const restored=await destination.projects.list('session','projectId' in receipt?receipt.projectId:'')
    expect(restored[0]!.value.messages).toHaveLength(230)
    expect((restored[0]!.value.messages as {text:string}[]).map(message=>message.text)).toEqual(messages.map(message=>message.text))
  })
  it('restores owned folder subtrees, reference selections, all originals and native placement identities into an empty profile without upgrading access', async () => {
    const f = await setup(), project = await f.projects.createProject({ operationId: 'library-project', title: 'Library closure', creationMode: 'mixed' }) as { projectId: string }
    const folder = async (name: string, parentId: string | null = null) => (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: `folder-${name}`, scope: { kind: 'local' }, parentId, name } })).folderId!
    const root = await folder('Product'), child = await folder('Detail', root), empty = await folder('Empty', child), unrelated = await folder('Private unrelated')
    const original = await f.managed.importText('Shared original', '真实原件 / editable text\n', 'markdown')
    const [owned, reference, trashed, privateEntry] = await f.store.workbench({ type: 'syncSources', input: { sources: ['owned', 'reference', 'trashed', 'private'].map((id, index) => ({ source: { kind: 'text_item' as const, textItemId: `source-${id}` }, title: `Title ${id}`, contentKind: 'text' as const, createdAt: original.createdAt, metadata: { availability: 'available' as const, mimeType: original.mimeType, sizeBytes: original.sizeBytes }, placements: [{ scope: { kind: 'local' as const }, folderId: index === 0 ? child : index === 2 ? root : index === 3 ? unrelated : null }] })) } })
    for (const entry of [owned!, reference!, trashed!, privateEntry!]) await f.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: entry.entry.id, referenceId: 'retained-original', contentId: original.id } })
    await f.store.workbench({ type: 'mutate', input: { type: 'set_entry_category', operationId: 'source-portrait', entryId: owned!.entry.id, expectedRevision: 1, category: 'portrait', included: true } })
    await f.store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: 'source-trash', placementIds: [trashed!.placements[0]!.id], expectedRevisions: [1] } })
    const selected = reference!.placements[0]!
    await f.projects.commit('library-links', {}, [
      { kind: 'link', id: 'folder-link', projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_folder', objectId: root, relation: 'owned', access: 'write', revision: 1 } },
      { kind: 'link', id: 'reference-link', projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: reference!.entry.id, relation: 'reference', access: 'read', revision: 1 } },
      { kind: 'document', id: 'selected-original', projectId: project.projectId, expectedRevision: 0, value: { documentKind: 'brief', title: 'Precise selection', selection: { entryId: reference!.entry.id, placementId: selected.id, expectedEntryRevision: 1, expectedPlacementRevision: 1 }, literal: reference!.entry.id } }
    ], {})
    const capture = await f.archive.collect(project.projectId, 'library-capture')
    expect(capture.payload.library?.folders.map(item => item.id).sort()).toEqual([root, child, empty].sort())
    expect(capture.payload.library?.entries).toHaveLength(3); expect(capture.payload.originals).toHaveLength(1)
    expect(JSON.stringify(capture.payload)).not.toMatch(/Private unrelated|source-private|connectionId|filePath|relativePath|cloudObject/u)
    await f.archive.exportProject({ operationId: 'library-export', projectId: project.projectId })
    const destination = await setup(), result = await destination.archive.importFile('library-import', f.exported), snapshot = await destination.projects.snapshot(result.projectId)
    const importedRoot = String(snapshot.links.find(item => item.value.objectKind === 'library_folder')!.value.objectId), referenceLink = snapshot.links.find(item => item.value.objectKind === 'library_entry')!
    expect(importedRoot).not.toBe(root); expect(referenceLink.value).toMatchObject({ relation: 'reference', access: 'read' }); expect(referenceLink.value.objectId).not.toBe(reference!.entry.id)
    const page = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } }), trash = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, trash: true, limit: 100 } })
    expect(page.folders).toHaveLength(3); expect(page.folders.find(item => item.name === 'Detail')?.parentId).toBe(importedRoot); expect(page.folders.find(item => item.name === 'Empty')?.parentId).toBe(page.folders.find(item => item.name === 'Detail')?.id)
    expect(page.items).toHaveLength(2); expect(trash.items).toHaveLength(1); expect(page.items.find(item => item.entry.title === 'Title owned')?.entry.categories).toEqual(['portrait'])
    const document = snapshot.documents.find(item => item.value.documentKind === 'brief')!, selection = document.value.selection as { entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision: number }
    expect(selection.entryId).toBe(referenceLink.value.objectId); expect(selection.placementId).not.toBe(selected.id); expect(document.value.literal).toBe(reference!.entry.id)
    const resolved = await destination.library.sources.resolveSelection(selection.entryId, selection.placementId, selection.expectedEntryRevision, selection.expectedPlacementRevision)
    expect('filePath' in resolved && await readFile(resolved.filePath, 'utf8')).toBe('真实原件 / editable text\n')
    expect(await destination.archive.importFile('library-import', f.exported)).toEqual(result)
    const secondCapture = await destination.archive.collect(result.projectId, 'library-re-export'); expect(secondCapture.payload.library?.entries).toHaveLength(3); expect(secondCapture.payload.originals).toHaveLength(1)
    expect(destination.neverExecute).not.toHaveBeenCalled()
    await mkdir(resolve('../../output/creative-harness/archive'), { recursive: true }); await writeFile(resolve('../../output/creative-harness/archive/library-closure-proof.json'), JSON.stringify({ status: 'Passed', emptyDestinationProfile: true, folders: 3, activePlacements: 2, trashedPlacements: 1, deduplicatedOriginals: 1, exactSelectionResolved: true, referenceAccessPreserved: true, repeatedImportStable: true, reExport: true, networkCalls: 0, receipt: result }, null, 2))
  }, 30000)
  it('materializes local and cloud selections as independent native copies, preserves provenance, and resumes after a lost final publication receipt', async () => {
    const f = await setup(), project = await f.projects.createProject({ operationId: 'multi-scope-project', title: 'Multi scope originals', creationMode: 'chat' }) as { projectId: string }
    const original = await f.managed.importText('Shared bytes', 'one immutable original', 'plain'), cloud = { kind: 'cloud' as const, connectionId: 'private-cloud-binding' }
    vi.spyOn(f.library.dependencies, 'listCloudConnections').mockResolvedValue([{ connectionId: cloud.connectionId }] as never)
    const localRoot = (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'local-root', scope: { kind: 'local' }, parentId: null, name: 'Same name' } })).folderId!, cloudRoot = (await f.store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: 'cloud-root', scope: cloud, parentId: null, name: 'Same name' } })).folderId!
    const [registered] = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Shared in two scopes', contentKind: 'text', createdAt: original.createdAt, metadata: { availability: 'available' }, placements: [{ scope: { kind: 'local' }, folderId: localRoot }, { scope: cloud, folderId: cloudRoot, cloudObject: { connectionId: cloud.connectionId, vendor: 's3', bucket: 'private-bucket', key: 'private-key', publicUrl: 'https://private-cloud.example/private-key', contentHash: original.sha256 } }] }] } })
    const cloudPlacement = registered!.placements.find(item => item.scope.kind === 'cloud')!, localPlacement = registered!.placements.find(item => item.scope.kind === 'local')!
    await f.projects.commit('multi-scope-links', {}, [
      ...[localRoot, cloudRoot].map((id, index) => ({ kind: 'link' as const, id: `scope-folder-${index}`, projectId: project.projectId, expectedRevision: 0, value: { objectKind: 'library_folder', objectId: id, relation: 'owned', access: 'write' } })),
      { kind: 'document', id: 'scope-selections', projectId: project.projectId, expectedRevision: 0, value: { documentKind: 'brief', title: 'Both selections', selections: [localPlacement, cloudPlacement].map(placement => ({ entryId: registered!.entry.id, placementId: placement.id, expectedEntryRevision: 1, expectedPlacementRevision: 1 })) } }
    ], {})
    const capture = await f.archive.collect(project.projectId, 'multi-scope-capture')
    expect(capture.payload.library?.entries).toHaveLength(1); expect(capture.payload.library?.placements).toHaveLength(2)
    expect(JSON.stringify(capture.payload)).not.toMatch(/private-cloud-binding|private-bucket|private-key|private-cloud\.example|connectionId|cloudObject/u)
    await f.archive.exportProject({ operationId: 'multi-scope-export', projectId: project.projectId })
    const destination = await setup(), existing = await destination.library.createText({ operationId: 'preexisting-original', title: 'Human original', content: 'one immutable original', format: 'plain', folderId: null }), commit = destination.projects.commit.bind(destination.projects); let fail = true
    destination.projects.commit = async (op, ...args) => { if (op === 'multi-scope-import' && fail) { fail = false; throw new Error('Lost final library publication acknowledgement') } return commit(op, ...args) }
    await expect(destination.archive.importFile('multi-scope-import', f.exported)).rejects.toThrow('Lost final library')
    const before = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } }), result = await destination.archive.importFile('multi-scope-import', f.exported), after = await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } })
    expect(after.items.map(item => item.entry.id).sort()).toEqual(before.items.map(item => item.entry.id).sort()); expect(after.folders.map(item => item.id).sort()).toEqual(before.folders.map(item => item.id).sort()); expect(after.items).toHaveLength(3)
    const snapshot = await destination.projects.snapshot(result.projectId), selections = snapshot.documents.find(item => item.value.documentKind === 'brief')!.value.selections as { entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision: number }[]
    expect(new Set(selections.map(item => item.entryId)).size).toBe(2); expect(new Set(selections.map(item => item.placementId)).size).toBe(2); expect(selections.every(item => item.entryId !== existing.id)).toBe(true)
    for (const selection of selections) expect(await destination.library.sources.resolveSelection(selection.entryId, selection.placementId, selection.expectedEntryRevision, selection.expectedPlacementRevision)).toMatchObject({ mimeType: 'text/plain' })
    expect(after.folders.map(item => item.name)).toHaveLength(2); expect(new Set(after.folders.map(item => item.name)).size).toBe(2)
    expect(snapshot.documents.find(item => item.value.documentKind === 'imported_library_provenance')?.value).toMatchObject({ foreignHistory: true, executable: false, source: { placements: expect.arrayContaining([expect.objectContaining({ origin: 'cloud' })]) } })
    expect((await destination.library.sources.requireEntry(existing.id)).entry.title).toBe('Human original'); expect(destination.neverExecute).not.toHaveBeenCalled()
  }, 30000)
  it('rejects a declared but incomplete native library closure before any destination parent or library mutation', async () => {
    const f = await setup(), project = await f.projects.createProject({ operationId: 'broken-source', title: 'Broken closure', creationMode: 'chat' }) as { projectId: string }
    const capture = await f.archive.collect(project.projectId, 'broken-capture'), payload = { ...capture.payload, links: [{ kind: 'link', id: 'missing-entry-link', projectId: project.projectId, revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), value: { objectKind: 'library_entry', objectId: 'unrecorded-entry', relation: 'owned', access: 'write' } }] }
    const metadata = archiveJsonBytes(payload), files = capture.entries.filter(entry => !['manifest.json', 'project.json'].includes(entry.path)), projectEntry = { path: 'project.json', sizeBytes: metadata.length, sha256: archiveDigest(metadata), source: { kind: 'bytes' as const, bytes: metadata } }; files.push(projectEntry)
    const manifest = archiveJsonBytes({ format: 'hoodmagic-creative', version: 1, packageId: 'broken-library', createdAt: new Date().toISOString(), files: files.map(({ path, sha256, sizeBytes }) => ({ path, sha256, sizeBytes })) }); files.push({ path: 'manifest.json', sizeBytes: manifest.length, sha256: archiveDigest(manifest), source: { kind: 'bytes', bytes: manifest } })
    const path = join(f.root, 'broken.hoodcreative'); await writeProjectContainer({ destination: path, format: 'zip', entries: files, protectedDataDirectory: f.profile })
    const destination = await setup(); await expect(destination.archive.importFile('broken-library-import', path)).rejects.toThrow('library link closure'); expect(await destination.projects.list('project')).toHaveLength(0); expect((await destination.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } })).items).toHaveLength(0); expect(destination.neverExecute).not.toHaveBeenCalled()
  })
  it('rejects a tampered package before creating any parent project', async () => {
    const f = await setup(), created = await f.projects.createProject({ operationId: 'source-project', title: 'Tamper source', creationMode: 'mixed' }) as { projectId: string }
    const captured = await f.archive.collect(created.projectId, 'capture-tamper'), entries = captured.entries.map(entry => entry.path === 'project.json' ? { ...entry, source: { kind: 'bytes' as const, bytes: archiveJsonBytes({ changed: true }) }, sizeBytes: archiveJsonBytes({ changed: true }).length, sha256: archiveDigest(archiveJsonBytes({ changed: true })) } : entry)
    const corrupt = join(f.root, 'tampered.hoodcreative'); await writeProjectContainer({ destination: corrupt, format: 'zip', entries, protectedDataDirectory: f.profile })
    await expect(f.archive.importFile('import-tampered', corrupt)).rejects.toThrow('hash mismatch'); expect(await f.projects.list('project')).toHaveLength(1); expect(f.neverExecute).not.toHaveBeenCalled()
  })

  it('resumes interrupted cross-storage publication with the same native child/message/session identities', async () => {
    const source = await setup(), parent = await source.projects.createProject({ operationId: 'recover-source', title: 'Recoverable project', creationMode: 'chat' }) as { projectId: string }
    const chat = await source.projects.createTask({ operationId: 'recover-chat', projectId: parent.projectId, title: 'Chat recoverable', kind: 'chat' }) as { workspaceItemId: string }
    await source.chatText.write({ operationId: 'recover-text', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, role: 'assistant', text: '只写入一次' })
    await source.archive.exportProject({ operationId: 'export-recover', projectId: parent.projectId })
    const destination = await setup(), commit = destination.projects.commit.bind(destination.projects); let lost = false
    destination.projects.commit = async (operationId, ...args) => { if (operationId === 'import-recover' && !lost) { lost = true; throw new Error('Injected termination before final import receipt') } return commit(operationId, ...args) }
    await expect(destination.archive.importFile('import-recover', source.exported)).rejects.toThrow('Injected termination')
    const before = await destination.projects.list('task'), sessionsBefore = await destination.projects.list('session')
    const result = await destination.archive.importFile('import-recover', source.exported)
    expect(result).toMatchObject({ imported: true, taskCount: 1 }); expect(await destination.projects.list('project')).toHaveLength(1); expect((await destination.projects.list('task')).map(task => task.id)).toEqual(before.map(task => task.id)); expect((await destination.projects.list('session')).map(session => session.id)).toEqual(sessionsBefore.map(session => session.id))
    expect((await destination.chatText.messages({ workspaceItemId: String(before[0]!.value.workspaceItemId) })).items).toHaveLength(1)
  })
})

describe('creative archive trust and typed identities', () => {
  it('omits configuration, absolute locators and credentials while preserving prose/code; remaps identity slots only', () => {
    const source = { id: 'old', text: 'old is ordinary text', source: 'function render(){ return "old" }', apiKey: 'secret', endpoint: 'https://private.example', filePath: 'C:/private/a.png', nested: { runtimeSessionId: 'remote', contentId: 'hash.png', token: 'secret', id: 'old' } }
    const portable = creativePortableValue(source)
    expect(JSON.stringify(portable)).not.toMatch(/secret|private\.example|private\/|runtimeSessionId/u)
    expect(remapCreativeIdentities(portable, { old: 'new' })).toEqual({ id: 'new', text: source.text, source: source.source, nested: { contentId: 'hash.png', id: 'new' } })
    expect(() => parseCreativeManifest({ format: 'hoodmagic-creative', version: 1, packageId: 'x', createdAt: new Date().toISOString(), files: [{ path: 'canvases/a/../escape', sha256: 'a'.repeat(64), sizeBytes: 1 }] })).toThrow()
    expect(() => parseCreativePayload({ version: 1, project: { title: 'x', brief: '', sourceId: 'old', creationMode: 'mixed' }, tasks: [], sessions: [], documents: [], links: [], directors: [], animations: [], originals: [], workHistory: [], storyboards: { version: 1, scope: 'history', books: [], contents: [] }, settings: { apiKey: 'secret' } })).toThrow('private runtime')
  })
})

describe('animation adoption uses production native business writes', () => {
  it('adopts one immutable original into Canvas, native Chat history and exact Storyboard cell; recovers a lost graph acknowledgement once', async () => {
    const f = await setup(), network = vi.fn(async () => { throw new Error('No network is authorized.') })
    const library = new WorkbenchLibraryService({ dataDirectory: f.profile, store: f.store, readData: f.dataStore.read, transactData: f.dataStore.transact, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: network, headObject: network }, dialog: { showOpenDialog: network, showSaveDialog: network, showMessageBox: network }, fetchImpl: network }); cleanup.push(() => library.dispose()); await library.initialize()
    const sourcePath = join(f.root, 'completed.png'); await sharp({ create: { width: 320, height: 180, channels: 3, background: 'steelblue' } }).png().toFile(sourcePath)
    const original = (await library.managed.importFile(sourcePath)).content, entries = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Completed animation', contentKind: 'image', createdAt: original.createdAt, metadata: { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes, width: 320, height: 180 }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
    const content = { ...createAnimationContent('Completed animation', 'title', key => `adopt-source-${key}`), width: 320, height: 180 }, document = await f.store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'adopt-source', animationId: 'adopt-source', content } } }) as { id: string }
    const render: AnimationRender = { id: 'completed-render', animationId: document.id, sourceRevision: 1, sourceHash: archiveDigest(Buffer.from(content.source)), environment: 'native-fixture', format: 'png', snapshot: content, state: 'succeeded', completedFrames: 1, totalFrames: 1, contentId: original.id, entryId: entries[0]!.entry.id, createdAt: original.createdAt, updatedAt: original.createdAt }
    await f.store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'adopt-fixture', render } } })
    const project = await f.projects.createProject({ operationId: 'adoption-project', title: 'Adoption destinations', creationMode: 'mixed' }) as { projectId: string }
    const canvas = await f.projects.createTask({ operationId: 'adoption-canvas', projectId: project.projectId, kind: 'canvas', title: 'Destination Canvas' }) as { workspaceItemId: string }, chat = await f.projects.createTask({ operationId: 'adoption-chat', projectId: project.projectId, kind: 'chat', title: 'Destination Chat' }) as { workspaceItemId: string }
    const workflow = await f.workflows.getPrimaryWorkflow(canvas.workspaceItemId), media = new StoryboardMediaService(f.store, library, () => {}), book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'adoption-book', title: 'Destination Storyboard' } }), imageColumn = book.columns.find(column => column.kind === 'image')!, cell = book.cells.find(cell => cell.columnId === imageColumn.columnId)!
    const core = { getWorkbenchLibraryService: () => library, readVideoToolData: f.dataStore.read, getStoryboardRuntime: () => ({ api: { attachStoryboardLibrarySelection: media.attachLibrary } }) }
    const service = new AnimationAdoptionService({ core: core as never, projects: f.projects, workflows: { getWorkflowRepository: () => f.workflows } as never })
    const commit = f.projects.commit.bind(f.projects); let fail = true
    f.projects.commit = async (op, ...args) => { if (op === 'adopt-canvas' && fail) { fail = false; throw new Error('Lost graph acknowledgement before final receipt') } return commit(op, ...args) }
    const canvasRequest = { operationId: 'adopt-canvas', renderId: render.id, target: { kind: 'canvas' as const, workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: workflow.revision } }
    await expect(service.adopt(canvasRequest)).rejects.toThrow('Lost graph')
    const adoptedCanvas = await service.adopt(canvasRequest); expect(adoptedCanvas.nodeId).toBeDefined(); const current = await f.workflows.getWorkflow(workflow.id); expect(current.nodes).toHaveLength(workflow.nodes.length + 1); expect(current.nodes.find(node => node.id === adoptedCanvas.nodeId)).toMatchObject({ type: 'image_asset' })
    expect(await service.adopt(canvasRequest)).toEqual(adoptedCanvas); await expect(service.adopt({ ...canvasRequest, target: { kind: 'chat', workspaceItemId: chat.workspaceItemId } })).rejects.toThrow('different input')
    const adoptedChat = await service.adopt({ operationId: 'adopt-chat', renderId: render.id, target: { kind: 'chat', workspaceItemId: chat.workspaceItemId } }); expect(adoptedChat.historyId).toBeDefined(); const chatHistory = await f.archive.listImportedChatHistory(chat.workspaceItemId); expect(chatHistory[0]).toMatchObject({ foreignHistory: false, source: { animationId: document.id, renderId: render.id, sourceRevision: 1 } }); expect(chatHistory[0]?.outputs[0]?.contentId).toBe(original.id)
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }, adoptedCell = await service.adopt({ operationId: 'adopt-storyboard', renderId: render.id, target: { kind: 'storyboard', target, expectedValueRevision: cell.valueRevision, role: 'reference_image' } }); expect(adoptedCell.cellId).toBe(cell.cellId)
    const savedCell = await f.store.workbench({ type: 'getStoryboardCell', input: { target } }); expect(savedCell.valueRevision).toBeGreaterThan(cell.valueRevision); const versions = await f.store.workbench({ type: 'listStoryboardCellVersions', input: target }); expect(versions.some(version => version.mediaSource?.contentId === original.id)).toBe(true)
    expect(await f.projects.list('task', project.projectId)).toHaveLength(2); expect(network).not.toHaveBeenCalled(); expect(f.neverExecute).not.toHaveBeenCalled()
    const output = resolve('../../output/creative-harness/animation'); await mkdir(output, { recursive: true }); await writeFile(join(output, 'adoption-acceptance.json'), JSON.stringify({ status: 'Passed', targets: ['Canvas permanent asset node', 'Chat native media history', 'Storyboard exact cell'], lostGraphAcknowledgementRecovered: true, originalHash: original.sha256, supplierCalls: 0, receipts: [adoptedCanvas, adoptedChat, adoptedCell] }, null, 2))
  }, 30000)
})
