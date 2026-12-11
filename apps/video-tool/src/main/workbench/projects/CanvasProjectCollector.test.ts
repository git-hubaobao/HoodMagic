import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { archiveUnsupportedWorkflowNode, createPrimaryWorkflow, type EditSequenceSource, type WorkflowEditSequenceNode, type WorkflowImageGenerationNode, type WorkflowLocalMediaRecipeNode } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { PortableRuntimeBindingHint } from '../../../shared/workbench/portableProject'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { CanvasProjectCollector, type CanvasProjectCollectorDependencies } from './CanvasProjectCollector'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import type { VideoDocumentService } from '../../assets/VideoDocumentService'
import { createMainCanvasLocalMedia } from '../../bootstrap/MainCanvasLocalMedia'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { VideoToolDataStore } from '../../videoToolDataStore'
import type { VideoAnnotationService } from '../../videos/VideoAnnotationService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { archivedSequenceOriginalRoot } from './PortableSequenceOriginals'
import { createWorkbenchProjectRuntime } from './WorkbenchProjectRuntime'
import { validatePortableBundleRelationships, validateStagedPortableProject } from './PortableProjectValidation'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'
import { createCanvasTemplateBlueprint } from '../templates/CanvasTemplateBlueprint'

const close: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const dispose of close.splice(0).reverse()) await dispose() })
async function fixture(getPortableModelHints?: CanvasProjectCollectorDependencies['getPortableModelHints'],
  verifySequenceOriginal?: CanvasProjectCollectorDependencies['verifySequenceOriginal']) {
  const parent = resolve('../../tmp/portable-model-bindings/profiles')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-'))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  close.push(() => store.close())
  const workflow = createPrimaryWorkflow('model-roundtrip')
  const node: WorkflowImageGenerationNode = {
    id: 'imported-image-node', type: 'image_generation', position: { x: 0, y: 0 },
    data: { label: 'Image', prompt: 'Draw', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 },
  }
  workflow.nodes = [node]
  workflow.edges = []
  const data = createDefaultVideoToolData()
  data.workspaceItems = [{ id: workflow.projectId, title: 'Models', kind: 'canvas', workflowOwnerId: workflow.projectId, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0 }]
  const managed = new ManagedContentStore(root, store)
  const collector = new CanvasProjectCollector({
    dataDirectory: root, store, managed, readData: async () => data,
    getWorkflow: async () => workflow, getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }),
    resolveArtifact: vi.fn(), resolveImageArtifact: vi.fn(), resolveVideoTask: vi.fn(), captureInput: vi.fn(),
    ...(getPortableModelHints ? { getPortableModelHints } : {}),
    ...(verifySequenceOriginal ? { verifySequenceOriginal } : {}),
  })
  const collect = () => collector.collect({ workspaceItemId: workflow.projectId, expectedRevision: workflow.revision, operationId: 'model-roundtrip-export' })
  const hint: PortableRuntimeBindingHint = { nodeId: node.id, mediaKind: 'image', modelLabel: 'Doubao-Seedream-5.0-pro', requiredCapabilities: ['image-generation'] }
  return { workflow, node, data, hint, collect, root, managed }
}

