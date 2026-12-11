import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { compileCanvasGraphGenerationInput, createPrimaryWorkflow, validateWorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatResultSourceResolver } from './ChatResultSourceResolver'
import type { ChatResultOriginal, ChatResultSourceResolverDependencies } from './ChatResultTransferContracts'
import { createAcceptedVideoTaskRecipe } from '../../videoTaskAcceptedRecipe'

const directories: string[] = []
const temporaryRoot = resolve(process.cwd(), '../../tmp/chat-result-resolver')
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    if (!resolve(directory).startsWith(temporaryRoot + sep)) throw new Error('Unsafe fixture cleanup path')
    await rm(directory, { recursive: true, force: true })
  }
})
const fixture = async () => {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'case-'))
  directories.push(directory)
  const original = async (name: string, mimeType: string, body = name): Promise<ChatResultOriginal> => {
    const filePath = join(directory, name), bytes = Buffer.from(body)
    await writeFile(filePath, bytes)
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    return { filePath, contentHash, contentIdentity: `sha256:${contentHash}`, mimeType, sizeBytes: bytes.length, metadata: {} }
  }
  const files = await Promise.all([0, 1, 2, 3].map(index => original(`image-${index}.png`, 'image/png')))
  const imageTask: ImageTask = { id: 'image-task', type: 'image_generation', status: 'succeeded',
    createdAt: '2026-09-01T01:00:00Z', updatedAt: '2026-09-01T01:01:00Z',
    request: { origin: { kind: 'chat', workspaceItemId: 'chat-A' }, prompt: 'full prompt\n' + '细节'.repeat(1_000),
      providerProfileId: 'retired-profile', modelConfigId: 'retired-model', upstreamModelSnapshot: 'original-model',
      configurationFingerprint: 'a'.repeat(64), size: '1024x1536', quality: 'high', outputFormat: 'png', count: 4 },
    result: { artifactIds: files.map((_, index) => `image-artifact-${index}`) } }
  const artifacts: ImageArtifact[] = files.map((file, index) => ({
    ...file, id: `image-artifact-${index}`, taskId: imageTask.id, outputId: `output-${index}`, outputIndex: index,
    fileUrl: pathToFileURL(file.filePath).toString(), mimeType: 'image/png', promotions: [],
    source: 'provider_base64', width: 20 + index, height: 30 + index, createdAt: '2026-09-01T01:01:00Z',
  }))
  const videoOriginal = await original('video.mp4', 'video/mp4')
  const videoTask: VideoTask = { id: 'video-task', conversationId: 'chat-A', origin: { kind: 'quick_generate', conversationId: 'chat-A' },
    provider: 'volcengine', status: 'succeeded', model: 'display-model-NOT-recipe', prompt: 'display prompt NOT recipe',
    createdAt: '2026-09-02T00:00:00Z', updatedAt: '2026-09-02T00:01:00Z', localFilePath: videoOriginal.filePath, outputDurationSeconds: 12,
    request: { modelConfigId: 'retired-video-model', provider: 'volcengine', model: 'original-video-model', conversationId: 'chat-A',
      prompt: 'historical request', mode: 'text_only', content: [{ type: 'text', text: 'historical request' }],
      resolution: '1080p', ratio: '9:16', duration: -1, seed: 0, generateAudio: false, watermark: false, returnLastFrame: false, tools: [] },
  }
  const audioOriginal = await original('audio.wav', 'audio/wav')
  const run: GenerationRun = { id: 'run-A', workflowId: 'chat-scope', nodeId: 'message-A',
    owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'message-A' }, commandId: 'accepted-A',
    commandFingerprint: 'a'.repeat(64), status: 'succeeded', mediaKind: 'audio', revision: 3, submissionSequence: 1,
    submittedBy: 'user', expectedNodeRevision: 7, artifactIds: ['audio-A'], acceptedAt: '2026-09-03T00:00:00Z', updatedAt: '2026-09-03T00:01:00Z',
    inputSnapshot: { version: 4, prompt: 'old A prompt', creation: { intent: 'music', lyrics: '[Verse]\nOLD A LYRICS', instrumental: false, musicInputMode: 'lyrics' },
      parameterState: { schemaId: 'old_schema', values: { voiceId: 'bound-old-voice', speed: 0, enabled: false, seed: -1, style: '' } }, references: [] },
    configurationSnapshot: { modelConfigId: 'removed-audio-model', parameterState: { schemaId: 'newer-schema-not-used', values: { voiceId: 'WRONG' } } },
  }
  const audioArtifact: GenerationArtifact = { id: 'audio-A', runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'audio',
    role: 'output', outputIndex: 0, isPrimary: true, availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-media://audio/audio-A' },
    contentIdentity: audioOriginal.contentIdentity, metadata: { mimeType: audioOriginal.mimeType, sizeBytes: audioOriginal.sizeBytes }, createdAt: '2026-09-03T00:01:00Z' }
  const data = { workspaceItems: [{ id: 'chat-A', kind: 'chat', taskIds: [] }, { id: 'chat-B', kind: 'chat', taskIds: [] }, { id: 'canvas-A', kind: 'canvas' }],
    imageTasks: [imageTask], imageArtifacts: artifacts, tasks: [videoTask],
    settings: { defaultModel: 'WRONG DEFAULT' }, assetCache: { items: [] },
  } as unknown as VideoToolData
  const readers = {
    readData: vi.fn(async () => data), getRun: vi.fn(async () => run), getArtifacts: vi.fn(async () => [audioArtifact]),
    readAudioOutput: vi.fn<ChatResultSourceResolverDependencies['readAudioOutput']>(async () => ({ run, artifact: audioArtifact })),
    readImageOriginal: vi.fn(async (artifact: ImageArtifact) => files[artifact.outputIndex]),
    readVideoOriginal: vi.fn(async () => videoOriginal), readGenerationOriginal: vi.fn(async () => audioOriginal),
    readDependency: vi.fn<ChatResultSourceResolverDependencies['readDependency']>(async () => undefined),
    readAcceptedVideoOperation: vi.fn<NonNullable<ChatResultSourceResolverDependencies['readAcceptedVideoOperation']>>(async () => undefined),
  } satisfies ChatResultSourceResolverDependencies
  return { resolver: new ChatResultSourceResolver(readers), readers, data, imageTask, artifacts, files, videoTask, videoOriginal, audioOriginal, audioArtifact, run, original }
}
const imageSource = { kind: 'image_artifact', workspaceItemId: 'chat-A', taskId: 'image-task', artifactId: 'image-artifact-1' } as const
const videoSource = { kind: 'video_task', workspaceItemId: 'chat-A', taskId: 'video-task' } as const
const audioSource = { kind: 'generation_artifact', workspaceItemId: 'chat-A', messageId: 'message-A', runId: 'run-A', artifactId: 'audio-A' } as const
const withoutVideoRequestOwner = (request: NonNullable<VideoTask['request']>): NonNullable<VideoTask['request']> => {
  const { conversationId: _owner, ...remaining } = request
  return remaining
}

