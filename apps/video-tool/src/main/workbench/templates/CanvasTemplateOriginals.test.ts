import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createGenerationSelection } from '@hoodmagic/generation-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { createWorkbenchProjectRuntime } from '../projects/WorkbenchProjectRuntime'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'
import { WorkbenchTemplateService } from './WorkbenchTemplateService'

vi.mock('../../images/safeRemoteImageDownload', () => ({ downloadSafeRemoteImage: vi.fn() }))

const cleanups: (() => Promise<void>)[] = []
const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('Required fixture value is unavailable')
  return value
}
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.resetAllMocks()
})

async function remoteOriginalFixture() {
  const f = await templateServiceTestFixture()
  cleanups.push(f.close)
  const source = await f.importSource()
  // This exact original has never been imported into the destination's managed store.
  const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#aa3377' } })
    .png()
    .toBuffer()
  vi.mocked(downloadSafeRemoteImage).mockResolvedValue({
    bytes,
    finalUrl: 'https://example.invalid/original.png',
  } as never)
  const assetId = 'remote-original'
  await f.data.transact((data) => ({
    ...data,
    assetCache: {
      ...data.assetCache,
      items: [
        ...data.assetCache.items,
        {
          id: assetId,
          name: 'Remote original',
          assetType: 'Image',
          status: 'Active',
          sourceType: 'remote',
          libraryKind: 'public_url',
          assetUrl: 'https://example.invalid/original.png',
          url: 'https://example.invalid/original.png',
          contentHash: createHash('sha256').update(bytes).digest('hex'),
          sizeBytes: bytes.length,
        },
      ],
    },
  }))
  const workflow = await f.repository.saveWorkflow({
    expectedRevision: source.workflow.revision,
    workflow: {
      ...source.workflow,
      nodes: [
        {
          id: 'remote-material',
          type: 'image_asset',
          position: { x: 0, y: 0 },
          data: {
            assetId,
            assetUrl: 'https://example.invalid/original.png',
            name: 'Remote original',
            namespace: 'public',
            status: 'Active',
          },
        },
      ],
      edges: [],
      groups: [],
    },
  })
  const request = {
    workspaceItemId: source.workspaceItemId,
    expectedGraphRevision: workflow.revision,
    metadata: templateTestMetadata('Direct cold capture'),
  }
  return { ...f, request, bytes, workflow }
}

async function reopenedProfile(dataDirectory: string) {
  const database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  const data = new VideoToolDataStore(join(dataDirectory, 'data.json'))
  const repository = new WorkflowRepository({
    dataDirectory,
    assertProjectExists: (id) => data.assertExistingWorkflowOwner(id),
  })
  const notCalled = vi.fn(async (): Promise<never> => {
    throw new Error('Unexpected network or supplier request after restart')
  })
  const dialog = { showOpenDialog: notCalled, showSaveDialog: notCalled }
  const library = new WorkbenchLibraryService({
    dataDirectory,
    store: database,
    readData: () => data.readStrict(),
    getTextItem: async () => undefined,
    listCloudConnections: async () => [],
    listControlledArtifacts: async () => [...(await database.listControlledArtifacts())],
    cloud: { headObject: notCalled, uploadFile: notCalled },
    fetchImpl: notCalled,
    dialog: dialog as never,
  })
  const projects = createWorkbenchProjectRuntime({
    dataDirectory,
    store: database,
    managed: library.managed,
    readData: () => data.readStrict(),
    transactData: (update) => data.transact(update),
    getWorkflow: (id) => repository.getWorkflow(id),
    getProjection: (id) => database.readAtomicProjection(id),
    applyCommand: (command) => repository.applyCanvasCommand(command),
    dialog: dialog as never,
    documents: { original: notCalled, installOriginal: notCalled } as never,
    annotations: { portable: notCalled, installPortable: notCalled } as never,
  })
  const service = new WorkbenchTemplateService({
    dataDirectory,
    store: database,
    library,
    projects,
    dialog: dialog as never,
    readLegacy: async () => ({ categories: [], templates: [] }),
  })
  cleanups.push(async () => {
    await service.dispose()
    await projects.dispose()
    await library.dispose()
    await database.close()
  })
  return { database, data, repository, projects, service, library, notCalled }
}