describe('Canvas collector retains portable model intent without a local binding', () => {
  it('collects an original owned only by an unknown node explicit attachment without interpreting its payload', async () => {
    const f = await fixture(), imagePath = join(f.root, 'original.png')
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    await writeFile(imagePath, bytes)
    const now = f.workflow.createdAt
    f.data.assetCache.items.push({ id: 'future-material', name: 'Original image', assetType: 'Image', status: 'Active', sourceType: 'local_file', libraryKind: 'local', localFilePath: imagePath, fileName: 'original.png', assetUrl: 'hoodmagic-media://artifact/future-material', createdAt: now, updatedAt: now })
    const payload = { label: 'Future paint', prompt: 'future-material must stay literal', futurePalette: [1, 3, 8] }
    const archived = archiveUnsupportedWorkflowNode({ id: 'future-node', type: 'future_painter', position: { x: 42, y: 91 }, data: payload, archiveAttachments: [{ kind: 'material', id: 'future-material' }] }, 'source-profile')!
    f.workflow.nodes = [archived]
    const collected = await f.collect(), node = collected.bundle.canvas.nodes[0]!
    expect(node.type).toBe('compatibility')
    if (node.type !== 'compatibility') throw Error('Expected archived node')
    expect(node.data.archive.payload.data).toEqual(payload)
    expect(collected.bundle.materials).toHaveLength(1)
    expect(collected.bundle.materials[0]!.content.kind).toBe('managed')
    expect(node.data.archive.files).toHaveLength(1)
    expect(collected.entries.filter(entry => entry.path.startsWith('blobs/'))).toHaveLength(1)
    expect(collected.bundle.manifest.externalDependencies).toEqual([])
    const originals = await Promise.all(node.data.archive.files!.map(file => f.managed.resolve(file.contentId)))
    const blueprint = createCanvasTemplateBlueprint(collected.bundle, originals, { title: 'Future-node template', includeExamples: false })
    expect(blueprint.assembled.bundle.canvas.nodes[0]).toEqual(node)
    expect(blueprint.assembled.entries.filter(entry => entry.path.startsWith('blobs/'))).toHaveLength(1)
  })
  it('preserves an unavailable archived original as declared missing without dropping its immutable identity', async () => {
    const f = await fixture()
    const node = archiveUnsupportedWorkflowNode({ id: 'future-node', type: 'future_painter', position: { x: 42, y: 91 }, data: { label: 'Future paint' } }, 'source-profile')!
    const file = { contentId: `${'a'.repeat(64)}.png`, sha256: 'a'.repeat(64), mimeType: 'image/png', sizeBytes: 42, name: 'Unavailable original' }
    node.data.archive.files = [file]
    f.workflow.nodes = [node]
    const result = (await f.collect()).bundle
    expect(result.canvas.nodes[0]).toMatchObject({ type: 'compatibility', data: { archive: { files: [{ ...file, missing: true }] } } })
    expect(result.inputs).toHaveLength(1)
    expect(result.inputs[0]).toMatchObject({ inputId: file.contentId, kind: 'transfer_original', content: { kind: 'missing' } })
    expect(result.manifest.externalDependencies).toHaveLength(1)
    expect(result.manifest.files.some(item => item.path === `blobs/${file.contentId}`)).toBe(false)
    expect(() => validatePortableBundleRelationships(result)).not.toThrow()
    const blueprint = createCanvasTemplateBlueprint(result, [], { title: 'Missing original template', includeExamples: false })
    expect(blueprint.assembled.bundle.canvas.nodes).toEqual(result.canvas.nodes)
    expect(blueprint.assembled.bundle.inputs).toEqual(result.inputs)
    expect(() => validatePortableBundleRelationships({ ...result, inputs: [] })).toThrow('explicit missing-input record')
  })
  it('exports obsolete nested video data without coercing or discarding unsupported business values', async () => {
    const f = await fixture(), original = createPrimaryWorkflow('old-video').nodes.find(node => node.type === 'video_generation')!
    const data = { ...original.data, duration: -999, frameInputs: { slots: [null, 'old-slot'] }, videoOperationDrafts: { future_mode: { futureControl: [7, 9] } } }
    const node = archiveUnsupportedWorkflowNode({ ...original, data }, f.workflow.id)!
    f.workflow.nodes = [node]
    const exported = (await f.collect()).bundle.canvas.nodes[0]!
    expect(exported).toMatchObject({ type: 'compatibility', data: { archive: { payload: { data: { duration: -999, frameInputs: data.frameInputs, videoOperationDrafts: data.videoOperationDrafts } } } } })
    expect(f.workflow.nodes[0]).toEqual(node)
  })
  it('matches published fallback hints by nodeId and preserves the model name in actual export bytes', async () => {
    const fallback: PortableRuntimeBindingHint[] = [
      { nodeId: 'other-image-node', mediaKind: 'image', modelLabel: 'image-01', requiredCapabilities: ['image-generation'] },
      { nodeId: 'imported-image-node', mediaKind: 'image', modelLabel: 'Doubao-Seedream-5.0-pro', requiredCapabilities: ['image-generation'] },
    ]
    const getHints = vi.fn(async () => fallback)
    const f = await fixture(getHints), before = structuredClone(f.workflow)
    const collected = await f.collect()
    expect(getHints).toHaveBeenCalledOnce()
    expect(getHints).toHaveBeenCalledWith(f.workflow.id)
    expect(collected.bundle.manifest.runtimeBindingHints).toEqual([f.hint])
    const manifest = collected.entries.find(entry => entry.path === 'manifest.json')!
    if (manifest.source.kind !== 'bytes') throw Error('Expected manifest bytes')
    expect(JSON.parse(Buffer.from(manifest.source.bytes).toString('utf8')).runtimeBindingHints).toEqual([f.hint])
    expect(f.workflow).toEqual(before)
    expect(collected.bundle.canvas.nodes[0]!.data).toMatchObject({ modelConfigId: '', providerProfileId: '' })
  })
  it('exports the current configured upstream ahead of a previously imported model name', async () => {
    const f = await fixture(async () => [{ nodeId: 'imported-image-node', mediaKind: 'image', modelLabel: 'image-01', requiredCapabilities: ['image-generation'] }])
    f.node.data.modelConfigId = 'local-image-config'
    f.node.data.providerProfileId = 'local-profile'
    f.data.providerConfigurationV5 = { ...f.data.providerConfigurationV5!, mediaModelConfigs: [{
      id: 'local-image-config', providerConnectionId: 'local-connection', mediaKind: 'image', label: 'My alias',
      upstreamModel: 'doubao-seedream-5-0-pro-260628', adapterId: 'volcengine.ark-images', contractVersion: 1,
      capabilitySchemaId: 'capability.volcengine.ark-images.v1', capabilityValues: { textToImage: true, referenceImage: true }, enabled: true,
    }] }
    const defaults = structuredClone(f.data.providerConfigurationV5!.defaults)
    const collected = await f.collect()
    expect(collected.bundle.manifest.runtimeBindingHints).toEqual([f.hint])
    expect(JSON.stringify(collected.bundle)).not.toContain('local-image-config')
    expect(f.data.providerConfigurationV5!.defaults).toEqual(defaults)
  })
  it('still collects an unbound graph when the optional hint reader is absent', async () => {
    const f = await fixture()
    expect((await f.collect()).bundle.manifest.runtimeBindingHints).toEqual([{
      nodeId: f.node.id, mediaKind: 'image', requiredCapabilities: ['image-generation'],
    }])
  })
  it('keeps another node or mismatched media fallback from changing the exported name', async () => {
    const f = await fixture(async () => [
      { nodeId: 'other-image-node', mediaKind: 'image', modelLabel: 'image-01', requiredCapabilities: ['image-generation'] },
      { nodeId: 'imported-image-node', mediaKind: 'video', modelLabel: 'Doubao-Seedance-2.5', requiredCapabilities: ['video-edit'] },
    ])
    expect((await f.collect()).bundle.manifest.runtimeBindingHints[0]!.modelLabel).toBeUndefined()
  })
})