describe('ChatResultSourceResolver exact accepted history and controlled originals', () => {
  it('keeps the complete count=4 recipe and only the clicked second image original; no input binding', async () => {
    const f = await fixture(), result = await f.resolver.resolve(imageSource)
    expect(result.node.type).toBe('image_generation')
    expect(result.node.data).toMatchObject({ prompt: f.imageTask.request.prompt, count: 4, modelConfigId: 'retired-model', size: '1024x1536' })
    expect(result.original.filePath).toBe(f.files[1]!.filePath)
    expect(result.original.metadata).toMatchObject({ width: 21, height: 31 })
    expect(result.dependencies).toEqual([])
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    expect(result.node.data).not.toHaveProperty('selectedRunId')
    expect(f.readers.readAudioOutput).not.toHaveBeenCalled()
  })
  it.each(['chat-B', 'canvas-A', 'unknown'])('rejects image ownership forged as %s before reading files', async workspaceItemId => {
    const f = await fixture()
    await expect(f.resolver.resolve({ ...imageSource, workspaceItemId })).rejects.toMatchObject({ code: expect.stringMatching(/owner/) })
    expect(f.readers.readImageOriginal).not.toHaveBeenCalled()
  })
  it('rejects an artifact removed from task membership, even if file and taskId still match', async () => {
    const f = await fixture(); f.imageTask.result!.artifactIds = ['image-artifact-0']
    await expect(f.resolver.resolve(imageSource)).rejects.toMatchObject({ code: 'chat_result_owner_invalid' })
  })
  it('permits a fully persisted clicked partial image while the other outputs are running', async () => {
    const f = await fixture(); f.imageTask.status = 'running'
    expect((await f.resolver.resolve(imageSource)).original.contentHash).toBe(f.files[1]!.contentHash)
  })
  it('rejects renderer paths/URLs/recipe injection without even reading history', async () => {
    const f = await fixture()
    await expect(f.resolver.resolve({ ...imageSource, filePath: f.files[0]!.filePath } as typeof imageSource)).rejects.toMatchObject({ code: 'chat_result_source_invalid' })
    expect(f.readers.readData).not.toHaveBeenCalled()
  })
  it('hash-checks bytes and rejects a changed clicked original', async () => {
    const f = await fixture(); await writeFile(f.files[1]!.filePath, 'changed file')
    await expect(f.resolver.resolve(imageSource)).rejects.toMatchObject({ code: 'chat_result_original_mismatch' })
  })
  it('keeps reference and mask identities/files for image edit; missing input is not dropped', async () => {
    const f = await fixture(); f.imageTask.type = 'image_edit'
    f.imageTask.request.referenceImages = [{ source: 'staged_file', referenceId: 'historical-reference', name: 'original.png', mimeType: 'image/png', size: f.files[0]!.sizeBytes }]
    f.imageTask.request.mask = { source: 'staged_file', referenceId: 'lost-mask', name: 'mask.png', mimeType: 'image/png', size: 4 }
    f.imageTask.request.editMode = 'masked_edit'
    f.readers.readDependency.mockImplementation(async dependency => dependency.role === 'image' ? f.files[0] : undefined)
    const result = await f.resolver.resolve(imageSource)
    expect(result.node.data).toMatchObject({ functionMode: 'image_editor', count: 4, transferRecipe: { inputs: [
      { key: 'image:0', state: 'unretained' }, { key: 'image:mask', state: 'missing' },
    ] } })
    expect(result.dependencies[0]).toMatchObject({ filePath: f.files[0]!.filePath, source: { referenceId: 'historical-reference' } })
    expect(result.dependencies[1]).toMatchObject({ role: 'mask', status: 'missing', rewrite: { inputPaths: [['mask']] } })
  })
  it('uses video accepted request, not task display/default; preserves false/0/-1 and absent format', async () => {
    const f = await fixture(), result = await f.resolver.resolve(videoSource)
    expect(result.node.type).toBe('video_generation')
    expect(result.node.data).toMatchObject({ prompt: 'historical request', generationMode: 'text_only', seed: 0, duration: -1, generateAudio: false, watermark: false, returnLastFrame: false })
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    expect(result.node.data).not.toHaveProperty('outputFormat')
    expect(result.original.metadata.durationMs).toBe(12_000)
    expect(result.configurationSnapshot.duration).toBe(-1)
  })
  it.each(['no-origin', 'empty-quick-origin'] as const)('proves legacy video ownership by one positive Chat membership when explicit fields are absent: %s', async shape => {
    const f = await fixture()
    delete f.videoTask.conversationId
    f.videoTask.request = withoutVideoRequestOwner(f.videoTask.request!)
    if (shape === 'no-origin') delete f.videoTask.origin
    else f.videoTask.origin = { kind: 'quick_generate' }
    for (const item of f.data.workspaceItems) if (item.kind === 'chat') item.taskIds = item.id === 'chat-A' ? [f.videoTask.id] : []
    const before = JSON.stringify(f.data)
    const result = await f.resolver.resolve(videoSource)
    expect(result.original.filePath).toBe(f.videoOriginal.filePath)
    expect(result.node.type).toBe('video_generation')
    expect(f.readers.readVideoOriginal).toHaveBeenCalledWith(f.videoTask)
    expect(JSON.stringify(f.data)).toBe(before)
    expect(f.videoTask).not.toHaveProperty('conversationId')
  })
  it.each(['no-membership', 'other-chat-only', 'two-chats', 'duplicate-same-chat'] as const)('rejects unproven or duplicate legacy membership before reading the output: %s', async shape => {
    const f = await fixture()
    delete f.videoTask.conversationId
    f.videoTask.request = withoutVideoRequestOwner(f.videoTask.request!)
    delete f.videoTask.origin
    for (const item of f.data.workspaceItems) {
      if (item.kind !== 'chat') continue
      item.taskIds = shape === 'two-chats' ? [f.videoTask.id] :
        shape === 'duplicate-same-chat' && item.id === 'chat-A' ? [f.videoTask.id, f.videoTask.id] :
        shape === 'other-chat-only' && item.id === 'chat-B' ? [f.videoTask.id] : []
    }
    await expect(f.resolver.resolve(videoSource)).rejects.toMatchObject({ code: 'chat_result_owner_invalid' })
    expect(f.readers.readVideoOriginal).not.toHaveBeenCalled()
    expect(f.readers.readAcceptedVideoOperation).not.toHaveBeenCalled()
  })
  it.each(['conversationId', 'request.conversationId', 'origin.conversationId'] as const)('never overrides a conflicting explicit owner with matching membership: %s', async field => {
    const f = await fixture()
    delete f.videoTask.conversationId
    f.videoTask.request = withoutVideoRequestOwner(f.videoTask.request!)
    f.videoTask.origin = { kind: 'quick_generate' }
    for (const item of f.data.workspaceItems) if (item.kind === 'chat') item.taskIds = item.id === 'chat-A' ? [f.videoTask.id] : []
    if (field === 'conversationId') f.videoTask.conversationId = 'chat-B'
    else if (field === 'request.conversationId') f.videoTask.request = { ...f.videoTask.request!, conversationId: 'chat-B' }
    else f.videoTask.origin = { kind: 'quick_generate', conversationId: 'chat-B' }
    await expect(f.resolver.resolve(videoSource)).rejects.toMatchObject({ code: 'chat_result_owner_invalid' })
    expect(f.readers.readVideoOriginal).not.toHaveBeenCalled()
  })
  it('resolves available first/last local bytes from persisted accepted identities without reverse-mapping transient OSS URLs', async () => {
    const f = await fixture()
    f.videoTask.request = { ...f.videoTask.request!, mode: 'first_last_frame', content: [
      { type: 'image_url', image_url: { url: 'https://oss.invalid/video-operation-sources/upload-A/last.png' }, role: 'last_frame' },
      { type: 'image_url', image_url: { url: 'https://oss.invalid/video-operation-sources/upload-B/first.png' }, role: 'first_frame' },
    ] }
    f.videoTask.acceptedRecipe = createAcceptedVideoTaskRecipe(f.videoTask.request, [
      { source: { kind: 'asset', assetId: 'original-last' }, mediaKind: 'image', role: 'last_frame', order: 0, contentHash: f.files[1]!.contentHash },
      { source: { kind: 'asset', assetId: 'original-first' }, mediaKind: 'image', role: 'first_frame', order: 1, contentHash: f.files[0]!.contentHash },
    ])
    const { readAcceptedVideoOperation: _accepted, ...readers } = f.readers
    readers.readDependency.mockImplementation(async dependency => {
      const source = dependency.source.source
      if (!source || typeof source !== 'object' || Array.isArray(source) || !('assetId' in source)) return undefined
      return source.assetId === 'original-last' ? f.files[1] : source.assetId === 'original-first' ? f.files[0] : undefined
    })
    const result = await new ChatResultSourceResolver(readers).resolve(videoSource)
    expect(result.dependencies.map(item => [item.status, item.role, item.order, item.filePath])).toEqual([
      ['available', 'last_frame', 0, f.files[1]!.filePath], ['available', 'first_frame', 1, f.files[0]!.filePath],
    ])
    expect(result.inputSnapshot).toEqual(f.videoTask.acceptedRecipe.inputSnapshot)
    expect(JSON.stringify(result.dependencies.map(item => item.source))).not.toContain('https:')
    expect(result.original.filePath).toBe(f.videoOriginal.filePath)
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    await writeFile(f.files[0]!.filePath, 'Changed historical input bytes')
    const changed = await new ChatResultSourceResolver(readers).resolve(videoSource)
    expect(changed.dependencies.map(item => item.status)).toEqual(['available', 'missing'])
    expect(changed.original.filePath).toBe(f.videoOriginal.filePath)
  })
  it.each(['edit', 'extend'] as const)('pins accepted %s primary input hash/order and keeps V1 when those exact input bytes become unavailable', async mode => {
    const f = await fixture(), primary = await f.original('accepted-primary.mp4', 'video/mp4')
    const primarySource = { kind: 'video_task' as const, taskId: 'original-NOT-selected-output' }
    f.videoTask.request = { ...f.videoTask.request!, mode, primarySource, content: [
      { type: 'image_url', image_url: { url: 'https://oss.invalid/aux.png' }, role: 'reference_image' },
      { type: 'video_url', video_url: { url: 'https://oss.invalid/primary.mp4' }, role: 'reference_video' },
    ] }
    f.videoTask.acceptedRecipe = createAcceptedVideoTaskRecipe(f.videoTask.request, [
      { source: { kind: 'asset', assetId: 'original-auxiliary' }, mediaKind: 'image', role: 'reference_image', order: 0, contentHash: f.files[0]!.contentHash },
      { source: primarySource, mediaKind: 'video', role: 'reference_video', order: 1, contentHash: primary.contentHash },
    ])
    f.readers.readDependency.mockImplementation(async dependency => dependency.key === 'video:primary' ? primary : f.files[0])
    const result = await f.resolver.resolve(videoSource)
    expect(result.dependencies.map(item => [item.key, item.status, item.order])).toEqual([
      ['video:reference:0', 'available', 0], ['video:primary', 'available', 1],
    ])
    expect(result.dependencies[1]).toMatchObject({ contentHash: primary.contentHash, filePath: primary.filePath, rewrite: { inputPaths: [['references', 1]] } })
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    expect(result.original.filePath).toBe(f.videoOriginal.filePath)
    await writeFile(primary.filePath, 'Changed historical primary bytes')
    const changed = await f.resolver.resolve(videoSource)
    expect(changed.dependencies[1]).toMatchObject({ key: 'video:primary', status: 'missing', contentHash: primary.contentHash })
    expect(changed.original.filePath).toBe(f.videoOriginal.filePath)
    expect(changed.node.data).toMatchObject({ transferRecipe: { inputs: [{ state: 'unretained' }, { state: 'missing' }] } })
  })
  it('prefers the explicit accepted video snapshot and retains primary/reference/annotation/document order', async () => {
    const f = await fixture()
    f.readers.readAcceptedVideoOperation.mockResolvedValue({
      inputSnapshot: { prompt: '', references: [{ kind: 'asset', assetId: 'last-frame', mediaKind: 'image', role: 'last_frame', order: 1 }] },
      configurationSnapshot: { generationMode: 'extend', modelConfigId: 'original-editor', duration: 0, seed: -1,
        primarySource: { kind: 'video_task', taskId: 'original-input-not-clicked-output' },
        annotationDocument: { id: 'annotation-A', version: 2, sourceRevision: 'revision-A' },
        attachments: [{ kind: 'document_asset', assetId: 'document-A' }], extendDirection: 'backward',
        outputFormat: 'mov', editRange: { startSeconds: 0, endSeconds: 0 } },
    })
    const result = await f.resolver.resolve(videoSource)
    expect(result.node.data).toMatchObject({ prompt: '', generationMode: 'extend', functionMode: 'video_extender', duration: 0, seed: -1, extendDirection: 'backward' })
    expect(result.dependencies.map(dependency => dependency.key)).toEqual(['video:reference:0', 'video:primary', 'video:annotation', 'video:attachment:0'])
    expect(result.dependencies[0]).toMatchObject({ role: 'last_frame', order: 1 })
    expect(result.dependencies[1]!.source.taskId).toBe('original-input-not-clicked-output')
    expect(result.node.data).not.toHaveProperty('sourceAsset')
  })
  it('refuses remote-only video output and ambiguous legacy multi-output identity', async () => {
    const f = await fixture()
    f.readers.readVideoOriginal.mockResolvedValueOnce(undefined as never)
    await expect(f.resolver.resolve(videoSource)).rejects.toMatchObject({ code: 'chat_result_original_missing' })
    Object.assign(f.videoTask, { outputs: [{}, {}] })
    await expect(f.resolver.resolve(videoSource)).rejects.toMatchObject({ code: 'chat_result_source_ambiguous' })
  })
  it('resolves audio A through exact output despite later configuration/draft B/C; keeps lyrics and voice parameter primitives', async () => {
    const f = await fixture(), result = await f.resolver.resolve(audioSource)
    expect(f.readers.readAudioOutput).toHaveBeenCalledWith({ workspaceItemId: 'chat-A', messageId: 'message-A', runId: 'run-A', artifactId: 'audio-A' })
    expect(result.node.type).toBe('audio_generation')
    expect(result.node.data).toMatchObject({ prompt: 'old A prompt', audioIntent: 'music', modelConfigId: 'removed-audio-model',
      audioContent: { lyrics: '[Verse]\nOLD A LYRICS', instrumental: false, musicInputMode: 'lyrics' },
      parameterState: { schemaId: 'old_schema', values: { voiceId: 'bound-old-voice', speed: 0, enabled: false, seed: -1, style: '' } } })
    expect(validateWorkflowDocument({ ...createPrimaryWorkflow('audio-target'), nodes: [result.node], edges: [] })).toMatchObject({ ok: true })
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    expect(result.inputSnapshot).toEqual(f.run.inputSnapshot)
    expect(result.configurationSnapshot).toEqual(f.run.configurationSnapshot)
  })
  it('can infer only the exact owned audio message when messageId is omitted', async () => {
    const f = await fixture(), { messageId: _message, ...source } = audioSource
    await f.resolver.resolve(source)
    expect(f.readers.readAudioOutput.mock.calls[0]![0].messageId).toBe('message-A')
  })
  it.each([{ workspaceItemId: 'chat-B' }, { messageId: 'message-B' }, { runId: 'run-B' }])('rejects exact run ownership mismatch %j', async changed => {
    const f = await fixture()
    await expect(f.resolver.resolve({ ...audioSource, ...changed })).rejects.toMatchObject({ code: 'chat_result_owner_invalid' })
    expect(f.readers.readAudioOutput).not.toHaveBeenCalled()
  })
  it('revalidates output ownership and artifact run identity after the exact reader returns', async () => {
    const f = await fixture()
    f.readers.readAudioOutput.mockResolvedValue({ run: f.run, artifact: { ...f.audioArtifact, runId: 'run-B' } })
    await expect(f.resolver.resolve(audioSource)).rejects.toMatchObject({ code: 'chat_result_artifact_unavailable' })
  })
  it('rejects an audio store original whose bytes do not match exact artifact identity', async () => {
    const f = await fixture(); f.readers.readGenerationOriginal.mockResolvedValue(await f.original('other.wav', 'audio/wav'))
    await expect(f.resolver.resolve(audioSource)).rejects.toMatchObject({ code: 'chat_result_original_mismatch' })
  })
  it('returns detached serializable snapshots and does not change Chat history', async () => {
    const f = await fixture(), before = JSON.stringify(f.data), result = await f.resolver.resolve(imageSource)
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
    if (result.node.type === 'image_generation') result.node.data.prompt = 'Canvas-only change'
    expect(JSON.stringify(f.data)).toBe(before)
  })
  it.each(['edit', 'extend'] as const)('restores persisted effective task request %s without an accepted-operation hook or output-as-input', async mode => {
    const f = await fixture(), primary = await f.original('original-primary.mp4', 'video/mp4')
    f.videoTask.request = { ...f.videoTask.request!, mode, primarySource: { kind: 'asset', assetId: 'primary-before-operation' },
      extendDirection: 'backward', content: [{ type: 'text', text: 'Main-compiled transport prompt' },
        { type: 'image_url', image_url: { url: 'https://old.invalid/ref.png' }, role: 'reference_image' },
        { type: 'video_url', video_url: { url: 'https://old.invalid/original.mp4' }, role: 'reference_video' }] }
    const { readAcceptedVideoOperation: _accepted, ...readers } = f.readers
    readers.readDependency.mockImplementation(async dependency => dependency.mediaKind === 'video' ? primary : f.files[0])
    const result = await new ChatResultSourceResolver(readers).resolve(videoSource)
    expect(result.node.data).toMatchObject({ generationMode: mode, primarySource: { kind: 'asset', assetId: 'primary-before-operation' }, extendDirection: 'backward' })
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    expect(result.dependencies.map(item => [item.key, item.order])).toEqual([['video:content:1', 1], ['video:primary', 2]])
    expect(result.dependencies[1]!.rewrite.inputPaths).toEqual([['content', 2]])
    expect(result.dependencies[1]!.filePath).toBe(primary.filePath)
    expect(result.original.filePath).toBe(f.videoOriginal.filePath)
  })
  it.each(['transfer_original_missing', 'content_integrity_failed', 'image_reference_expired', 'ENOENT'])('preserves a valid V1 but blocks regeneration on controlled input failure %s', async code => {
    const f = await fixture()
    f.videoTask.request = { ...f.videoTask.request!, mode: 'edit', primarySource: { kind: 'asset', assetId: 'missing-original-primary' } }
    f.readers.readDependency.mockRejectedValue(Object.assign(new Error('Controlled original unavailable'), { code }))
    const result = await f.resolver.resolve(videoSource)
    expect(result.original.filePath).toBe(f.videoOriginal.filePath)
    expect(result.dependencies).toMatchObject([{ key: 'video:primary', status: 'missing' }])
    const workflow = { ...createPrimaryWorkflow('target'), nodes: [result.node], edges: [] }
    expect(validateWorkflowDocument(workflow)).toMatchObject({ ok: true })
    const compiled = compileCanvasGraphGenerationInput({ workflow, targetNodeId: result.node.id,
      artifacts: {}, candidates: {}, selections: {}, catalog: () => undefined })
    expect(compiled.ok ? [] : compiled.diagnostics.map(item => item.code)).toContain('missing_input')
  })
  it('accepts existing portable annotation payload/frames, preserves objects and does not introduce extra retained-map keys', async () => {
    const f = await fixture(), primary = await f.original('annotated-primary.mp4', 'video/mp4')
    const frame = f.files[0]!, documentFile = await f.original('annotation.txt', 'text/plain')
    const payload = { schemaVersion: 1, version: 3, sourceRevision: primary.contentHash, durationSeconds: 5,
      frames: [{ timestamp: 0, requestedTimestamp: 0, width: 20, height: 30, durationSeconds: 5, contentHash: frame.contentHash, objects: [] }] }
    f.videoTask.request = { ...f.videoTask.request!, mode: 'edit', primarySource: { kind: 'asset', assetId: 'primary' },
      annotationDocument: { id: 'annotation-doc', version: 3, sourceRevision: primary.contentHash } }
    f.readers.readDependency.mockImplementation(async dependency => dependency.key === 'video:primary' ? primary :
      { ...documentFile, metadata: { payload, frames: [{ ...frame, width: 20, height: 30 }] } })
    const result = await f.resolver.resolve(videoSource)
    expect(result.dependencies.map(item => [item.key, item.status])).toEqual([['video:primary', 'available'], ['video:annotation', 'available']])
    expect(result.inputSnapshot.annotationDocumentContent).toEqual(payload)
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
    await writeFile(frame.filePath, 'Changed original frame')
    const corrupt = await f.resolver.resolve(videoSource)
    expect(corrupt.original.filePath).toBe(f.videoOriginal.filePath)
    expect(corrupt.dependencies[1]!.status).toBe('missing')
  })
  it('does not downgrade a missing or corrupt selected output to a missing input', async () => {
    const f = await fixture()
    f.readers.readVideoOriginal.mockRejectedValue(Object.assign(new Error('Output unavailable'), { code: 'transfer_original_missing' }))
    await expect(f.resolver.resolve(videoSource)).rejects.toMatchObject({ code: 'transfer_original_missing' })
  })
})
