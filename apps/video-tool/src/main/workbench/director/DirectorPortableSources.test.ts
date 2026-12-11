import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import type { DirectorSceneContent } from '../../../shared/workbench/director'
import { createDirectorObject, createDirectorSceneContent, resizeDirectorTimeline } from '../../../shared/workbench/directorDefaults'
import { parseDirectorSceneContent } from '../../../shared/workbench/directorValidation'
import { evaluateDirectorCamera } from '../../../shared/workbench/directorMath'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { stageProjectContainer } from '../projects/ProjectContainerReader'
import { writeProjectContainer } from '../projects/ProjectContainerWriter'
import type { AssembledPortableProject } from '../projects/PortableProjectAssembly'

async function readIncludedJson(assembled: AssembledPortableProject, contentId: string): Promise<unknown> {
  const entry = assembled.entries.find((entry) => entry.path === `blobs/${contentId}`)
  if (!entry) throw new Error('Missing scene original in assembled project')
  const bytes = entry.source.kind === 'file' ? await readFile(entry.source.filePath) : entry.source.bytes
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}
import { validateStagedPortableProject } from '../projects/PortableProjectValidation'
import { templateServiceTestFixture, templateTestMetadata } from '../templates/templateServiceTestFixture'
import { DirectorReferenceService } from './DirectorReferenceService'
import { DirectorSceneService } from './DirectorSceneService'
import { DirectorRawVideoEncoder, verifyDirectorVideo } from './DirectorEncoder'
import { freezeDirectorRender } from './DirectorSnapshots'
import { parseDirectorPortableSource, validatePortableDirectorSource } from './DirectorPortableSourceValidation'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function fixture() { const value = await templateServiceTestFixture(); cleanup.push(() => value.close()); return value }
async function sourceFixture(kind: 'image' | 'video' = 'image') {
  const a = await fixture(), now = '2026-09-30T00:00:00.000Z', canvasId = 'director-canvas-A'
  await a.data.transact((data) => ({ ...data, workspaceItems: [...data.workspaceItems, { id: canvasId, kind: 'canvas', title: 'Director reference Canvas', workflowOwnerId: canvasId, sortOrder: data.workspaceItems.length, createdAt: now, updatedAt: now }] }))
  const workflow = await a.repository.getPrimaryWorkflow(canvasId, (id, time) => ({ ...createPrimaryWorkflow(id, time), nodes: [], edges: [] }))
  const texturePath = join(a.root, 'texture.png')
  await sharp({ create: { width: 64, height: 32, channels: 3, background: '#165fc4' } }).png().toFile(texturePath)
  const texture = (await a.library.managed.importFile(texturePath)).content
  let sequence = 0
  const base = resizeDirectorTimeline(createDirectorSceneContent('scene-A is literal title text', () => `source-entity-${++sequence}`), 24, 1)
  const content: DirectorSceneContent = { ...base, assetReferences: [{ id: 'scene-texture-A', name: 'Original blue texture', contentId: texture.id, sha256: texture.sha256, mimeType: 'image/png', sizeBytes: texture.sizeBytes }],
    objects: [...base.objects.map((object, index) => index === 2 ? { ...object, positionKeys: [{ frame: 0, position: [0, 0, 0] as const }, { frame: 23, position: [3, 0, 0] as const }] } : object), { ...createDirectorObject('image_plane', 'picture-A'), textureAssetId: 'scene-texture-A', position: [0, 1.5, -1] }],
    cameras: base.cameras.map((camera) => ({ ...camera, targetObjectId: base.objects[2]!.id, targetOffset: [0, 0.9, 0], keyframes: camera.keyframes.map((key, index) => ({ ...key, aspectRatio: index ? 1 : 16 / 9 })) })),
  }
  const scene = await a.store.workbench({ type: 'createDirectorScene', input: { operationId: 'source-create', sceneId: 'scene-A', content } })
  const snapshot = freezeDirectorRender(scene, { operationId: 'source-render', sceneId: scene.id, expectedRevision: 1, shotId: content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind, ...(kind === 'image' ? { imageFrame: 12 } : {}) })
  const originalPath = join(a.root, kind === 'video' ? 'render.mp4' : 'render.png')
  if (kind === 'video') {
    const spec = { width: 1280, height: 720, fps: 24 as const, frameCount: 24 }, encoder = new DirectorRawVideoEncoder(spec, originalPath)
    try { const pixels = new Uint8Array(1280 * 720 * 4); for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255; for (let frame = 0; frame < 24; frame += 1) await encoder.writeFrame(frame, pixels); await encoder.finish(); await verifyDirectorVideo(originalPath, spec) } finally { await encoder.cancel() }
  } else await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#657281' } }).png().toFile(originalPath)
  const original = (await a.library.managed.importFile(originalPath)).content, exportId = 'director-render:source-A'
  await a.store.workbench({ type: 'publishDirectorOutput', input: { exportId, contentId: original.id, snapshot } })
  const references = new DirectorReferenceService({ dataDirectory: a.dataDirectory, store: a.store, library: a.library, readData: () => a.data.readStrict(), transactData: (update) => a.data.transact(update), getCanvas: (id) => a.repository.getWorkflow(createPrimaryWorkflow(id).id), applyCommand: (command) => a.repository.applyCanvasCommand(command) })
  cleanup.push(() => references.dispose())
  const receipt = await references.attach({ operationId: 'insert-source-reference', exportId, target: { kind: 'canvas', workspaceItemId: canvasId, expectedGraphRevision: workflow.revision } })
  const current = await a.repository.getWorkflow(workflow.id)
  return { a, scene, texture, texturePath, snapshot, original, originalPath, exportId, canvasId, workflow: current, references, receipt }
}
async function transferSource(f: Awaited<ReturnType<typeof sourceFixture>>, format: 'folder' | 'zip') {
  const captured = await f.a.projects.collector.collect({ operationId: 'capture-source-project', workspaceItemId: f.canvasId, expectedRevision: f.workflow.revision })
  const portable = captured.bundle, input = portable.inputs.find((input) => input.kind === 'scene')!
  expect(input.inputId).toBe(f.exportId)
  if (input.content.kind !== 'managed') throw new Error('Expected included scene original')
  const payload = await readIncludedJson(captured, input.content.contentId)
  expect(parseDirectorPortableSource(payload).snapshot).toEqual(f.snapshot)
  validatePortableDirectorSource(portable, input, payload)
  expect(portable.inputs.find((input) => input.kind === 'image' && input.inputId === f.texture.sha256)!.content).toMatchObject({ contentId: f.texture.id })
  const transferRoot = await mkdtemp(join(tmpdir(), 'hoodmagic-scene-transfer-')); cleanup.push(() => rm(transferRoot, { recursive: true, force: true }))
  const destination = join(transferRoot, 'Director.hoodproject')
  await writeProjectContainer({ destination, protectedDataDirectory: f.a.dataDirectory, format, entries: captured.entries })
  return { captured, portable, input, payload, destination, transferRoot }
}
async function removeSource(f: Awaited<ReturnType<typeof sourceFixture>>) {
  await f.references.dispose(); await f.a.service.dispose(); await f.a.projects.dispose(); await f.a.library.dispose(); await f.a.database.close()
  await rm(f.a.dataDirectory, { recursive: true, force: true }); await rm(f.texturePath); await rm(f.originalPath)
}
async function captureTemplate(f: Awaited<ReturnType<typeof sourceFixture>>, operationId: string, title: string, includeExamples: boolean) {
  await f.a.service.prepareCanvasTemplate({ operationId, workspaceItemId: f.canvasId, expectedGraphRevision: f.workflow.revision, metadata: templateTestMetadata(title), includeExamples })
  return f.a.service.commitCanvasTemplateSave(operationId)
}

