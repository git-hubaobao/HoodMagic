import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { CanvasProjectCollector } from '../projects/CanvasProjectCollector'
import { DirectorPortableSources } from '../director/DirectorPortableSources'
import { validateStagedPortableProject } from '../projects/PortableProjectValidation'
import { allocateProjectIdentities, remapPortableProject } from '../projects/PortableProjectIdentityMap'
import { createHash } from 'node:crypto'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { createDirectorObject, createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { freezeDirectorRender } from '../director/DirectorSnapshots'
import { DirectorSceneService } from '../director/DirectorSceneService'
import { writeProjectContainer, type ProjectWriteEntry } from '../projects/ProjectContainerWriter'
import { stageProjectContainer } from '../projects/ProjectContainerReader'
import { StoryboardDirectorPackage } from './StoryboardDirectorPackage'
import { StoryboardPackageService } from './StoryboardPackageService'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { allocateStoryboardIdentities, remapPortableStoryboard } from './StoryboardPortable'
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
it('closes Director scene and texture originals, imports into a fresh profile, opens source and reexports', async () => {
  const base = resolve('../../tmp/storyboard-portability')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'director-'))
  async function profile(name: string) {
    const directory = join(root, name)
    await mkdir(directory)
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    cleanup.push(() => store.close())
    return { directory, store, managed: new ManagedContentStore(directory, store) }
  }
  const a = await profile('a'),
    b = await profile('b')
  const texturePath = join(root, 'texture.png'),
    outputPath = join(root, 'output.png')
  await sharp({ create: { width: 32, height: 32, channels: 3, background: '#113355' } })
    .png()
    .toFile(texturePath)
  await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#335577' } })
    .png()
    .toFile(outputPath)
  const texture = (await a.managed.importFile(texturePath)).content,
    output = (await a.managed.importFile(outputPath)).content
  let sequence = 0
  const initial = createDirectorSceneContent('Frozen editable scene', () => 'source-' + ++sequence)
  const content = {
    ...initial,
    assetReferences: [
      {
        id: 'texture',
        name: 'Texture original',
        contentId: texture.id,
        sha256: texture.sha256,
        mimeType: 'image/png' as const,
        sizeBytes: texture.sizeBytes,
      },
    ],
    objects: [...initial.objects, { ...createDirectorObject('image_plane', 'picture'), textureAssetId: 'texture' }],
  }
  const scene = await a.store.workbench({
    type: 'createDirectorScene',
    input: { operationId: 'scene-create', sceneId: 'scene-source', content },
  })
  const snapshot = freezeDirectorRender(scene, {
    operationId: 'render',
    sceneId: scene.id,
    expectedRevision: 1,
    shotId: content.activeShotId,
    kind: 'image',
    spec: { resolution: '720p', aspect: '16:9', fps: 24 },
    imageFrame: 0,
  })
  const exportId = 'director-source'
  await a.store.workbench({ type: 'publishDirectorOutput', input: { exportId, contentId: output.id, snapshot } })
  const book = await a.store.workbench({
    type: 'createStoryboardBook',
    input: { commandId: 'book-create', title: 'Director storyboard' },
  })
  const column = book.columns.find((c) => c.kind === 'image')!,
    cell = book.cells.find((c) => c.columnId === column.columnId)!
  await a.store.workbench({
    type: 'attachStoryboardMedia',
    input: {
      commandId: 'attach',
      target: { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId },
      expectedValueRevision: 0,
      role: 'reference_image',
      version: {
        versionId: 'director-version',
        cellId: cell.cellId,
        origin: 'import',
        createdAt: book.book.createdAt,
        mediaSource: {
          contentId: output.id,
          mediaKind: 'image',
          name: 'Director original',
          availability: 'available',
          director: {
            exportId,
            sceneId: scene.id,
            sceneRevision: scene.revision,
            shotId: snapshot.shotId,
            cameraId: snapshot.cameraId,
          },
        },
      },
    },
  })
  const raw = await a.store.workbench({
    type: 'captureStoryboardPortable',
    input: { bookIds: [book.book.bookId], includeHistory: true },
  })
  const helper = new StoryboardDirectorPackage(a.store, a.managed),
    capture = await helper.capture(raw)
  expect(capture.director.inputs.filter((i) => i.kind === 'scene')).toHaveLength(1)
  expect(capture.director.inputs.some((i) => i.kind === 'image' && i.inputId === texture.sha256)).toBe(true)
  const entries = new Map(capture.entries.map((entry) => [entry.path, entry]))
  for (const item of capture.document.contents)
    if (item.kind === 'managed' && !entries.has('originals/' + item.contentId)) {
      const original = await a.managed.resolve(item.contentId)
      const entry: ProjectWriteEntry = {
        path: 'originals/' + item.contentId,
        sha256: item.sha256,
        sizeBytes: item.sizeBytes,
        source: { kind: 'file', filePath: original.filePath },
      }
      entries.set(entry.path, entry)
    }
  const destination = join(root, 'director.hoodstoryboard')
  let selectedPath = destination
  const library = (p: typeof a) =>
    ({
      managed: p.managed,
      initialize: async () => {},
      dependencies: {
        dataDirectory: p.directory,
        dialog: {
          showSaveDialog: async () => ({ canceled: false, filePath: destination }),
          showOpenDialog: async () => ({ canceled: false, filePaths: [selectedPath] }),
        },
      },
    }) as unknown as WorkbenchLibraryService
  await new StoryboardPackageService(a.store, library(a)).export({
    commandId: 'export-service',
    bookId: book.book.bookId,
    includeHistory: true,
  })
  const staged = await stageProjectContainer(destination, join(root, 'stage'))
  cleanup.push(() => staged.dispose())
  const importer = new StoryboardDirectorPackage(b.store, b.managed)
  const checked = await importer.inspect(capture.document, capture.director, staged)
  const missingStore: WorkbenchStorePort = {
    workbench: (request) =>
      request.type === 'getDirectorOutput'
        ? (Promise.resolve(undefined) as ReturnType<WorkbenchStorePort['workbench']>)
        : a.store.workbench(request),
  }
  const missingCapture = await new StoryboardDirectorPackage(missingStore, a.managed).capture(raw)
  expect(missingCapture.director.inputs[0]!.content.kind).toBe('missing')
  expect(
    missingCapture.document.books[0]!.versions.find((v) => v.mediaSource?.director)!.mediaSource!.director!.exportId,
  ).toBe(exportId)
  await expect(importer.inspect(missingCapture.document, missingCapture.director, staged)).resolves.toBeDefined()
  // Local cached originals must not satisfy absent package files.
  await b.managed.importFile(texturePath)
  const omitted = new Map(staged.files)
  omitted.delete('originals/' + texture.id)
  await expect(importer.inspect(capture.document, capture.director, { ...staged, files: omitted })).rejects.toThrow()
  await expect(importer.inspect(capture.document, { version: 1, inputs: [] }, staged)).rejects.toThrow()
  for (const item of capture.document.contents)
    if (item.kind === 'managed')
      await b.managed.importFile(staged.files.get('originals/' + item.contentId)!.filePath, {
        originalName: item.contentId,
      })
  const ids = allocateStoryboardIdentities(capture.document)
  await importer.install(checked, ids)
  const mapped = remapPortableStoryboard(capture.document, ids)
  const imported = await b.store.workbench({
    type: 'importStoryboardPortable',
    input: { operationId: 'publish', document: mapped },
  })
  const source = mapped.books[0]!.versions.find((v) => v.mediaSource?.director)!.mediaSource!.director!
  const installed = await b.store.workbench({ type: 'getDirectorOutput', input: { exportId: source.exportId } })
  expect(installed!.snapshot).toMatchObject({
    sceneId: source.sceneId,
    sceneRevision: source.sceneRevision,
    shotId: source.shotId,
    cameraId: source.cameraId,
  })
  const opened = await new DirectorSceneService(b.store, () => {}).openExportSource(source.exportId)
  expect(opened.content.title).toBe('Frozen editable scene')
  expect(opened.content.assetReferences[0]!.contentId).toBe(texture.id)
  const recaptured = await b.store.workbench({
    type: 'captureStoryboardPortable',
    input: { bookIds: imported.bookIds, includeHistory: true },
  })
  const again = await importer.capture(recaptured)
  expect(again.director.inputs.find((i) => i.kind === 'scene')!.inputId).toBe(source.exportId)
  const c = await profile('c'),
    service = new StoryboardPackageService(c.store, library(c))
  const published = await service.import({ commandId: 'import-service' })
  const importedCapture = await c.store.workbench({
    type: 'captureStoryboardPortable',
    input: { bookIds: published!.bookIds, includeHistory: true },
  })
  const importedSource = importedCapture.books[0]!.versions.find((v) => v.mediaSource?.director)!.mediaSource!.director!
  expect(
    (await new DirectorSceneService(c.store, () => {}).openExportSource(importedSource.exportId)).content
      .assetReferences[0]!.contentId,
  ).toBe(texture.id)
  expect(await new StoryboardPackageService(c.store, library(c)).import({ commandId: 'import-service' })).toEqual(
    published,
  )
  let fault = true
  const faultStore: WorkbenchStorePort = {
    workbench: (request) => {
      if (fault && request.type === 'importStoryboardPortable') {
        fault = false
        return Promise.reject(new Error('injected book publication failure'))
      }
      return c.store.workbench(request)
    },
  }
  const retryService = new StoryboardPackageService(faultStore, library(c)),
    before = (await c.store.workbench({ type: 'listStoryboardBooks', input: {} })).total
  await expect(retryService.import({ commandId: 'retry-publication' })).rejects.toThrow('injected')
  expect((await c.store.workbench({ type: 'listStoryboardBooks', input: {} })).total).toBe(before)
  expect((await retryService.import({ commandId: 'retry-publication' }))!.bookIds).toHaveLength(1)
  const json = (path: string, value: unknown): ProjectWriteEntry => {
    const bytes = Buffer.from(JSON.stringify(value))
    return {
      path,
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      source: { kind: 'bytes', bytes },
    }
  }
  for (const variant of ['missing-scene', 'missing-texture', 'tampered-source']) {
    const malicious = new Map<string, ProjectWriteEntry>(
      [...staged.files.values()]
        .filter((file) => file.path !== 'manifest.json')
        .map((file) => [
          file.path,
          {
            path: file.path,
            sha256: file.sha256,
            sizeBytes: file.sizeBytes,
            source: { kind: 'file' as const, filePath: file.filePath },
          },
        ]),
    )
    if (variant === 'missing-scene') malicious.set('director.json', json('director.json', { version: 1, inputs: [] }))
    if (variant === 'missing-texture') malicious.delete('originals/' + texture.id)
    if (variant === 'tampered-source')
      malicious.set(
        'document.json',
        json('document.json', {
          ...capture.document,
          contents: capture.document.contents.map((item) =>
            item.kind === 'managed' && item.contentId === output.id ? { ...item, sha256: '0'.repeat(64) } : item,
          ),
        }),
      )
    malicious.set(
      'manifest.json',
      json('manifest.json', {
        format: 'hoodmagic-storyboard',
        formatVersion: 1,
        packageId: 'malicious-' + variant,
        createdAt: book.book.createdAt,
        files: [...malicious.values()].map(({ path, sha256, sizeBytes }) => ({ path, sha256, sizeBytes })),
      }),
    )
    selectedPath = join(root, variant + '.hoodstoryboard')
    await writeProjectContainer({
      destination: selectedPath,
      format: 'zip',
      entries: [...malicious.values()],
      protectedDataDirectory: c.directory,
    })
    const count = (await c.store.workbench({ type: 'listStoryboardBooks', input: {} })).total
    await expect(new StoryboardPackageService(c.store, library(c)).import({ commandId: variant })).rejects.toThrow()
    expect((await c.store.workbench({ type: 'listStoryboardBooks', input: {} })).total).toBe(count)
  }
  selectedPath = destination
  const workflow = createPrimaryWorkflow('director-canvas'),
    data = createDefaultVideoToolData()
  workflow.nodes = [
    {
      id: 'storyboard-source',
      type: 'storyboard_source',
      position: { x: 0, y: 0 },
      data: { bookId: book.book.bookId, rowScope: { kind: 'all' } },
    },
  ]
  data.workspaceItems = [
    {
      id: workflow.projectId,
      title: 'Director Canvas',
      kind: 'canvas',
      workflowOwnerId: workflow.projectId,
      createdAt: workflow.createdAt,
      updatedAt: workflow.updatedAt,
      sortOrder: 0,
    },
  ]
  const directorSources = new DirectorPortableSources(a.store, a.managed)
  const collector = new CanvasProjectCollector({
    dataDirectory: a.directory,
    store: a.store,
    managed: a.managed,
    readData: async () => data,
    getWorkflow: async () => workflow,
    getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }),
    resolveArtifact: async () => undefined,
    resolveImageArtifact: async () => undefined,
    resolveVideoTask: async () => undefined,
    captureInput: async (kind, id) => {
      if (kind !== 'scene') throw Error('Unexpected input')
      return directorSources.capture(id)
    },
  })
  const canvasCapture = await collector.collect({
    operationId: 'canvas-capture',
    workspaceItemId: workflow.projectId,
    expectedRevision: workflow.revision,
  })
  expect(canvasCapture.bundle.inputs.some((input) => input.kind === 'scene')).toBe(true)
  const canvasPath = join(root, 'director-canvas.hoodproject')
  await writeProjectContainer({
    destination: canvasPath,
    format: 'zip',
    entries: canvasCapture.entries,
    protectedDataDirectory: a.directory,
  })
  const canvasStaged = await stageProjectContainer(canvasPath, join(root, 'canvas-stage'))
  cleanup.push(() => canvasStaged.dispose())
  const canvasChecked = await validateStagedPortableProject(canvasStaged),
    canvasIds = allocateProjectIdentities(canvasChecked),
    canvasMapped = remapPortableProject(canvasChecked, canvasIds)
  const d = await profile('d')
  for (const file of canvasChecked.manifest.files)
    if (file.path.startsWith('blobs/'))
      await d.managed.importFile(canvasStaged.files.get(file.path)!.filePath, {
        originalName: file.path.split('/').at(-1)!,
      })
  const installDirector = new DirectorPortableSources(d.store, d.managed)
  for (const input of canvasChecked.inputs)
    if (input.kind === 'scene') await installDirector.install(input, canvasIds.scenes[input.inputId]!, canvasChecked)
  await d.store.workbench({
    type: 'importStoryboardPortable',
    input: { operationId: 'canvas-book', document: canvasMapped.storyboards! },
  })
  const canvasSource = canvasMapped.storyboards!.books[0]!.versions.find((v) => v.mediaSource?.director)!.mediaSource!
    .director!
  expect(
    (await d.store.workbench({ type: 'getDirectorOutput', input: { exportId: canvasSource.exportId } }))!.snapshot,
  ).toMatchObject({ sceneId: canvasSource.sceneId, shotId: canvasSource.shotId, cameraId: canvasSource.cameraId })
}, 30000)