async function adoptedSoundFixture() {
  const verify = vi.fn<NonNullable<CanvasProjectCollectorDependencies['verifySequenceOriginal']>>()
  const fixtureData = await fixture(undefined, verify)
  const { root, managed, workflow } = fixtureData
  const sourcePath = join(root, 'adopted.wav')
  execFileSync(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:a', 'pcm_s16le', sourcePath], { windowsHide: true })
  const { content } = await managed.importFile(sourcePath)
  const splitter: WorkflowLocalMediaRecipeNode = { id: 'portable-split', type: 'local_media_recipe', position: { x: 0, y: 0 },
    data: { name: 'Separate AV', recipe: { kind: 'separate_av' } } }
  const source: EditSequenceSource = { nodeId: splitter.id, assetId: content.id, contentHash: content.sha256, durationMs: 1000,
    output: { port: 'separatedAudio', operationId: 'source-profile-recipe-operation' } }
  const timeline: WorkflowEditSequenceNode = { id: 'portable-sequence', type: 'edit_sequence', position: { x: 300, y: 0 },
    data: { name: 'Timeline', sequence: { id: 'timeline', revision: 4, tracks: [{ id: 'sound', kind: 'audio', clips: [
      { id: 'entry-a', source, startMs: 2000, inMs: 200, outMs: 900, muted: false },
      { id: 'entry-b', source, startMs: 4000, inMs: 200, outMs: 900, muted: false },
    ] }] } } }
  workflow.nodes = [splitter, timeline]
  workflow.edges = [{ id: 'split-sound', sourceNodeId: splitter.id, sourceHandle: 'separatedAudio', targetNodeId: timeline.id, targetHandle: 'sequenceAudio', order: 0 }]
  verify.mockResolvedValue(source)
  return { ...fixtureData, verify, source, timeline, content, sourcePath }
}

describe('portable Canvas adopted sequence originals', () => {
  it('packs one immutable object for repeated clips and remaps only the local source identity on repeated imports', async () => {
    const f = await adoptedSoundFixture()
    const collected = await f.collect()
    const { bundle, entries } = collected
    const path = `blobs/${f.source.assetId}`
    expect(entries.filter(entry => entry.path.startsWith('blobs/')).map(entry => entry.path)).toEqual([path])
    expect(bundle.inputs).toEqual([expect.objectContaining({ inputId: f.content.id, kind: 'transfer_original',
      content: expect.objectContaining({ kind: 'managed', contentId: f.content.id, sha256: f.content.sha256, mimeType: 'audio/wav' }),
    })])
    expect(f.verify).toHaveBeenCalledWith(f.workflow, f.source)
    const archive = { packageId: bundle.manifest.packageId, projectId: f.workflow.projectId, workflowId: f.workflow.id, nodeId: f.source.nodeId }
    const source = { ...f.source, archive }
    expect(f.timeline.data.sequence.tracks[0]!.clips[0]!.source).toEqual(f.source)
    const destination = join(f.root, 'portable.hoodproject')
    await writeProjectContainer({ destination, format: 'zip', entries, protectedDataDirectory: join(f.root, 'protected') })
    const staged = await stageProjectContainer(destination, join(f.root, 'inspect'))
    try {
      const validated = await validateStagedPortableProject(staged)
      expect(await readFile(staged.files.get(path)!.filePath)).toEqual(await readFile(f.sourcePath))
      expect(validated.canvas.nodes.find(node => node.type === 'edit_sequence')?.data.sequence.tracks[0]?.clips[0]?.source).toEqual(source)
      expect(() => validatePortableBundleRelationships({ ...validated, inputs: [] })).toThrow(
        expect.objectContaining({ code: 'project_sequence_original_missing' }),
      )
    } finally {
      await staged.dispose()
    }

    const target = join(f.root, 'fresh-profile')
    await mkdir(target)
    const store = new SqliteGenerationRepository(join(target, 'generation.sqlite'))
    close.push(() => store.close())
    const data = new VideoToolDataStore(join(target, 'data.json'))
    await data.transact(value => value)
    const managed = new ManagedContentStore(target, store)
    const repository = new WorkflowRepository({ dataDirectory: target, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
    const media = createMainCanvasLocalMedia({
      getVideoToolDataDir: () => target,
      getWorkbenchLibraryService: () => ({ managed, initialize: async () => undefined }),
      getGenerationStorageRuntime: () => ({ workbenchStore: store }),
    } as unknown as MainCoreRuntime, repository)
    close.push(() => media.dispose())
    const runtime = createWorkbenchProjectRuntime({
      dataDirectory: target, store, managed,
      readData: () => data.readStrict(), transactData: update => data.transact(update),
      getWorkflow: id => repository.getWorkflow(id), getProjection: id => store.readAtomicProjection(id),
      applyCommand: command => repository.applyCanvasCommand(command),
      verifySequenceOriginal: (workflow, original) => media.verifyFrozenOutput(workflow, original),
      inspectSequenceOriginal: (contentId, role) => media.resolveManagedArtifact(contentId, role),
      documents: {} as VideoDocumentService, annotations: {} as VideoAnnotationService,
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [destination] }), showSaveDialog: vi.fn() },
    })
    close.push(() => runtime.dispose())
    const importedSourceIds = new Set([f.source.nodeId])
    const retentionKeys = new Set<string>()
    for (const operationId of ['first-import', 'second-import']) {
      await runtime.transfers.inspect({ operationId, format: 'zip' })
      const published = await runtime.transfers.publish({ operationId })
      const workflow = await repository.getWorkflow(published.workflow.id)
      const splitter = workflow.nodes.find(node => node.type === 'local_media_recipe')!
      const timeline = workflow.nodes.find(node => node.type === 'edit_sequence')!
      const remapped = { ...source, nodeId: splitter.id }
      const clips = timeline.data.sequence.tracks[0]!.clips
      expect(clips.map(clip => clip.source)).toEqual([remapped, remapped])
      expect(clips.map(({ startMs, inMs, outMs }) => ({ startMs, inMs, outMs })))
        .toEqual([{ startMs: 2000, inMs: 200, outMs: 900 }, { startMs: 4000, inMs: 200, outMs: 900 }])
      importedSourceIds.add(splitter.id)
      const retention = archivedSequenceOriginalRoot(workflow, remapped)
      retentionKeys.add(retention.referenceId)
      expect(await store.workbench({ type: 'getManagedRoot', input: retention })).toMatchObject({ id: source.assetId, sha256: source.contentHash })
      expect(await media.getSequenceOutput({ workflowId: workflow.id, nodeId: splitter.id }, async () => undefined)).toBeUndefined()
      const replay = await runtime.transfers.publish({ operationId })
      expect(replay.workspaceItemId).toBe(published.workspaceItemId)

      const reexport = await runtime.collector.collect({ workspaceItemId: published.workspaceItemId,
        expectedRevision: workflow.revision, operationId: `reexport-${operationId}` })
      const reexportedClip = reexport.bundle.canvas.nodes.find(node => node.type === 'edit_sequence')?.data.sequence.tracks[0]?.clips[0]
      expect(reexport.bundle.manifest.packageId).not.toBe(archive.packageId)
      expect(reexportedClip?.source).toEqual(remapped)
      expect(reexport.entries.filter(entry => entry.path.startsWith('blobs/')).map(entry => entry.path)).toEqual([path])
    }
    expect(importedSourceIds.size).toBe(3)
    expect(retentionKeys.size).toBe(2)
  }, 30000)

  it.each(['missing', 'corrupt'] as const)('rejects a %s adopted original during export and during staged import', async (damage) => {
    const f = await adoptedSoundFixture()
    const collected = await f.collect()
    const destination = join(f.root, 'portable-folder')
    await writeProjectContainer({ destination, format: 'folder', entries: collected.entries, protectedDataDirectory: join(f.root, 'protected') })
    const object = join(destination, 'blobs', f.content.id)
    const managed = await f.managed.resolve(f.content.id)
    if (damage === 'missing') {
      await rm(object)
      await rm(managed.filePath)
    } else {
      const bytes = await readFile(object)
      bytes[bytes.length - 1] = bytes.at(-1)! ^ 0xff
      await writeFile(object, bytes)
      await writeFile(managed.filePath, bytes)
    }
    const staged = await stageProjectContainer(destination, join(f.root, 'inspect'))
    try {
      await expect(validateStagedPortableProject(staged)).rejects.toMatchObject({ code: 'project_file_integrity_failed' })
    } finally {
      await staged.dispose()
    }
    // The receipt verifier still reports the exact source. Export must inspect the managed object itself.
    await expect(f.collect()).rejects.toMatchObject({ code: 'project_sequence_original_missing' })
  })
})