describe('offline director scene and original texture closure through actual project and template APIs', () => {
  it.each([{ format: 'folder' as const, kind: 'image' as const }, { format: 'zip' as const, kind: 'video' as const }])('imports a $kind source from $format into a fresh profile after A disappears, then reopens, copies and re-exports it', async ({ format, kind }) => {
    const f = await sourceFixture(kind), transfer = await transferSource(f, format), b = await fixture()
    await removeSource(f)
    b.picker(transfer.destination)
    const inspected = await b.projects.transfers.inspect({ operationId: 'import-director-B', format }); expect(inspected!.externalDependencies).toEqual([])
    const imported = await b.projects.transfers.publish({ operationId: 'import-director-B' }), workflow = imported.workflow
    const node = workflow.nodes.find((node) => node.type === 'imported_result')!
    if (node.type !== 'imported_result') throw new Error('Missing original result')
    const result = await b.store.workbench({ type: 'getImportedSnapshot', input: { workflowId: workflow.id, snapshotId: node.data.reference.snapshotId } })
    expect(result!.directorExportId).toBeTruthy(); expect(result!.directorExportId).not.toBe(f.exportId)
    const source = await b.store.workbench({ type: 'getDirectorOutput', input: { exportId: result!.directorExportId! } })
    expect(source!.snapshot.sceneId).not.toBe(f.scene.id); expect(source!.snapshot.scene.title).toBe('scene-A is literal title text')
    expect(source!.snapshot.scene.objects.map((object) => object.id)).not.toEqual(f.scene.content.objects.map((object) => object.id))
    expect(source!.snapshot.scene.cameras[0]!.id).not.toBe(f.scene.content.cameras[0]!.id)
    expect(source!.snapshot.scene.shots[0]!.cameraId).toBe(source!.snapshot.scene.cameras[0]!.id)
    expect(source!.snapshot.scene.cameras[0]!.targetObjectId).toBe(source!.snapshot.scene.objects[2]!.id)
    expect(source!.snapshot.scene.objects[2]!.positionKeys).toEqual(f.scene.content.objects[2]!.positionKeys)
    expect(evaluateDirectorCamera(source!.snapshot.scene.cameras[0]!, 11.5, source!.snapshot.scene)).toEqual(evaluateDirectorCamera(f.scene.content.cameras[0]!, 11.5, f.scene.content))
    const picture = source!.snapshot.scene.objects.find((object) => object.kind === 'image_plane')!
    expect(picture.textureAssetId).toBe(source!.snapshot.scene.assetReferences[0]!.id)
    expect(source!.snapshot.scene.assetReferences[0]!.sha256).toBe(f.texture.sha256)
    expect(() => parseDirectorSceneContent(source!.snapshot.scene)).not.toThrow()
    expect((await b.library.managed.resolve(f.original.id)).content.sha256).toBe(f.original.sha256)
    expect((await b.library.managed.resolve(f.texture.id)).content.sha256).toBe(f.texture.sha256)
    const sceneService = new DirectorSceneService(b.store, () => {})
    expect((await sceneService.openExportSource(result!.directorExportId!)).id).toBe(source!.snapshot.sceneId)
    const copied = await sceneService.copyExportSource({ operationId: 'copy-offline-source', exportId: result!.directorExportId! })
    expect(copied.id).not.toBe(source!.snapshot.sceneId); expect(copied.content.title).toBe(source!.snapshot.scene.title)
    const reexport = await b.projects.collector.collect({ operationId: 're-export-B', workspaceItemId: imported.workspaceItemId, expectedRevision: workflow.revision })
    expect(reexport.bundle.inputs.some((input) => input.kind === 'scene' && input.inputId === result!.directorExportId)).toBe(true)
    const sourceInput = reexport.bundle.inputs.find((input) => input.kind === 'scene')!
    if (sourceInput.content.kind !== 'managed') throw new Error('Expected included scene original')
    validatePortableDirectorSource(reexport.bundle, sourceInput, await readIncludedJson(reexport, sourceInput.content.contentId))
    expect((await b.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    await b.service.dispose(); await b.projects.dispose(); await b.library.dispose(); await b.database.close()
    const restarted = new SqliteGenerationRepository(join(b.dataDirectory, 'generation.sqlite')); cleanup.push(() => restarted.close())
    expect(await restarted.workbench({ type: 'getDirectorOutput', input: { exportId: result!.directorExportId! } })).toEqual(source)
  }, 30_000)
  it('instantiates two independently editable scenes with separate graph identities and shared immutable original bytes', async () => {
    const f = await sourceFixture(), saved = await captureTemplate(f, 'capture-director-template', 'Director template', false)
    const outputs = []
    for (const operationId of ['template-instance-A', 'template-instance-B']) {
      await f.a.service.prepareCanvasTemplateInstance({ operationId, templateId: saved.id, version: saved.version, title: operationId })
      const instance = await f.a.projects.transfers.publish({ operationId })
      const snapshots = await f.a.store.workbench({ type: 'listImportedSnapshots', input: { workflowId: instance.workflow.id } })
      const result = snapshots.items.find((snapshot) => snapshot.directorExportId)!
      const output = await f.a.store.workbench({ type: 'getDirectorOutput', input: { exportId: result.directorExportId! } })
      outputs.push(output!)
      expect(output!.snapshot.scene.cameras[0]!.targetObjectId).toBe(output!.snapshot.scene.objects[2]!.id)
      expect(evaluateDirectorCamera(output!.snapshot.scene.cameras[0]!, 11.5, output!.snapshot.scene).target).toEqual([1.5, 0.9, 0])
      expect(output!.contentId).toBe(f.original.id); expect(output!.snapshot.scene.assetReferences[0]!.contentId).toBe(f.texture.id)
    }
    expect(outputs[0]!.exportId).not.toBe(outputs[1]!.exportId); expect(outputs[0]!.snapshot.sceneId).not.toBe(outputs[1]!.snapshot.sceneId)
    expect(outputs[0]!.snapshot.scene.objects[0]!.id).not.toBe(outputs[1]!.snapshot.scene.objects[0]!.id)
    const scenes = new DirectorSceneService(f.a.store, () => {}), opened = await scenes.openExportSource(outputs[0]!.exportId)
    await scenes.save({ operationId: 'edit-only-instance-A', sceneId: opened.id, expectedRevision: opened.revision, content: { ...opened.content, title: 'Only A changed' } })
    expect((await scenes.openExportSource(outputs[1]!.exportId)).content.title).toBe(f.scene.content.title)
    expect((await scenes.openExportSource(f.exportId)).content.title).toBe(f.scene.content.title)
  }, 20_000)
  it.each(['folder', 'zip'] as const)('transfers a Canvas template through %s and instantiates its source with A unavailable', async (format) => {
    const f = await sourceFixture(), saved = await captureTemplate(f, 'capture-source-template', 'Offline director', true)
    const transfer = await mkdtemp(join(tmpdir(), 'hoodmagic-director-template-transfer-')); cleanup.push(() => rm(transfer, { recursive: true, force: true }))
    const destination = join(transfer, format === 'folder' ? 'Offline director.hoodproject' : 'template.hoodproject')
    const prepared = await f.a.service.prepareCanvasTemplateExport({ operationId: 'export-director-template', templateId: saved.id, version: saved.version, format })
    f.a.destination(destination); if (format === 'folder') f.a.picker(transfer)
    await f.a.projects.transfers.export({ operationId: prepared.operationId, workspaceItemId: prepared.workspaceItemId, expectedRevision: prepared.graphRevision, format, allowExternalDependencies: true, confirmedExternalDependencyIds: prepared.externalDependencies.map(item => item.id) })
    await removeSource(f)
    const b = await fixture(); b.picker(destination)
    const inspection = await b.service.inspectCanvasTemplateImport({ operationId: 'template-import-B', format, folderId: null, includeExamples: true })
    const imported = await b.service.commitCanvasTemplateSave(inspection!.operationId)
    await b.service.prepareCanvasTemplateInstance({ operationId: 'instantiate-offline', templateId: imported.id, version: imported.version, title: 'Offline editable scene' })
    const instance = await b.projects.transfers.publish({ operationId: 'instantiate-offline' })
    const snapshots = await b.store.workbench({ type: 'listImportedSnapshots', input: { workflowId: instance.workflow.id } })
    const exportId = snapshots.items.find((result) => result.directorExportId)!.directorExportId!
    const output = await b.store.workbench({ type: 'getDirectorOutput', input: { exportId } })
    expect(output!.snapshot.sceneId).not.toBe(f.scene.id); expect(output!.contentId).toBe(f.original.id)
    expect(output!.snapshot.scene.cameras[0]!.targetObjectId).toBe(output!.snapshot.scene.objects[2]!.id)
    expect(evaluateDirectorCamera(output!.snapshot.scene.cameras[0]!, 11.5, output!.snapshot.scene)).toEqual(evaluateDirectorCamera(f.scene.content.cameras[0]!, 11.5, f.scene.content))
    expect((await b.library.managed.resolve(f.texture.id)).content.sha256).toBe(f.texture.sha256)
    expect((await b.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
  }, 25_000)
  it('rejects omitted texture originals even when B already has the same bytes cached', async () => {
    const f = await sourceFixture(), transfer = await transferSource(f, 'folder'), b = await fixture()
    await b.library.managed.importFile(f.texturePath)
    await rm(join(transfer.destination, 'blobs', f.texture.id))
    const manifestPath = join(transfer.destination, 'manifest.json'), manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.files = manifest.files.filter((file: { path: string }) => file.path !== `blobs/${f.texture.id}`)
    await writeFile(manifestPath, JSON.stringify(manifest))
    b.picker(transfer.destination)
    await expect(b.projects.transfers.inspect({ operationId: 'missing-texture-inspect', format: 'folder' })).rejects.toThrow()
    expect((await b.data.readStrict()).workspaceItems).toEqual([])
    expect((await b.store.workbench({ type: 'listDirectorScenes', input: {} })).items).toEqual([])
  })
  it('rejects source substitution, a preview substituted for the original, and unowned embedded scenes', async () => {
    const f = await sourceFixture(), transfer = await transferSource(f, 'folder'), { portable, input, payload } = transfer
    const source = parseDirectorPortableSource(payload)
    expect(() => validatePortableDirectorSource(portable, input, { ...source, exportId: 'other-source' })).toThrow()
    expect(() => validatePortableDirectorSource(portable, input, { ...source, snapshot: { ...source.snapshot, sceneHash: '0'.repeat(64) } })).toThrow()
    const preview = { ...portable, manifest: { ...portable.manifest, files: portable.manifest.files.map((file) => file.path === `blobs/${f.original.id}` ? { ...file, role: 'preview' as const } : file) } }
    expect(() => validatePortableDirectorSource(preview, input, payload)).toThrow('replaced by a preview')
    expect(() => validatePortableDirectorSource({ ...portable, results: portable.results.map(({ directorExportId: _source, ...result }) => result), materials: portable.materials.map(({ directorExportId: _source, ...material }) => material) }, input, payload)).toThrow('no typed')
    const staged = await stageProjectContainer(transfer.destination, join(transfer.transferRoot, 'verify'))
    try { expect((await validateStagedPortableProject(staged)).inputs).toEqual(portable.inputs) } finally { await staged.dispose() }
  })
})
