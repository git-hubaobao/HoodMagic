import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { app, BrowserWindow } from 'electron'
import sharp from 'sharp'
import type { AnimationRender } from '../shared/animation/contracts'
import type { StoryboardCellAddress } from '../shared/workbench/storyboardContracts'
import type { MainCoreRuntime } from '../main/bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../main/bootstrap/MainWorkflowRuntime'
import { resizeDirectorTimeline } from '../shared/workbench/directorDefaults'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../main/videoToolDataStore'
import { WorkflowRepository } from '../main/workflows/workflowRepository'
import { CreativeProjectService } from '../main/creative/CreativeProjectService'
import { DirectorSceneEditingService } from '../main/creative/tools/DirectorSceneEditingService'
import { WorkbenchLibraryService } from '../main/workbench/library/WorkbenchLibraryService'
import { DirectorSceneService } from '../main/workbench/director/DirectorSceneService'
import { DirectorTextureService } from '../main/workbench/director/DirectorTextures'
import { DirectorExportCoordinator } from '../main/workbench/director/DirectorExportCoordinator'
import { createDirectorRenderExecution } from '../main/workbench/director/DirectorRenderPipeline'
import { DirectorRenderWindow } from '../main/workbench/director/DirectorRenderWindow'
import { DirectorReferenceService } from '../main/workbench/director/DirectorReferenceService'
import { verifyDirectorVideo } from '../main/workbench/director/DirectorEncoder'
import { StoryboardMediaService } from '../main/workbench/storyboard/StoryboardMediaService'
import { ChatTextService } from '../main/workbench/chatText/ChatTextService'
import { AnimationService } from '../main/animation/AnimationService'
import { createAnimationManagedAssets } from '../main/animation/AnimationManagedAssets'
import { AnimationAdoptionService } from '../main/animation/AnimationAdoptionService'
import { bundledVideoTranscoder } from '../main/videos/videoPreviewProxy'

