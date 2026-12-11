import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, reduceCanvasOperations, sanitizeLocalMediaRecipe, sanitizeWorkflowDocument, type EditSequence, type EditSequenceSource, type WorkflowDocument, type WorkflowEditSequenceNode, type WorkflowLocalMediaRecipeNode } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import type { CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { createMainCanvasLocalMedia } from '../bootstrap/MainCanvasLocalMedia'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { archivedSequenceOriginalRoot } from '../workbench/projects/PortableSequenceOriginals'
import { VideoToolDataStore } from '../videoToolDataStore'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { CanvasLocalMediaService } from './CanvasLocalMediaService'
import { parseCanvasLocalMediaCommand } from './registerCanvasLocalMediaIpc'

const authorize = async () => undefined
const actor = 'human-test'
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

it('publishes the frozen old version, keeps the original, and resolves a restarted receipt without redispatch', async () => {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const dataDirectory = await mkdtemp(join(tmp, 'timeline-media-service-'))
  const filePath = join(dataDirectory, 'original.mp4')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x48:r=24:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', filePath], { windowsHide: true })
  const contentHash = hash(await readFile(filePath)), source = { nodeId: 'original', assetId: 'asset-1', contentHash, durationMs: 1000 }
  const node: WorkflowEditSequenceNode = { id: 'timeline', type: 'edit_sequence', position: { x: 0, y: 0 }, data: { name: 'Frozen',
    sequence: { id: 'sequence', revision: 1, tracks: [{ id: 'picture', kind: 'video', clips: [{ id: 'clip', source,
      startMs: 0, inMs: 0, outMs: 1000, muted: false }] }] } } }
  let workflow = { ...createCanvasPrimaryWorkflow('local-render'), nodes: [node], edges: [{ id: 'edge', sourceNodeId: source.nodeId,
    sourceHandle: 'video' as const, targetNodeId: node.id, targetHandle: 'sequenceMedia' as const, order: 0 }] }
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const resolveOriginal = vi.fn(async () => { await gate; return { ...source, filePath } })
  const retainOriginals = vi.fn(async () => undefined)
  const deps = { dataDirectory, readWorkflow: async () => workflow, resolveOriginal,
    importOriginal: async ({ filePath }: { filePath: string }) => ({ contentId: `${hash(await readFile(filePath))}.mp4` }), retainOriginals }
  const service = new CanvasLocalMediaService(deps)
  const request: CanvasLocalMediaRequest = { workflowId: workflow.id, operationId: 'render-original', nodeId: node.id,
    expectedGraphRevision: 0, action: { kind: 'render_sequence', expectedSequenceRevision: 1, width: 64, height: 48,
      frameRate: { numerator: 24, denominator: 1 } } }
  try {
    expect(await service.hasOperationIdentity(request)).toBe(false)
    expect(await service.start(request, actor, authorize)).toMatchObject({ state: 'running', sequenceRevision: 1, current: true })
    expect(await service.hasOperationIdentity(request)).toBe(true)
    expect(await service.get(request, 'other-actor', authorize)).toBeUndefined()
    const restarted = new CanvasLocalMediaService(deps)
    expect(await restarted.hasOperationIdentity(request)).toBe(true)
    expect(await restarted.start(request, actor, authorize)).toMatchObject({ state: 'unknown', errorCode: 'local_media_interrupted' })
    await expect(restarted.start({ ...request, nodeId: 'tampered' }, actor, authorize)).rejects.toThrow('local_media_identity_conflict')
    workflow = { ...workflow, revision: 1, nodes: [{ ...node, data: { ...node.data, sequence: { ...node.data.sequence, revision: 2 } } }] }
    release()
    await vi.waitFor(async () => expect(await service.get(request, actor, authorize)).toMatchObject({
      state: 'succeeded', sequenceRevision: 1, current: false, durationMs: 1000,
      artifacts: [{ role: 'video', contentId: expect.stringMatching(/^[a-f0-9]{64}\.mp4$/u), previewUrl: expect.stringContaining('hoodmagic-media://workbench/') }],
    }), { timeout: 10000, interval: 25 })
    expect(await restarted.get(request, actor, authorize)).toMatchObject({ state: 'succeeded', current: false })
    expect(resolveOriginal).toHaveBeenCalledTimes(1)
    expect(retainOriginals).toHaveBeenCalledTimes(1)
    expect(hash(await readFile(filePath))).toBe(contentHash)
  } finally { release(); await service.dispose() }
}, 20000)

it('does not accept Renderer-supplied paths, originals, or graph authority as media parameters', () => {
  const base = { workflowId: 'workflow', nodeId: 'video', operationId: 'extract', expectedGraphRevision: 0 }
  expect(parseCanvasLocalMediaCommand({ ...base, action: { kind: 'extract_frame', frame: { mode: 'at', atMs: 1200 } } })).toEqual({
    ...base, action: { kind: 'extract_frame', frame: { mode: 'at', atMs: 1200 } },
  })
  for (const action of [{ kind: 'separate_av', path: 'C:/wrong.mp4' }, { kind: 'extract_frame', frame: { mode: 'first', atMs: 500 } },
    { kind: 'crop_resize', width: -2, height: 36 }, { kind: 'run_recipe', nodeId: 'other' }])
    expect(() => parseCanvasLocalMediaCommand({ ...base, action })).toThrow('local_media_request_invalid')
})

it('runs saved connected recipe parameters and records a stale result after rebinding without repeating the job', async () => {
  const tempDirectory = resolve('../../tmp')
  await mkdir(tempDirectory, { recursive: true })
  const dataDirectory = await mkdtemp(join(tempDirectory, 'local-media-recipe-'))
  const filePath = join(dataDirectory, 'original.mp4')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=green:s=64x48:r=25:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', filePath], { windowsHide: true })
  const contentHash = hash(await readFile(filePath))
  const input: WorkflowDocument['nodes'][number] = { id: 'source', type: 'video_asset', position: { x: 0, y: 0 }, data: {
    assetId: 'original', assetUrl: 'hoodmagic-media://artifact/original', name: 'Original', status: 'Active', namespace: 'hoodmagic',
  } }
  const recipe: WorkflowLocalMediaRecipeNode = { id: 'recipe', type: 'local_media_recipe', position: { x: 300, y: 0 }, data: {
    name: 'Frame at 400 ms', recipe: { kind: 'extract_frame', frame: { mode: 'at', atMs: 400 } },
  } }
  const link: WorkflowDocument['edges'][number] = { id: 'input', sourceNodeId: input.id, sourceHandle: 'video', targetNodeId: recipe.id, targetHandle: 'localMedia', order: 0 }
  const draft = { ...createCanvasPrimaryWorkflow('local-recipe'), nodes: [input] }
  const invalid = reduceCanvasOperations(draft, [{ type: 'add_nodes', nodes: [recipe] },
    { type: 'connect_edges', edges: [{ ...link, sourceHandle: 'image' }] }]).workflow
  expect(sanitizeWorkflowDocument(invalid)).toBeUndefined()
  expect(sanitizeWorkflowDocument(invalid, { archive: true })).toBeUndefined()
  let workflow = reduceCanvasOperations(draft, [{ type: 'add_nodes', nodes: [recipe] }, { type: 'connect_edges', edges: [link] }]).workflow
  expect(sanitizeWorkflowDocument(workflow)).toMatchObject({ nodes: expect.arrayContaining([recipe]), edges: [expect.objectContaining(link)] })
  const deps = { dataDirectory, readWorkflow: async () => workflow,
    resolveOriginal: vi.fn(async () => ({ nodeId: input.id, assetId: input.data.assetId, contentHash, durationMs: 1000, filePath })),
    importOriginal: vi.fn(async (file: { filePath: string }) => ({ contentId: `${hash(await readFile(file.filePath))}.png` })) }
  const service = new CanvasLocalMediaService(deps)
  const command = parseCanvasLocalMediaCommand({ workflowId: workflow.id, operationId: 'run-recipe', nodeId: recipe.id,
    expectedGraphRevision: workflow.revision, action: { kind: 'run_recipe' } })
  try {
    await expect(service.start({ ...command, expectedGraphRevision: workflow.revision + 1 }, actor, authorize)).rejects.toThrow('graph_revision_conflict')
    expect(await service.start(command, actor, authorize)).toMatchObject({ nodeId: recipe.id, state: 'running', current: true })
    await vi.waitFor(async () => expect(await service.get(command, actor, authorize)).toMatchObject({ state: 'succeeded', timestampMs: 400,
      artifacts: [{ role: 'image', contentId: expect.stringMatching(/\.png$/u) }] }), { timeout: 10000, interval: 25 })
    const full = { ...command, operationId: 'managed-space-exhausted' }
    deps.importOriginal.mockRejectedValueOnce(Object.assign(new Error('simulated managed publication failure'), { code: 'ENOSPC' }))
    await service.start(full, actor, authorize)
    await vi.waitFor(async () => expect(await service.get(full, actor, authorize)).toMatchObject({
      state: 'failed', errorCode: 'storage_full',
    }), { timeout: 10000, interval: 25 })
    expect((await service.get(full, actor, authorize))?.artifacts).toBeUndefined()
    workflow = { ...workflow, revision: workflow.revision + 1, edges: [] }
    const restarted = new CanvasLocalMediaService(deps)
    expect(await restarted.get(command, actor, authorize)).toMatchObject({ state: 'succeeded', current: false, timestampMs: 400 })
    expect(await restarted.start(command, actor, authorize)).toMatchObject({ state: 'succeeded', current: false })
    await expect(restarted.start({ ...command, expectedGraphRevision: workflow.revision, operationId: 'new-recipe' }, actor, authorize))
      .rejects.toThrow('local_media_source_invalid')
    expect(deps.importOriginal).toHaveBeenCalledTimes(2)
    expect(hash(await readFile(filePath))).toBe(contentHash)
  } finally { await service.dispose() }
}, 20000)


it('validates the saved audio ordinal without accepting locators or unrelated settings', () => {
  expect(sanitizeLocalMediaRecipe({ kind: 'separate_av' })).toEqual({ kind: 'separate_av' })
  expect(sanitizeLocalMediaRecipe({ kind: 'separate_av', audioStreamIndex: 0 })).toEqual({ kind: 'separate_av', audioStreamIndex: 0 })
  expect(sanitizeLocalMediaRecipe({ kind: 'separate_av', audioStreamIndex: 2 })).toEqual({ kind: 'separate_av', audioStreamIndex: 2 })
  for (const audioStreamIndex of [-1, 0.5, '1', null, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(sanitizeLocalMediaRecipe({ kind: 'separate_av', audioStreamIndex })).toBeUndefined()
  expect(sanitizeLocalMediaRecipe({ kind: 'separate_av', audioStreamIndex: 1, path: 'C:/outside.mov' })).toBeUndefined()
})

it('uses the saved audio selection in the existing recipe journal and accepts an internal run name', async () => {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const dataDirectory = await mkdtemp(join(tmp, 'timeline-separation-recipe-'))
  const filePath = join(dataDirectory, 'original.mp4')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=red:s=64x48:r=24:d=1', '-f', 'lavfi', '-i', 'sine=440:d=1',
    '-c:v', 'libx264', '-c:a', 'aac', filePath], { windowsHide: true })
  const contentHash = hash(await readFile(filePath))
  const source: WorkflowDocument['nodes'][number] = { id: 'original', type: 'video_asset', position: { x: 0, y: 0 },
    data: { assetId: 'asset-1', assetUrl: 'hoodmagic-media://artifact/asset-1', name: 'Original', status: 'Active', namespace: 'hoodmagic' } }
  const recipe: WorkflowLocalMediaRecipeNode = { id: 'split', type: 'local_media_recipe', position: { x: 300, y: 0 },
    data: { name: 'Split', recipe: { kind: 'separate_av', audioStreamIndex: 1 } } }
  const workflow: WorkflowDocument = { ...createCanvasPrimaryWorkflow('local-split'), nodes: [source, recipe],
    edges: [{ id: 'source-split', sourceNodeId: source.id, sourceHandle: 'video', targetNodeId: recipe.id, targetHandle: 'localMedia', order: 0 }] }
  const service = new CanvasLocalMediaService({ dataDirectory, readWorkflow: async () => workflow,
    resolveOriginal: async () => ({ filePath, contentHash, nodeId: source.id, assetId: source.data.assetId }),
    importOriginal: async file => {
      expect(await inspectVideoInputFile(file.filePath, 'Video')).toMatchObject({ hasAudio: false })
      return { contentId: `${hash(await readFile(file.filePath))}.mp4` }
    },
  })
  const request: CanvasLocalMediaRequest = { workflowId: workflow.id, nodeId: recipe.id, operationId: 'split', expectedGraphRevision: workflow.revision,
    action: { kind: 'run_recipe', name: 'Sole journal owner is the router' } }
  try {
    expect(await service.start(request, actor, authorize)).toMatchObject({ state: 'running', nodeId: recipe.id })
    await vi.waitFor(async () => expect(await service.get(request, actor, authorize)).toMatchObject({ state: 'succeeded', audioStatus: 'no_track',
      artifacts: [{ role: 'video' }] }), { timeout: 10000, interval: 25 })
    expect(await service.getSequenceOutput(request, authorize)).toMatchObject({ operationId: request.operationId, current: true, state: 'succeeded' })
    await expect(service.resolveSequenceOutput(workflow, recipe.id, { port: 'separatedAudio', operationId: request.operationId }, true))
      .rejects.toThrow('sequence_output_no_audio_track')
    await expect(service.resolveSequenceOutput(workflow, 'not-split', { port: 'silentVideo', operationId: request.operationId }, true))
      .rejects.toThrow('sequence_output_operation_unavailable')
    const stale = { ...workflow, nodes: [source, { ...recipe, data: { ...recipe.data, recipe: { kind: 'separate_av' as const, audioStreamIndex: 0 } } }] }
    await expect(service.resolveSequenceOutput(stale, recipe.id, { port: 'silentVideo', operationId: request.operationId }, true))
      .rejects.toThrow('sequence_output_stale')
  } finally { await service.dispose() }
}, 20000)

it('resolves exact managed silent video and audio, projects prepared inputs privately, and saves named results independently', async () => {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const dataDirectory = await mkdtemp(join(tmp, 'timeline-prepared-media-'))
  const db = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  const managed = new ManagedContentStore(dataDirectory, db)
  const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
  const file = join(dataDirectory, 'source.mp4'), videoFile = join(dataDirectory, 'silent.mp4'), audioFile = join(dataDirectory, 'tone.wav')
  const ffmpeg = (args: string[]) => execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true })
  const request: CanvasLocalMediaRequest & { action: Extract<CanvasLocalMediaRequest['action'], { kind: 'render_sequence' }> } = {
    workflowId: 'prepared-workflow', nodeId: 'timeline', operationId: 'render-prepared', expectedGraphRevision: 0,
    action: { kind: 'render_sequence', expectedSequenceRevision: 1, width: 64, height: 48, frameRate: { numerator: 24, denominator: 1 } },
  }
  const oldSource = { nodeId: 'old-source', assetId: 'old-asset', contentHash: 'a'.repeat(64), durationMs: 1000 }
  const sequenceNode: WorkflowEditSequenceNode = { id: request.nodeId, type: 'edit_sequence', position: { x: 0, y: 0 }, data: { name: 'Real timeline',
    sequence: { id: 'real-sequence', revision: 1, tracks: [{ id: 'old-track', kind: 'video',
      clips: [{ id: 'old-clip', source: oldSource, startMs: 0, inMs: 0, outMs: 1000, muted: false }] }] } } }
  const legacyEdge: WorkflowDocument['edges'][number] = { id: 'old-picture', sourceNodeId: oldSource.nodeId, sourceHandle: 'video',
    targetNodeId: request.nodeId, targetHandle: 'sequenceMedia', order: 0 }
  const splitter: WorkflowLocalMediaRecipeNode = { id: 'splitter', type: 'local_media_recipe', position: { x: 0, y: 0 },
    data: { name: 'Separate', recipe: { kind: 'separate_av' } } }
  const output: WorkflowLocalMediaRecipeNode = { id: 'output', type: 'local_media_recipe', position: { x: 0, y: 0 },
    data: { name: 'Render', recipe: { kind: 'render_sequence', width: 64, height: 48, frameRate: { numerator: 24, denominator: 1 } } } }
  const workflow: WorkflowDocument = { ...createCanvasPrimaryWorkflow(request.workflowId), nodes: [sequenceNode, splitter, output], edges: [legacyEdge,
    { id: 'symbolic-picture', sourceNodeId: splitter.id, sourceHandle: 'silentVideo', targetNodeId: request.nodeId, targetHandle: 'sequencePicture', order: 0 },
    { id: 'render-input', sourceNodeId: sequenceNode.id, sourceHandle: 'sequence', targetNodeId: output.id, targetHandle: 'localMedia', order: 0 }] }
  const getVideoToolDataStore = vi.fn(() => dataStore)
  const core = { getVideoToolDataDir: () => dataDirectory, getVideoToolDataStore,
    getWorkbenchLibraryService: () => ({ managed, initialize: async () => undefined }),
    getGenerationStorageRuntime: () => ({ workbenchStore: db }),
  } as unknown as MainCoreRuntime
  const repository = { getWorkflow: async () => workflow }
  const service = createMainCanvasLocalMedia(core, repository)
  const restarted = createMainCanvasLocalMedia(core, repository)
  try {
    await dataStore.transact(data => data)
    ffmpeg(['-f', 'lavfi', '-i', 'color=green:s=64x48:r=24', '-f', 'lavfi', '-i', 'sine=880:d=1',
      '-frames:v', '13', '-c:v', 'libx264', '-c:a', 'aac', file])
    ffmpeg(['-i', file, '-an', '-c:v', 'copy', videoFile])
    ffmpeg(['-f', 'lavfi', '-i', 'sine=880:r=48000:d=1', '-c:a', 'pcm_s24le', audioFile])
    const { content: video } = await managed.importFile(videoFile)
    const { content: audio } = await managed.importFile(audioFile)
    const { content: muxed } = await managed.importFile(file)
    const original = structuredClone(workflow)
    await expect(service.start(request, actor, authorize)).rejects.toThrow('workflow_av_named_output_required')
    await expect(service.start({ ...request, nodeId: output.id, operationId: 'bypass-recipe', action: { kind: 'run_recipe' } }, actor, authorize))
      .rejects.toThrow('workflow_av_named_output_required')
    expect(await service.get(request, actor, authorize)).toBeUndefined()
    const facts = await service.resolveManagedArtifact(video.id, 'video')
    expect(facts).toEqual({ contentHash: video.sha256, durationMs: 541 })
    const audioFacts = await service.resolveManagedArtifact(audio.id, 'audio')
    expect(audioFacts).toEqual({ contentHash: audio.sha256, durationMs: 1000 })
    for (const [id, role] of [[muxed.id, 'video'], [video.id, 'audio'], [audio.id, 'video'], [file, 'video'], [`${'b'.repeat(64)}.wav`, 'audio']] as const)
      await expect(service.resolveManagedArtifact(id, role)).rejects.toMatchObject({ code: 'local_media_artifact_unavailable' })
    const sequence: EditSequence = { id: sequenceNode.data.sequence.id, revision: 1, tracks: [
      { id: 'prepared-picture', kind: 'video', clips: [{ id: 'picture', startMs: 0, inMs: 0, outMs: 541, muted: true,
        source: { nodeId: 'private-video', assetId: video.id, ...facts } }] },
      { id: 'prepared-sound', kind: 'audio', clips: [{ id: 'sound', startMs: 0, inMs: 0, outMs: 541, muted: false,
        source: { nodeId: 'private-audio', assetId: audio.id, ...audioFacts } }] },
    ] }
    const artifacts = [{ nodeId: 'private-video', role: 'video', contentId: video.id }, { nodeId: 'private-audio', role: 'audio', contentId: audio.id }] as const
    const plan = { sequence, artifacts }
    await expect(service.renderPrepared(request, actor, authorize, { ...plan, sequence: { ...sequence, id: 'wrong-target' } }))
      .rejects.toThrow('sequence_revision_conflict')
    expect(await service.renderPrepared(request, actor, authorize, plan)).toMatchObject({ state: 'running', nodeId: sequenceNode.id, current: true })
    await vi.waitFor(async () => expect(await service.get(request, actor, authorize)).toMatchObject({ state: 'succeeded', durationMs: 541,
      artifacts: [{ role: 'video' }] }), { timeout: 10000, interval: 25 })
    const result = (await service.get(request, actor, authorize))!.artifacts![0]!
    const rendered = await managed.resolve(result.contentId)
    expect(await inspectVideoInputFile(rendered.filePath, 'Video')).toMatchObject({ hasAudio: true, frameCount: 13 })
    expect(getVideoToolDataStore).not.toHaveBeenCalled()
    expect(workflow).toEqual(original)
    expect(await restarted.renderPrepared(request, actor, authorize, { ...plan, artifacts: [...artifacts].reverse() })).toMatchObject({ state: 'succeeded', current: true })
    await expect(restarted.renderPrepared(request, actor, authorize, { ...plan, artifacts: [{ ...artifacts[0], contentId: muxed.id }, artifacts[1]] }))
      .rejects.toThrow('local_media_identity_conflict')
    const unnamed = await service.saveOriginal(request, 'video', actor, authorize)
    const namedA = await service.saveOriginal(request, 'video', actor, authorize, 'First film')
    const namedB = await service.saveOriginal(request, 'video', actor, authorize, 'Second film')
    expect(unnamed.assetId).toBe(`local-derived-${hash(Buffer.from(result.contentId))}`)
    expect(namedA.assetId).toBe(`local-derived-${hash(Buffer.from(JSON.stringify([result.contentId, 'First film'])))}`)
    expect((await dataStore.readStrict()).assetCache.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: unnamed.assetId, name: rendered.content.originalName }),
      expect.objectContaining({ id: namedA.assetId, name: 'First film' }),
      expect.objectContaining({ id: namedB.assetId, name: 'Second film' }),
    ]))
    const sound = await managed.resolve(audio.id)
    const corrupt = await readFile(sound.filePath)
    corrupt[corrupt.length - 1] = corrupt.at(-1)! ^ 0xff
    await writeFile(sound.filePath, corrupt)
    await utimes(sound.filePath, new Date(0), new Date(0))
    await expect(service.resolveManagedArtifact(audio.id, 'audio')).rejects.toMatchObject({ code: 'local_media_artifact_unavailable' })
    const corruptRun = { ...request, operationId: 'corrupt-prepared' }
    await service.renderPrepared(corruptRun, actor, authorize, plan)
    await vi.waitFor(async () => expect(await service.get(corruptRun, actor, authorize)).toMatchObject({ state: 'failed',
      errorCode: 'local_media_artifact_unavailable' }), { timeout: 10000, interval: 25 })
  } finally { await service.dispose(); await restarted.dispose(); await db.close() }
}, 30000)