describe('Canvas template original preparation parity', () => {
  it.each([
    ['localFilePath', 'Video'],
    ['localFilePath', 'Audio'],
    ['managed', 'Video'],
    ['managed', 'Audio'],
  ] as const)(
    'rejects a corrupt %s %s original with matching recorded hash and size before direct template save',
    async (sourceKind, assetType) => {
      const f = await remoteOriginalFixture()
      const bytes = Buffer.alloc(64)
      if (assetType === 'Video') {
        bytes.writeUInt32BE(bytes.length, 0)
        bytes.write('ftypisom', 4, 'ascii')
      } else {
        bytes.write('RIFF', 0, 'ascii')
        bytes.writeUInt32LE(bytes.length - 8, 4)
        bytes.write('WAVE', 8, 'ascii')
      }
      const filePath = join(f.root, `corrupt-original.${assetType === 'Video' ? 'mp4' : 'wav'}`)
      await writeFile(filePath, bytes)
      const content = sourceKind === 'managed' ? (await f.library.managed.importFile(filePath)).content : undefined
      const assetUrl = content
        ? `hoodmagic-media://workbench/${content.id}`
        : 'hoodmagic-media://artifact/corrupt-original'
      await f.data.transact((data) => ({
        ...data,
        assetCache: {
          ...data.assetCache,
          items: data.assetCache.items.map((asset) =>
            asset.id === 'remote-original'
              ? {
                  ...asset,
                  assetType,
                  assetUrl,
                  url: assetUrl,
                  ...(sourceKind === 'localFilePath' ? { localFilePath: filePath } : {}),
                  contentHash: createHash('sha256').update(bytes).digest('hex'),
                  sizeBytes: bytes.length,
                  mimeType: assetType === 'Video' ? 'video/mp4' : 'audio/wav',
                }
              : asset,
          ),
        },
      }))
      const workflow = await f.repository.saveWorkflow({
        expectedRevision: f.workflow.revision,
        workflow: {
          ...f.workflow,
          nodes: [
            {
              id: 'corrupt-local-material',
              type: assetType === 'Video' ? 'video_asset' : 'audio_asset',
              position: { x: 0, y: 0 },
              data: {
                assetId: 'remote-original',
                assetUrl,
                name: 'Corrupt original',
                namespace: 'hoodmagic',
                status: 'Active',
              },
            },
          ],
        },
      })
      await expect(
        f.service.prepareCanvasTemplate({
          ...f.request,
          expectedGraphRevision: workflow.revision,
          operationId: 'corrupt-local-body',
        }),
      ).rejects.toMatchObject({ code: 'project_source_media_invalid' })
      expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
      expect(downloadSafeRemoteImage).not.toHaveBeenCalled()
    },
  )

  it('does not cache a local file by assetId when the source has no recorded hash and its bytes change', async () => {
    const f = await remoteOriginalFixture()
    const filePath = join(f.root, 'mutable-original.png')
    await writeFile(filePath, f.bytes)
    await f.data.transact((data) => ({
      ...data,
      assetCache: {
        ...data.assetCache,
        items: data.assetCache.items.map((asset) => {
          if (asset.id !== 'remote-original') return asset
          const { contentHash: _hash, ...withoutHash } = asset
          return { ...withoutHash, localFilePath: filePath }
        }),
      },
    }))
    const original = await f.service.prepareCanvasTemplate({ ...f.request, operationId: 'readable-without-hash' })
    expect(original.externalDependencies).toEqual([])
    expect(
      (await f.data.readStrict()).assetCache.items.find((asset) => asset.id === 'remote-original')?.contentHash,
    ).toBeUndefined()
    const corrupt = Buffer.alloc(f.bytes.length)
    f.bytes.copy(corrupt, 0, 0, 33) // PNG signature and IHDR remain; its pixel body is corrupt.
    await writeFile(filePath, corrupt)
    await expect(
      f.service.prepareCanvasTemplate({ ...f.request, operationId: 'changed-without-hash' }),
    ).rejects.toMatchObject({ code: 'project_source_media_invalid' })
    expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
    expect(downloadSafeRemoteImage).not.toHaveBeenCalled()
  })

  it.each(['Video', 'Audio'] as const)(
    'rejects a corrupt remote %s body even when its container header, recorded hash and MIME match',
    async (assetType) => {
      const f = await remoteOriginalFixture()
      const bytes = Buffer.alloc(64)
      if (assetType === 'Video') {
        bytes.writeUInt32BE(bytes.length, 0)
        bytes.write('ftypisom', 4, 'ascii')
      } else {
        bytes.write('RIFF', 0, 'ascii')
        bytes.writeUInt32LE(bytes.length - 8, 4)
        bytes.write('WAVE', 8, 'ascii')
      }
      vi.mocked(downloadSafeRemoteImage).mockResolvedValue({ bytes, finalUrl: 'https://example.invalid/original' })
      await f.data.transact((data) => ({
        ...data,
        assetCache: {
          ...data.assetCache,
          items: data.assetCache.items.map((asset) =>
            asset.id === 'remote-original'
              ? {
                  ...asset,
                  assetType,
                  contentHash: createHash('sha256').update(bytes).digest('hex'),
                  sizeBytes: bytes.length,
                  mimeType: assetType === 'Video' ? 'video/mp4' : 'audio/wav',
                }
              : asset,
          ),
        },
      }))
      const workflow = await f.repository.saveWorkflow({
        expectedRevision: f.workflow.revision,
        workflow: {
          ...f.workflow,
          nodes: f.workflow.nodes.map((node) => ({
            ...node,
            type: assetType === 'Video' ? ('video_asset' as const) : ('audio_asset' as const),
            data: {
              assetId: 'remote-original',
              assetUrl: 'https://example.invalid/original.png',
              name: 'Corrupt remote original',
              namespace: 'public' as const,
              status: 'Active' as const,
            },
          })),
        },
      })
      for (const operationId of ['corrupt-body', 'corrupt-body-retry']) {
        await expect(
          f.service.prepareCanvasTemplate({ ...f.request, expectedGraphRevision: workflow.revision, operationId }),
        ).rejects.toMatchObject({ code: 'project_source_media_invalid' })
        expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
      }
    },
  )

  it.each([true, false])(
    'freezes an HTTPS input on the first direct save with includeExamples=%s and decodes its independent instance',
    async (includeExamples) => {
      const f = await remoteOriginalFixture()
      const cold = await f.service.prepareCanvasTemplate({ ...f.request, operationId: 'direct-cold', includeExamples })
      expect(
        cold.externalDependencies.filter((item) => item.references.some((ref) => ref.slot === 'material')),
      ).toEqual([])
      expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
      const saved = await f.service.commitCanvasTemplateSave(cold.operationId)
      await f.service.prepareCanvasTemplateInstance({
        operationId: 'cold-instance',
        templateId: saved.id,
        version: saved.version,
        title: 'Cold instance',
      })
      const instance = await f.projects.transfers.publish({ operationId: 'cold-instance' })
      const node = required(instance.workflow.nodes[0])
      expect(node.data).toMatchObject({ status: 'Active' })
      const assetId = (node.data as { assetId: string }).assetId
      const asset = required((await f.data.readStrict()).assetCache.items.find((item) => item.id === assetId))
      const localFilePath = required(asset.localFilePath)
      const decoded = await sharp(localFilePath).raw().toBuffer({ resolveWithObject: true })
      expect(decoded.info).toMatchObject({ width: 16, height: 16, channels: 3 })
      expect(await readFile(localFilePath)).toEqual(f.bytes)
      const exported = await f.projects.transfers.prepareExport({
        operationId: 'export-after-direct',
        workspaceItemId: f.request.workspaceItemId,
        expectedRevision: f.workflow.revision,
        format: 'zip',
      })
      expect(
        exported.externalDependencies.filter((item) => item.references.some((ref) => ref.slot === 'material')),
      ).toEqual([])
      expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
      expect(f.notCalled).not.toHaveBeenCalled()
    },
    30000,
  )

  it('saves directly after an export and full restart using its verified retained original even when the remote URL expires', async () => {
    const f = await remoteOriginalFixture()
    const exported = await f.projects.transfers.prepareExport({
      operationId: 'export-before-restart',
      workspaceItemId: f.request.workspaceItemId,
      expectedRevision: f.workflow.revision,
      format: 'zip',
    })
    expect(exported.externalDependencies).toEqual([])
    expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
    await f.close({ preserveFiles: true })
    const restarted = await reopenedProfile(f.dataDirectory)
    vi.mocked(downloadSafeRemoteImage).mockRejectedValue(new Error('The original URL has expired'))
    const captured = await restarted.service.prepareCanvasTemplate({
      ...f.request,
      operationId: 'direct-after-export-restart',
    })
    expect(captured.externalDependencies).toEqual([])
    await restarted.projects.transfers.cancel(exported.operationId)
    const saved = await restarted.service.commitCanvasTemplateSave(captured.operationId)
    await restarted.service.prepareCanvasTemplateInstance({
      operationId: 'restarted-export-instance',
      templateId: saved.id,
      version: 1,
      title: 'No remote URL required',
    })
    const instance = await restarted.projects.transfers.publish({ operationId: 'restarted-export-instance' })
    const assetId = (required(instance.workflow.nodes[0]).data as { assetId: string }).assetId
    const asset = required((await restarted.data.readStrict()).assetCache.items.find((item) => item.id === assetId))
    expect((await sharp(required(asset.localFilePath)).raw().toBuffer({ resolveWithObject: true })).info.width).toBe(16)
    expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
  }, 30000)

  it('reopens committed media from SQLite and disk after the original Canvas and source archive are unavailable', async () => {
    const f = await remoteOriginalFixture()
    const initial = await f.repository.getWorkflow(f.workflow.id)
    const nodes = [...initial.nodes]
    await f.data.transact((data) => ({
      ...data,
      assetCache: {
        ...data.assetCache,
        items: [
          ...data.assetCache.items,
          ...f.original.originals
            .filter((item) => ['video', 'audio'].includes(item.content.contentKind))
            .map((item) => ({
              id: `local-${item.content.contentKind}`,
              name: item.content.originalName,
              assetType: item.content.contentKind === 'video' ? ('Video' as const) : ('Audio' as const),
              status: 'Active' as const,
              sourceType: 'local_file' as const,
              libraryKind: 'local' as const,
              assetUrl: `hoodmagic-media://artifact/local-${item.content.contentKind}`,
              localFilePath: item.filePath,
              contentHash: item.content.sha256,
              sizeBytes: item.content.sizeBytes,
            })),
        ],
      },
    }))
    for (const kind of ['video', 'audio'] as const)
      nodes.push({
        id: `local-${kind}-node`,
        type: `${kind}_asset`,
        position: { x: 300, y: kind === 'video' ? 0 : 300 },
        data: {
          assetId: `local-${kind}`,
          assetUrl: `hoodmagic-media://artifact/local-${kind}`,
          name: kind,
          namespace: 'public',
          status: 'Active',
        },
      })
    const workflow = await f.repository.saveWorkflow({
      expectedRevision: initial.revision,
      workflow: { ...initial, nodes },
    })
    const inspection = await f.service.prepareCanvasTemplate({
      ...f.request,
      operationId: 'before-full-restart',
      expectedGraphRevision: workflow.revision,
    })
    const saved = await f.service.commitCanvasTemplateSave(inspection.operationId)
    expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
    await f.close({ preserveFiles: true })
    await rename(f.sourceDirectory, `${f.sourceDirectory}-unavailable`)
    await rename(f.sourceFolder, `${f.sourceFolder}-unavailable`)
    await rename(f.sourceZip, `${f.sourceZip}-unavailable`)
    const restarted = await reopenedProfile(f.dataDirectory)
    await restarted.data.transact((data) => ({
      ...data,
      workspaceItems: data.workspaceItems.filter((item) => item.id !== f.request.workspaceItemId),
      assetCache: { ...data.assetCache, items: [] },
    }))
    vi.mocked(downloadSafeRemoteImage).mockRejectedValue(new Error('No download is allowed for a frozen template'))
    await restarted.service.prepareCanvasTemplateInstance({
      operationId: 'after-full-restart',
      templateId: saved.id,
      version: 1,
      title: 'Independent restarted media',
    })
    const instance = await restarted.projects.transfers.publish({ operationId: 'after-full-restart' })
    const assets = (await restarted.data.readStrict()).assetCache.items.filter((asset) =>
      instance.workflow.nodes.some((node) => 'assetId' in node.data && node.data.assetId === asset.id),
    )
    expect(assets.map((asset) => asset.assetType).sort()).toEqual(['Audio', 'Image', 'Video'])
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    for (const asset of assets) {
      expect(asset.status).toBe('Active')
      const localFilePath = required(asset.localFilePath)
      if (asset.assetType === 'Image')
        expect((await sharp(localFilePath).raw().toBuffer({ resolveWithObject: true })).info).toMatchObject({
          width: 16,
          height: 16,
        })
      else
        await expect(
          promisify(execFile)(
            ffmpeg,
            ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', localFilePath, '-f', 'null', '-'],
            { windowsHide: true, timeout: 10000 },
          ),
        ).resolves.toMatchObject({ stderr: '' })
    }
    const recaptured = await restarted.service.prepareCanvasTemplate({
      operationId: 'restarted-new-template',
      workspaceItemId: instance.workspaceItemId,
      expectedGraphRevision: instance.workflow.revision,
      metadata: templateTestMetadata('Re-saved after restart'),
      includeExamples: false,
    })
    expect(recaptured.externalDependencies).toEqual([])
    expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
    expect(restarted.notCalled).not.toHaveBeenCalled()
  }, 30000)

  it('checks a stale graph revision before downloading and rejects an edit made during preparation', async () => {
    const f = await remoteOriginalFixture()
    await expect(
      f.service.prepareCanvasTemplate({
        ...f.request,
        operationId: 'stale-before-download',
        expectedGraphRevision: f.workflow.revision - 1,
      }),
    ).rejects.toMatchObject({ code: 'project_snapshot_changed' })
    expect(downloadSafeRemoteImage).not.toHaveBeenCalled()
    vi.mocked(downloadSafeRemoteImage).mockImplementationOnce(async () => {
      await f.repository.saveWorkflow({
        expectedRevision: f.workflow.revision,
        workflow: { ...f.workflow, name: 'Edited during original preparation' },
      })
      return { bytes: f.bytes, finalUrl: 'https://example.invalid/original.png' }
    })
    await expect(
      f.service.prepareCanvasTemplate({ ...f.request, operationId: 'edited-during-preparation' }),
    ).rejects.toMatchObject({ code: 'project_snapshot_changed' })
    expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
    const latest = await f.repository.getWorkflow(f.workflow.id)
    const saved = await f.service.prepareCanvasTemplate({
      ...f.request,
      operationId: 'capture-current-revision',
      expectedGraphRevision: latest.revision,
    })
    expect(saved.externalDependencies).toEqual([])
    expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
  })

  it('rejects selected-result changes during remote preparation even when the graph revision is unchanged', async () => {
    const f = await remoteOriginalFixture()
    const workflow = await f.repository.saveWorkflow({
      expectedRevision: f.workflow.revision,
      workflow: {
        ...f.workflow,
        nodes: [...f.workflow.nodes, {
          id: 'selectable-image', type: 'image_generation', position: { x: 320, y: 0 },
          data: { label: 'Image', prompt: 'A selectable result', providerProfileId: '', modelConfigId: '',
            size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 },
        }],
      },
    })
    const selection = createGenerationSelection(workflow.id, 'selectable-image', {
      clock: { now: () => '2026-10-23T00:00:00.000Z' }, ids: { nextId: () => 'template-selection' },
    })
    const readProjection = f.database.readAtomicProjection.bind(f.database)
    let changed = false
    vi.spyOn(f.database, 'readAtomicProjection').mockImplementation(async (id) => {
      const projection = await readProjection(id)
      return { ...projection, selections: [...projection.selections, changed
        ? { ...selection, policy: 'pinned', availability: 'missing', revision: 1,
          runId: 'retained-missing-run', artifactId: 'retained-missing-result' }
        : selection] }
    })
    vi.mocked(downloadSafeRemoteImage).mockImplementationOnce(async () => {
      changed = true
      return { bytes: f.bytes, finalUrl: 'https://example.invalid/original.png' }
    })
    await expect(
      f.service.prepareCanvasTemplate({ ...f.request, expectedGraphRevision: workflow.revision,
        operationId: 'selection-during-preparation' }),
    ).rejects.toMatchObject({ code: 'project_snapshot_changed' })
    expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
    expect(await f.repository.getWorkflow(workflow.id)).toMatchObject({ revision: workflow.revision })
  })

  it('deduplicates a capture and keeps another operation and committed version rooted when the first capture is cancelled', async () => {
    const f = await remoteOriginalFixture()
    const request = { ...f.request, operationId: 'cancel-one-capture' }
    const [first, duplicate] = await Promise.all([
      f.service.prepareCanvasTemplate(request),
      f.service.prepareCanvasTemplate(request),
    ])
    expect(first).toEqual(duplicate)
    expect(downloadSafeRemoteImage).toHaveBeenCalledOnce()
    const second = await f.service.prepareCanvasTemplate({ ...f.request, operationId: 'keep-other-capture' })
    const operation = await f.store.workbench({ type: 'getOperation', input: { id: second.operationId } })
    const bundle = (
      required(operation).privateData as { bundle: { materials: { content: { kind: string; contentId?: string } }[] } }
    ).bundle
    const contentId = required(
      required(bundle.materials.find((item) => item.content.kind === 'managed')).content.contentId,
    )
    await f.service.cancelTemplateOperation(first.operationId)
    expect(
      await f.store.workbench({
        type: 'getManagedRoot',
        input: { ownerKind: 'operation', ownerId: second.operationId, referenceId: contentId },
      }),
    ).toMatchObject({ id: contentId })
    const saved = await f.service.commitCanvasTemplateSave(second.operationId)
    expect(
      await f.store.workbench({
        type: 'getManagedRoot',
        input: { ownerKind: 'operation', ownerId: second.operationId, referenceId: contentId },
      }),
    ).toBeUndefined()
    expect(
      await f.store.workbench({
        type: 'getManagedRoot',
        input: { ownerKind: 'template', ownerId: `${saved.id}@1`, referenceId: contentId },
      }),
    ).toMatchObject({ id: contentId })
    await f.service.prepareCanvasTemplateInstance({
      operationId: 'from-rooted-template',
      templateId: saved.id,
      version: 1,
      title: 'Rooted original',
    })
    const instance = await f.projects.transfers.publish({ operationId: 'from-rooted-template' })
    const assetId = (required(instance.workflow.nodes[0]).data as { assetId: string }).assetId
    const asset = required((await f.data.readStrict()).assetCache.items.find((item) => item.id === assetId))
    expect((await sharp(required(asset.localFilePath)).raw().toBuffer({ resolveWithObject: true })).info.width).toBe(16)
  })

  it('cancels remote preparation under its original operation identity and permits a new capture afterward', async () => {
    const f = await remoteOriginalFixture()
    let entered = () => {}
    const downloading = new Promise<void>((resolve) => {
      entered = resolve
    })
    vi.mocked(downloadSafeRemoteImage).mockImplementationOnce(async (_url, options) => {
      entered()
      const signal = required(options?.signal)
      return new Promise<Awaited<ReturnType<typeof downloadSafeRemoteImage>>>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      )
    })
    const request = { ...f.request, operationId: 'cancel-during-download' }
    const pending = f.service.prepareCanvasTemplate(request).catch((error: unknown) => error)
    await downloading
    expect(await f.service.cancelTemplateOperation(request.operationId)).toMatchObject({ state: 'cancelled' })
    expect(await pending).toMatchObject({ code: 'template_operation_cancelled' })
    await expect(f.service.prepareCanvasTemplate(request)).rejects.toMatchObject({
      code: 'template_operation_cancelled',
    })
    expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
    const retried = await f.service.prepareCanvasTemplate({ ...f.request, operationId: 'after-cancel-new-capture' })
    expect(retried.externalDependencies).toEqual([])
    expect(downloadSafeRemoteImage).toHaveBeenCalledTimes(2)
  })

  it('keeps a missing old version and independent instance unchanged when the original Canvas is saved as a repaired new version', async () => {
    const f = await remoteOriginalFixture()
    vi.mocked(downloadSafeRemoteImage).mockRejectedValueOnce(
      Object.assign(new Error('Expired remote original'), { code: 'remote_response_rejected' }),
    )
    const inspected = await f.service.prepareCanvasTemplate({ ...f.request, operationId: 'expired-original' })
    expect(inspected.externalDependencies).toContainEqual(
      expect.objectContaining({ kind: 'missing_original', label: 'Remote original' }),
    )
    const saved = await f.service.commitCanvasTemplateSave(inspected.operationId)
    await f.service.prepareCanvasTemplateInstance({
      operationId: 'explicit-missing-instance',
      templateId: saved.id,
      version: 1,
      title: 'Missing original is editable',
    })
    const instance = await f.projects.transfers.publish({ operationId: 'explicit-missing-instance' })
    expect(required(instance.workflow.nodes[0]).data).toMatchObject({
      status: 'Unknown',
      assetUrl: expect.stringMatching(/^hoodmagic-project:\/\/missing\//),
    })
    const repairedInspection = await f.service.prepareCanvasTemplate({
      ...f.request,
      operationId: 'repair-new-version',
      templateId: saved.id,
      expectedTemplateRevision: saved.revision,
    })
    expect(repairedInspection.externalDependencies).toEqual([])
    const repaired = await f.service.commitCanvasTemplateSave(repairedInspection.operationId)
    expect(repaired).toMatchObject({ id: saved.id, version: 2 })
    const oldVersion = required(
      await f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } }),
    )
    expect(oldVersion.bundle.materials.some((material) => material.content.kind === 'missing')).toBe(true)
    expect(await f.repository.getWorkflow(instance.workflow.id)).toEqual(instance.workflow)
    await f.service.prepareCanvasTemplateInstance({
      operationId: 'repaired-instance',
      templateId: saved.id,
      version: 2,
      title: 'Repaired original',
    })
    const independent = await f.projects.transfers.publish({ operationId: 'repaired-instance' })
    const assetId = (required(independent.workflow.nodes[0]).data as { assetId: string }).assetId
    const asset = required((await f.data.readStrict()).assetCache.items.find((item) => item.id === assetId))
    expect((await sharp(required(asset.localFilePath)).raw().toBuffer({ resolveWithObject: true })).info.width).toBe(16)
  })
})