const config = JSON.parse(await readFile(process.argv[2]!, 'utf8')) as { profile: string; output: string; graphicsBackend: string }
const moduleDirectory = dirname(fileURLToPath(import.meta.url)), sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const runFile = promisify(execFile)
app.setPath('userData', config.profile)
app.on('window-all-closed', () => {})
let networkCalls = 0
const forbidden = async (): Promise<never> => { networkCalls++; throw new Error('No network, cloud, provider, model or dialog is permitted in this local native-render audit.') }
const report: Record<string, unknown> = { status: 'Unrun', startedAt: new Date().toISOString(), profileDirectory: config.profile, graphicsBackend: config.graphicsBackend, boundary: 'Actual Electron sandbox Canvas2D/WebGL2 and bundled FFmpeg; production native services/library/adoption and disk SQLite. No render callback mock. Native service calls are exercised directly; final full-App UI and autonomous model are Unrun.' }
async function waitFor<T>(read: () => Promise<T>, complete: (value: T) => boolean, label: string): Promise<T> {
  const began = Date.now()
  for (;;) { const value = await read(); if (complete(value)) return value; if (Date.now() - began > 120000) throw new Error(`native_render_timeout:${label}`); await new Promise(resolve => setTimeout(resolve, 40)) }
}
async function main() {
  await app.whenReady(); await mkdir(config.profile, { recursive: true }); await mkdir(config.output, { recursive: true })
  const store = new SqliteGenerationRepository(join(config.profile, 'generation.sqlite')), data = new VideoToolDataStore(join(config.profile, 'data.json'))
  await data.read()
  const projects = new CreativeProjectService(store, data), parent = await projects.createProject({ operationId: 'render-parent', title: 'Real local render and adoption', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const canvas = await projects.createTask({ operationId: 'render-canvas', projectId: parent.projectId, kind: 'canvas', title: 'Actual rendered originals' }) as { workspaceItemId: string }
  const chat = await projects.createTask({ operationId: 'render-chat', projectId: parent.projectId, kind: 'chat', title: 'Actual rendered Chat results' }) as { workspaceItemId: string }
  const workflows = new WorkflowRepository({ dataDirectory: config.profile, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const graph = () => workflows.getPrimaryWorkflow(canvas.workspaceItemId)
  const library = new WorkbenchLibraryService({ dataDirectory: config.profile, store, readData: () => data.readStrict(), transactData: update => data.transact(update), listCloudConnections: async () => [], listControlledArtifacts: async () => [...await store.listControlledArtifacts()], getTextItem: async () => undefined, cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } })
  await library.initialize()
  const scenes = new DirectorSceneService(store, () => {}), textures = new DirectorTextureService(store, library.managed, library.sources), edits = new DirectorSceneEditingService(scenes, textures)
  const director = new DirectorExportCoordinator({ dataDirectory: config.profile, store, managed: library.managed, verifyTextures: snapshot => textures.verify(snapshot), changed: () => {}, libraryChanged: () => library.notifyContentPublished(), render: createDirectorRenderExecution({ createFrames: (snapshot, signal) => DirectorRenderWindow.open({ jobId: `actual-${snapshot.kind}-${snapshot.sceneHash.slice(0, 12)}`, snapshot, mainModuleDirectory: moduleDirectory, readTexture: asset => textures.read(asset), signal }) }) })
  const directorRefs = new DirectorReferenceService({ dataDirectory: config.profile, store, library, readData: () => data.readStrict(), transactData: update => data.transact(update), getCanvas: async workspaceItemId => workflows.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(workspaceItemId)), applyCommand: command => workflows.applyCanvasCommand(command) })
  const media = new StoryboardMediaService(store, library, () => {})
  const animation = new AnimationService({ persistence: { execute: request => store.workbench({ type: 'animationCall', input: request }) }, assets: createAnimationManagedAssets({ library, store, dataDirectory: config.profile, dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden } }), directory: join(config.profile, 'animation-renders') })
  const core = { readVideoToolData: () => data.readStrict(), getWorkbenchLibraryService: () => library, getStoryboardRuntime: () => ({ api: { attachStoryboardLibrarySelection: media.attachLibrary } }) } as unknown as MainCoreRuntime
  const adopter = new AnimationAdoptionService({ core, projects, workflows: { getWorkflowRepository: () => workflows } as unknown as MainWorkflowRuntime })
  const chatText = new ChatTextService({ store, chatExists: async id => (await data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const managedProofs: Record<string, unknown>[] = []
  const verifyOriginal = async (contentId: string, name: string, spec: { width: number; height: number; fps: 24 | 30; frameCount: number }, isVideo: boolean) => {
    const resolved = await library.managed.resolve(contentId), bytes = await readFile(resolved.filePath)
    assert.equal(sha(bytes), resolved.content.sha256); assert.equal(bytes.length, resolved.content.sizeBytes)
    const decoded = isVideo ? await verifyDirectorVideo(resolved.filePath, spec) : await sharp(bytes).raw().toBuffer({ resolveWithObject: true }).then(value => ({ width: value.info.width, height: value.info.height, pixels: value.data.length }))
    assert.equal(decoded.width, spec.width); assert.equal(decoded.height, spec.height)
    const contentProof: Record<string, unknown> = {}
    if (!isVideo) {
      const raw = await sharp(bytes).ensureAlpha().raw().toBuffer()
      let bluePixels = 0, greenPixels = 0
      for (let offset = 0; offset < raw.length; offset += 4) { if (raw[offset + 2]! > raw[offset]! + 70 && raw[offset + 2]! > raw[offset + 1]! + 50) bluePixels++; if (raw[offset + 1]! > 180 && raw[offset]! < 80 && raw[offset + 2]! < 150) greenPixels++ }
      if (name.startsWith('director')) assert(bluePixels > 1000, 'Actual Director PNG must contain the authorized blue texture plane, not just a valid image container.')
      else assert(greenPixels > 1000, 'Authored green square missing: '+JSON.stringify({greenPixels,rgba:raw.subarray(64120,64124).toString('hex')}))
      Object.assign(contentProof, { bluePixels, greenPixels })
    } else if (name.startsWith('animation')) {
      const frame = async (index: number) => (await runFile(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', resolved.filePath, '-vf', `select=eq(n\\,${index})`, '-vsync', '0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { windowsHide: true, encoding: 'buffer', maxBuffer: 8 * 1024 ** 2 })).stdout
      const first = await frame(0), last = await frame(spec.frameCount - 1)
      assert.equal(first.length, spec.width * spec.height * 3); assert.equal(last.length, first.length); assert.notEqual(sha(first), sha(last), 'Actual animation movie must contain distinct authored frames.')
      const green = (raw: Buffer, x: number, y: number) => { const offset = (y * spec.width + x) * 3; return raw[offset + 1]! > 180 && raw[offset]! < 80 && raw[offset + 2]! < 150 }
      assert(green(first, 30, 50)); assert(!green(last, 30, 50)); assert(green(last, 90, 50))
      Object.assign(contentProof, { firstFrameSha256: sha(first), lastFrameSha256: sha(last), authoredMotionDecoded: true })
    }
    await copyFile(resolved.filePath, join(config.output, name))
    const proof = { name, contentId, sha256: sha(bytes), sizeBytes: bytes.length, decoded, contentProof, mediaKind: resolved.content.contentKind }; managedProofs.push(proof); return proof
  }
  try {
    let scene = await scenes.create({ operationId: 'real-director-create', title: 'Managed texture real renderer' })
    const texturePath = join(config.profile, 'authorized-plane.png')
    const texturePixels = Buffer.alloc(64 * 32 * 4)
    for (let offset = 0; offset < texturePixels.length; offset += 4) { texturePixels[offset] = 30; texturePixels[offset + 1] = 70; texturePixels[offset + 2] = 230; texturePixels[offset + 3] = 255 }
    await sharp(texturePixels, { raw: { width: 64, height: 32, channels: 4 } }).png().toFile(texturePath)
    const imported = await library.managed.importFile(texturePath), [registered] = await store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: imported.content.id }, title: '64 by 32 authorized texture', contentKind: 'image', createdAt: imported.content.createdAt, metadata: { availability: 'available', mimeType: 'image/png', sizeBytes: imported.content.sizeBytes, width: 64, height: 32 }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
    assert(registered)
    scene = await edits.addImagePlane({ operationId: 'real-director-image-plane', sceneId: scene.id, expectedRevision: scene.revision, entryId: registered.entry.id, placementId: registered.placements[0]!.id, expectedEntryRevision: registered.entry.revision, expectedPlacementRevision: registered.placements[0]!.revision })
    const plane = scene.content.objects.find(object => object.kind === 'image_plane')!
    assert.equal(plane.scale[0] / plane.scale[1], 2)
    scene = await scenes.save({ operationId: 'director-short-real-movie', sceneId: scene.id, expectedRevision: scene.revision, content: resizeDirectorTimeline(scene.content, 24, 0.25) })
    const renderRevision = scene.revision, request = { sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p' as const, aspect: '16:9' as const, fps: 24 as const } }
    const image = await director.start({ ...request, operationId: 'real-director-png', kind: 'image', imageFrame: 0 }), video = await director.start({ ...request, operationId: 'real-director-mp4', kind: 'video' })
    const humanScene = await scenes.save({ operationId: 'human-director-during-render', sceneId: scene.id, expectedRevision: scene.revision, content: { ...scene.content, title: 'Human scene edit retained after frozen exports' } })
    const directorCompleted = [], directorAdoptions = []
    for (const started of [image, video]) {
      const done = await waitFor(() => director.get(started.id), value => !['queued', 'rendering', 'encoding', 'verifying', 'publishing'].includes(value.state), `director-${started.kind}`)
      assert.equal(done.state, 'completed', JSON.stringify(done)); assert(done.contentId); assert(done.entryId); assert.equal(done.sceneRevision, renderRevision)
      const frozen = await director.snapshot(done.id); assert.equal(frozen.scene.title, scene.content.title)
      await verifyOriginal(done.contentId, `director.${done.kind === 'image' ? 'png' : 'mp4'}`, { width: 1280, height: 720, fps: 24, frameCount: done.kind === 'image' ? 1 : 6 }, done.kind === 'video')
      const targetGraph = await graph(), canvasRequest = { operationId: `director-${done.kind}-canvas`, exportId: done.id, target: { kind: 'canvas' as const, workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: targetGraph.revision } }
      const toCanvas = await directorRefs.attach(canvasRequest)
      const currentChat = (await data.readStrict()).workspaceItems.find(item => item.id === chat.workspaceItemId)!
      assert.equal(currentChat.kind, 'chat')
      await assert.rejects(async () => directorRefs.attach({ operationId: `director-${done.kind}-chat`, exportId: done.id, target: { kind: 'chat', workspaceItemId: chat.workspaceItemId, expectedDraftRevision: currentChat.kind === 'chat' ? currentChat.videoDraftRevision ?? 0 : 0 } } as never), /captured Canvas revision/)
      assert.deepEqual((await data.readStrict()).workspaceItems.find(item => item.id === chat.workspaceItemId), currentChat)
      assert(toCanvas.nodeId)
      const adopted = await graph(), moved = await workflows.applyCanvasCommand({ commandId: `human-move-director-${done.kind}`, workflowId: adopted.id, expectedGraphRevision: adopted.revision, operations: [{ type: 'move_nodes', positions: { [toCanvas.nodeId]: { x: 640, y: done.kind === 'image' ? 128 : 360 } } }] })
      assert.deepEqual(await directorRefs.attach(canvasRequest), toCanvas)
      assert.deepEqual(await graph(), moved.workflow)
      directorAdoptions.push({ kind: done.kind, toCanvas, chatRejected: true, movedPosition: moved.workflow.nodes.find(node => node.id === toCanvas.nodeId)!.position }); directorCompleted.push(done)
    }
    assert.equal((await scenes.get(scene.id)).content.title, humanScene.content.title)
    report.director = { status: 'Passed', imagePlaneRatio: plane.scale[0] / plane.scale[1], sourceTexture: imported.content, sceneId: scene.id, frozenSourceRevision: renderRevision, humanRevision: humanScene.revision, formats: directorCompleted.map(item => item.kind), canvasAdoptions: 2, chatRejections: 2, humanSceneEditPreserved: true, humanCanvasEditPreserved: true, exports: directorCompleted, adoptions: directorAdoptions }

    let doc = await animation.create({ operationId: 'real-animation-create', title: 'Real sandbox animation', template: 'title', width: 320, height: 180, frameCount: 6 })
    doc = await animation.save({ operationId: 'real-animation-source', animationId: doc.id, expectedRevision: doc.revision, content: { ...doc.content, layers: doc.content.layers.filter(layer => layer.kind === 'code'), audio: [], assets: [], source: 'function render(context: AnimationContext){ const {ctx,width,height,frame}=context; ctx.fillStyle="#152c4e";ctx.fillRect(0,0,width,height);ctx.fillStyle="#14e66a";ctx.fillRect(20+frame*12,40,50,50); }' } })
    const compiled = await animation.compile({ animationId: doc.id, expectedRevision: doc.revision }); assert(compiled.ok)
    const preview = await animation.preview({ animationId: doc.id, expectedRevision: doc.revision, frame: 0 })
    await writeFile(join(config.output, 'animation-native-preview.png'), Buffer.from(preview.dataUrl.split(',')[1]!, 'base64'))
    const png = await animation.render({ operationId: 'real-animation-png', animationId: doc.id, expectedRevision: doc.revision, format: 'png', frame: 0 }), mp4 = await animation.render({ operationId: 'real-animation-mp4', animationId: doc.id, expectedRevision: doc.revision, format: 'mp4' })
    const humanDoc = await animation.save({ operationId: 'human-animation-during-render', animationId: doc.id, expectedRevision: doc.revision, content: { ...doc.content, title: 'Human source remains editable after exports', source: doc.content.source + '\n// Human edit must be retained' } })
    const book = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'real-render-storyboard', title: 'Real rendered originals' } })
    const animationCompleted: AnimationRender[] = [], animationAdoptions: Record<string, unknown>[] = []
    for (const started of [png, mp4]) {
      const done = await waitFor(async () => (await animation.renders(doc.id)).find(item => item.id === started.id)!, value => ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(value.state), `animation-${started.format}`)
      assert.equal(done.state, 'succeeded', JSON.stringify(done)); assert(done.contentId); assert(done.entryId); assert.equal(done.sourceRevision, doc.revision)
      assert.equal(done.snapshot.title, doc.content.title)
      await verifyOriginal(done.contentId, `animation.${done.format}`, { width: 320, height: 180, fps: 30, frameCount: done.format === 'png' ? 1 : 6 }, done.format === 'mp4')
      const current = await graph(), canvasRequest = { operationId: `animation-${done.format}-canvas`, renderId: done.id, target: { kind: 'canvas' as const, workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: current.revision } }
      const toCanvas = await adopter.adopt(canvasRequest)
      await assert.rejects(async () => adopter.adopt({ operationId: `animation-${done.format}-chat`, renderId: done.id, target: { kind: 'chat', workspaceItemId: chat.workspaceItemId } } as never), /Canvas or Storyboard/)
      const column = book.columns.find(column => column.kind === (done.format === 'png' ? 'image' : 'motion'))!, cell = book.cells.find(cell => cell.columnId === column.columnId)!, target: StoryboardCellAddress = { bookId: book.book.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      const toStoryboard = await adopter.adopt({ operationId: `animation-${done.format}-storyboard`, renderId: done.id, target: { kind: 'storyboard', target, expectedValueRevision: 0, role: done.format === 'png' ? 'reference_image' : 'reference_video' } })
      const adopted = await graph(); assert(toCanvas.nodeId)
      const node = adopted.nodes.find(node => node.id === toCanvas.nodeId)!
      assert.equal(node.type, done.format === 'png' ? 'image_asset' : 'video_asset')
      const moved = await workflows.applyCanvasCommand({ commandId: `human-move-animation-${done.format}`, workflowId: adopted.id, expectedGraphRevision: adopted.revision, operations: [{ type: 'move_nodes', positions: { [node.id]: { x: 900, y: done.format === 'png' ? 128 : 360 } } }] })
      assert.deepEqual(await adopter.adopt(canvasRequest), toCanvas); assert.deepEqual(await graph(), moved.workflow)
      const savedCell = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      assert(savedCell.value.kind === 'media' || savedCell.value.kind === 'motion'); assert.equal(savedCell.value.slots.length, 1)
      if (done.format === 'mp4') {
        assert.equal(savedCell.value.kind, 'motion')
        await store.workbench({ type: 'applyStoryboardCommand', input: { commandId: 'human-storyboard-after-adoption', clientId: 'local-native-audit', bookId: target.bookId, guard: { cells: [{ cellId: target.cellId, expectedValueRevision: savedCell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: target.cellId, value: { ...savedCell.value, kind: 'motion', text: 'Human camera note retains the adopted original video' } } } })
        const humanCell = await store.workbench({ type: 'getStoryboardCell', input: { target } }); assert(humanCell.value.kind === 'motion'); assert.equal(humanCell.value.text, 'Human camera note retains the adopted original video'); assert.deepEqual(humanCell.value.slots, savedCell.value.slots)
      }
      assert.equal(toStoryboard.targetKind, 'storyboard')
      animationCompleted.push(done); animationAdoptions.push({ format: done.format, toCanvas, chatRejected: true, toStoryboard, cellId: target.cellId, stableSlots: true, humanCanvasPosition: moved.workflow.nodes.find(item => item.id === node.id)!.position })
    }
    const text = await chatText.write({ operationId: 'human-chat-after-adoption', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, role: 'assistant', text: 'Human continues the native Chat beside the adopted PNG and MP4 originals.' })
    assert.equal((await chatText.get({ workspaceItemId: chat.workspaceItemId, messageId: text.id }))!.text, text.text)
    const currentDoc = await animation.get(doc.id); assert.equal(currentDoc.content.source, humanDoc.content.source)
    const reopened = new SqliteGenerationRepository(join(config.profile, 'generation.sqlite'))
    try { const cold = await reopened.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId: doc.id } } }); assert.deepEqual(cold, currentDoc) } finally { await reopened.close() }
    report.animation = { status: 'Passed', animationId: doc.id, frozenSourceRevision: doc.revision, humanRevision: currentDoc.revision, formats: animationCompleted.map(item => item.format), canvasAdoptions: 2, chatRejections: 2, storyboardAdoptions: 2, humanSourceEditPreserved: true, humanCanvasEditPreserved: true, humanStoryboardEditPreserved: true, humanChatTextRetained: true, coldSourceReopen: true, renders: animationCompleted, adoptions: animationAdoptions }
    for (const proof of managedProofs) { const resolved = await library.managed.resolve(String(proof.contentId)); assert.equal(sha(await readFile(resolved.filePath)), proof.sha256) }
    report.managedOriginals = managedProofs
    assert.equal(BrowserWindow.getAllWindows().length, 0); assert.equal(networkCalls, 0)
    report.leakedWindows = BrowserWindow.getAllWindows().length; report.networkCalls = networkCalls; report.status = 'Passed'; report.fullAppUi = 'Unrun'; report.autonomousRealModel = 'Unrun'; report.realMediaSupplier = 'Unrun'
  } finally { await animation.dispose(); await director.dispose(); await directorRefs.dispose(); await library.dispose(); await store.close() }
}
main().catch(error => { report.status = 'Failed'; report.error = error instanceof Error ? error.stack : String(error); report.code = (error as { code?: string })?.code; process.exitCode = 1 }).finally(async () => { await mkdir(config.output, { recursive: true }); await writeFile(join(config.output, 'result.json'), JSON.stringify({ ...report, networkCalls, finishedAt: new Date().toISOString() }, null, 2)); console.info(JSON.stringify({ status: report.status, output: config.output })); app.exit(report.status === 'Passed' ? 0 : 1) })