it('allows an exact imported grant without a local receipt and fails closed for live, foreign, corrupt, and missing sources', async () => {
  const parent = resolve('../../tmp')
  await mkdir(parent, { recursive: true })
  const dataDirectory = await mkdtemp(join(parent, 'timeline-archived-original-'))
  const db = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  const managed = new ManagedContentStore(dataDirectory, db)
  const base = createCanvasPrimaryWorkflow('imported-canvas')
  const splitter: WorkflowLocalMediaRecipeNode = { id: 'imported-split', type: 'local_media_recipe', position: { x: 0, y: 0 },
    data: { name: 'Split', recipe: { kind: 'separate_av' } } }
  const core = {
    getVideoToolDataDir: () => dataDirectory,
    getWorkbenchLibraryService: () => ({ managed, initialize: async () => undefined }),
    getGenerationStorageRuntime: () => ({ workbenchStore: db }),
  } as unknown as MainCoreRuntime
  let workflow: WorkflowDocument = base
  const service = createMainCanvasLocalMedia(core, { getWorkflow: async () => workflow })
  function bind(source: EditSequenceSource) {
    const timeline: WorkflowEditSequenceNode = { id: 'timeline', type: 'edit_sequence', position: { x: 300, y: 0 },
      data: { name: 'Imported timeline', sequence: { id: 'sequence', revision: workflow.revision + 1, tracks: [
        { id: 'picture', kind: 'video', clips: [{ id: 'clip', source, startMs: 0, inMs: 100, outMs: 900, muted: true }] },
      ] } } }
    workflow = { ...base, revision: workflow.revision + 1, nodes: [splitter, timeline], edges: [] }
  }
  function playback() {
    return service.getSequencePlayback({ workflowId: workflow.id, sequenceNodeId: 'timeline',
      expectedGraphRevision: workflow.revision, expectedSequenceRevision: workflow.revision }, authorize)
  }
  async function render(operationId: string, expected: { state: 'succeeded' } | { state: 'failed'; errorCode: string }) {
    const request: CanvasLocalMediaRequest = { workflowId: workflow.id, nodeId: 'timeline', operationId,
      expectedGraphRevision: workflow.revision, action: { kind: 'render_sequence', expectedSequenceRevision: workflow.revision,
        width: 64, height: 48, frameRate: { numerator: 24, denominator: 1 } } }
    const before = structuredClone(workflow)
    expect(await service.start(request, actor, authorize)).toMatchObject({ state: 'running' })
    await vi.waitFor(async () => expect(await service.get(request, actor, authorize)).toMatchObject(expected), { timeout: 10000, interval: 25 })
    expect(workflow).toEqual(before)
    return (await service.get(request, actor, authorize))!
  }
  try {
    const originalPath = join(dataDirectory, 'archive-picture.mp4')
    execFileSync(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x48:r=24:d=1',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', originalPath], { windowsHide: true })
    const { content } = await managed.importFile(originalPath)
    const liveSource: EditSequenceSource = { nodeId: splitter.id, assetId: content.id,
      ...await service.resolveManagedArtifact(content.id, 'video'),
      output: { port: 'silentVideo', operationId: 'source-profile-operation' } }
    const archivedSource = { ...liveSource, archive: { packageId: 'package', projectId: 'source-project',
      workflowId: 'source-workflow', nodeId: 'source-split' } }
    const localReceipt = { workflowId: workflow.id, operationId: liveSource.output!.operationId }
    bind(archivedSource)
    await expect(service.verifyFrozenOutput(workflow, archivedSource)).rejects.toMatchObject({ code: 'sequence_archive_original_unavailable' })
    expect(await playback()).toEqual({ sources: [] })
    await db.workbench({ type: 'retainContentRoot', input: { ...archivedSequenceOriginalRoot(workflow, archivedSource), contentId: content.id } })
    expect(await service.get(localReceipt, actor, authorize)).toBeUndefined()
    expect(await playback()).toEqual({ sources: [{ clipId: 'clip', url: `hoodmagic-media://workbench/${content.id}` }] })
    expect((await render('import-render', { state: 'succeeded' })).artifacts).toEqual([expect.objectContaining({ role: 'video' })])

    bind(liveSource)
    expect(await playback()).toEqual({ sources: [] })
    expect((await render('no-receipt-render', { state: 'failed', errorCode: 'sequence_output_operation_unavailable' })).artifacts ?? []).toEqual([])

    const foreignSource = { ...archivedSource, archive: { ...archivedSource.archive, packageId: 'unrelated-package' } }
    bind(foreignSource)
    expect(await playback()).toEqual({ sources: [] })
    expect((await render('foreign-origin-render', { state: 'failed', errorCode: 'sequence_archive_original_unavailable' })).artifacts ?? []).toEqual([])

    bind(archivedSource)
    const { filePath } = await managed.resolve(content.id)
    const corrupt = await readFile(filePath)
    corrupt[corrupt.length - 1] = corrupt.at(-1)! ^ 0xff
    await writeFile(filePath, corrupt)
    await utimes(filePath, new Date(0), new Date(0))
    expect(await playback()).toEqual({ sources: [] })
    expect((await render('corrupt-render', { state: 'failed', errorCode: 'local_media_artifact_unavailable' })).artifacts ?? []).toEqual([])

    await rm(filePath)
    expect(await playback()).toEqual({ sources: [] })
    expect((await render('missing-render', { state: 'failed', errorCode: 'local_media_artifact_unavailable' })).artifacts ?? []).toEqual([])
    expect(await service.get(localReceipt, actor, authorize)).toBeUndefined()
    expect(await service.getSequenceOutput({ workflowId: workflow.id, nodeId: splitter.id }, authorize)).toBeUndefined()
  } finally {
    await service.dispose()
    await db.close()
  }
}, 30000)
