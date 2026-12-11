import type { GenerationRun, JsonObject } from '@hoodmagic/generation-core'
import {
  compileCanvasGraphGenerationInput,
  createPrimaryWorkflow,
  validateWorkflowDocument,
  type CanvasCatalogModelCapability,
  type WorkflowEmbeddedAsset,
  type WorkflowNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { ChatResultRecipeMapper } from './ChatResultRecipeMapper'
import type { ResolvedChatResult, RetainedChatResultDependency } from './ChatResultTransferContracts'

const hash = 'a'.repeat(64)
const asset = (id: string): WorkflowEmbeddedAsset => ({
  assetId: id, name: id, assetUrl: `hoodmagic-workbench://content/${hash}.png`,
  namespace: 'hoodmagic', status: 'Active',
})
const resultFor = (kind: 'image' | 'video' | 'audio', input: JsonObject, configuration: JsonObject): ResolvedChatResult => {
  const recipe = kind === 'image' ? ChatResultRecipeMapper.imageSnapshots(input, configuration) :
    kind === 'video' ? ChatResultRecipeMapper.videoSnapshots(input, configuration) :
      ChatResultRecipeMapper.audio({ inputSnapshot: input, configurationSnapshot: configuration } as GenerationRun)
  return { ...recipe, mediaKind: kind, title: 'Historical result', sourceCreatedAt: '2026-09-01T00:00:00Z',
    original: { filePath: 'C:\\Main\\output.png', contentIdentity: `sha256:${hash}`, contentHash: hash, mimeType: 'image/png', sizeBytes: 9, metadata: {} },
    dependencies: recipe.dependencies.map(dependency => ({ ...dependency, status: 'available', contentIdentity: `sha256:${hash}`,
      contentHash: hash, mimeType: dependency.mediaKind === 'audio' ? 'audio/wav' : dependency.mediaKind === 'video' ? 'video/mp4' : dependency.mediaKind === 'document' ? 'application/json' : 'image/png',
      sizeBytes: 9, filePath: `C:\\Main\\${dependency.key.replaceAll(':', '-')}` })),
  }
}
const retainAll = (result: ResolvedChatResult): Map<string, RetainedChatResultDependency> => new Map(result.dependencies.map(dependency =>
  [dependency.key, { contentId: `${hash}.${dependency.mediaKind === 'audio' ? 'wav' : dependency.mediaKind === 'video' ? 'mp4' : 'png'}`,
    contentHash: hash, mimeType: dependency.mimeType!, sizeBytes: 9, asset: asset(`target-${dependency.key.replaceAll(':', '-')}`) }]))
const videoConfig: JsonObject = { modelConfigId: 'historical-model', resolution: '1080p', ratio: '9:16', duration: -1,
  generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false, seed: 0, generationMode: 'reference' }
const compile = (node: WorkflowNode, mediaKinds: Record<string, 'image' | 'video' | 'audio'>, capability?: Partial<CanvasCatalogModelCapability>) => {
  const workflow = { ...createPrimaryWorkflow('target-canvas'), nodes: [node], edges: [] }
  return compileCanvasGraphGenerationInput({ workflow, targetNodeId: node.id, artifacts: {}, selections: {}, candidates: {},
    staticAssetContentIdentities: Object.fromEntries(Object.keys(mediaKinds).map(id => [id, `sha256:${hash}`])), assetMediaKinds: mediaKinds,
    catalog: () => ({ providerId: 'target-connection', modelId: 'reviewed-model', modelConfigId: 'historical-model',
      outputMediaKind: node.type === 'audio_generation' ? 'audio' : node.type === 'image_generation' ? 'image' : 'video',
      acceptedInputMediaKinds: ['image', 'video', 'audio'], ...capability }),
  })
}

describe('ChatResultRecipeMapper retained identities and executable native references', () => {
  it('maps canonical image reference/edit inputs without changing count=4 or making output a source', () => {
    const result = resultFor('image', { prompt: '完整提示词', mode: { type: 'edit', image: { kind: 'asset', assetId: 'old-image' }, mask: { kind: 'managed_input', inputId: 'old-mask' } } },
      { providerProfileId: 'retired-profile', modelConfigId: 'retired-model', size: '1024x1024', quality: 'high', outputFormat: 'webp', count: 4 })
    const retained = retainAll(result)
    for (const dependency of result.dependencies) retained.set(dependency.key, { ...retained.get(dependency.key)!,
      imageInput: { kind: 'managed_input', inputId: hash, role: dependency.role as 'image' | 'mask',
        order: dependency.order, contentIdentity: `sha256:${hash}`, contentHash: hash, mimeType: 'image/png', sizeBytes: 9, width: 1, height: 1 } })
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retained)
    expect(rewritten.node.data).toMatchObject({ functionMode: 'image_editor', count: 4, invocationInputs: [
      { inputId: hash, role: 'image', order: 0 }, { inputId: hash, role: 'mask', order: 1 },
    ], transferRecipe: { inputs: [{ state: 'retained' }, { state: 'retained' }] } })
    expect(rewritten.inputSnapshot.mode).toMatchObject({ image: { source: { kind: 'workbench_content', contentId: `${hash}.png` } } })
    expect(rewritten.node.data).not.toHaveProperty('sourceAsset')
    expect(result.inputSnapshot.mode).toMatchObject({ image: { assetId: 'old-image' } })
    expect(validateWorkflowDocument({ ...createPrimaryWorkflow('image-canvas'), nodes: [rewritten.node], edges: [] })).toMatchObject({ ok: true })
  })
  it('keeps canonical image-to-image input and additionalInputs in original order', () => {
    const result = resultFor('image', { prompt: 'Reference prompt', mode: { type: 'image_to_image', input: { kind: 'asset', assetId: 'first' },
      additionalInputs: [{ kind: 'asset', assetId: 'second' }] } }, { providerProfileId: 'p', modelConfigId: 'm', size: 'auto', quality: 'auto', outputFormat: 'png', count: 1 })
    expect(result.dependencies.map(item => item.rewrite.inputPaths)).toEqual([[['mode', 'input']], [['mode', 'additionalInputs', 0]]])
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retainAll(result))
    expect(rewritten.node.data).toMatchObject({ imageReferenceAssets: [
      { assetId: 'target-image-0', order: 0 }, { assetId: 'target-image-1', order: 1 },
    ] })
    expect(rewritten.node.data).not.toHaveProperty('invocationInputs')
    const compiled = compile(rewritten.node, { 'target-image-0': 'image', 'target-image-1': 'image' })
    expect(compiled.ok ? compiled.snapshot.references.map(item => [item.source, item.order]) : compiled.diagnostics).toEqual([
      [{ kind: 'asset', assetId: 'target-image-0' }, 0], [{ kind: 'asset', assetId: 'target-image-1' }, 1],
    ])
  })
  it.each(['first_frame', 'last_frame', 'first_last_frame', 'reference'] as const)('actually compiles retained native inputs for normal video %s', mode => {
    const roles = mode === 'first_last_frame' ? ['last_frame', 'first_frame'] : [mode === 'reference' ? 'reference_image' : mode]
    const result = resultFor('video', { prompt: 'Original prompt', references: roles.map((role, index) => ({
      kind: 'asset', assetId: `old-${index}`, mediaKind: 'image', role, order: index,
    })) }, { ...videoConfig, generationMode: mode })
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retainAll(result))
    expect(rewritten.node.data).not.toHaveProperty('sourceAsset')
    const ids = Object.fromEntries(result.dependencies.map(dependency => [`target-${dependency.key.replaceAll(':', '-')}`, 'image' as const]))
    const compiled = compile(rewritten.node, ids)
    expect(compiled.ok ? compiled.snapshot.references.map(reference => reference.role) : compiled.diagnostics).toEqual(roles)
    if (compiled.ok) expect(compiled.snapshot.configuration).not.toHaveProperty('transferRecipe')
    expect(validateWorkflowDocument({ ...createPrimaryWorkflow('video-canvas'), nodes: [rewritten.node], edges: [] })).toMatchObject({ ok: true })
  })
  it.each(['edit', 'extend'] as const)('keeps %s original primary source, references and explicit operation parameters', mode => {
    const result = resultFor('video', { prompt: 'Make it longer', references: [{ kind: 'asset', assetId: 'old-reference', mediaKind: 'image', role: 'reference_image', order: 0 }] },
      { ...videoConfig, generationMode: mode, primarySource: { kind: 'video_task', taskId: 'old-primary-NOT-output' }, duration: 0,
        extendDirection: 'backward', outputFormat: 'mov', editRange: { startSeconds: 0, endSeconds: 0 } })
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retainAll(result))
    expect(rewritten.node.data).toMatchObject({ generationMode: mode, duration: 0, seed: 0, outputFormat: 'mov',
      primarySource: { kind: 'asset', assetId: 'target-video-primary' }, sourceAsset: { assetId: 'target-video-primary' } })
    expect(rewritten.configurationSnapshot.primarySource).toEqual({ kind: 'asset', assetId: 'target-video-primary' })
    expect(rewritten.original).toBe(result.original)
  })
  it('retains music/speech audio references as native assets consumed by graph compiler, not only marker', () => {
    const result = resultFor('audio', { prompt: 'Original music description', creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics: '[Verse]\n歌词' },
      parameterState: { schemaId: 'music_original', values: { voiceId: 'service-bound-voice', seed: 0, instrumental: false } },
      references: [{ source: { kind: 'workbench_content', contentId: 'old-audio' }, mediaKind: 'audio', order: 0 },
        { source: { kind: 'workbench_content', contentId: 'old-image' }, mediaKind: 'image', order: 1 }] },
      { modelConfigId: 'removed-original-model' })
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retainAll(result))
    expect(rewritten.node.data).toMatchObject({ audioReferenceAssets: [
      { mediaType: 'Audio', role: 'reference_audio', order: 0, assetId: 'target-audio-reference-0' },
      { mediaType: 'Image', role: 'reference_image', order: 1, assetId: 'target-audio-reference-1' },
    ], transferRecipe: { inputs: [{ state: 'retained' }, { state: 'retained' }] } })
    const compiled = compile(rewritten.node, { 'target-audio-reference-0': 'audio', 'target-audio-reference-1': 'image' })
    expect(compiled.ok ? compiled.snapshot.references.map(reference => [reference.source, reference.mediaKind, reference.order]) : compiled.diagnostics).toEqual([
      [{ kind: 'asset', assetId: 'target-audio-reference-0' }, 'audio', 0], [{ kind: 'asset', assetId: 'target-audio-reference-1' }, 'image', 1],
    ])
    expect(validateWorkflowDocument({ ...createPrimaryWorkflow('audio-canvas'), nodes: [rewritten.node], edges: [] })).toMatchObject({ ok: true })
  })
  it('leaves a copied-but-unregistered native audio reference blocked', () => {
    const result = resultFor('audio', { prompt: 'Historical speech', creation: { intent: 'speech' }, parameterState: { schemaId: 'speech', values: {} },
      references: [{ source: { kind: 'workbench_content', contentId: 'old-audio' }, mediaKind: 'audio', order: 0 }] }, { modelConfigId: 'historical-model' })
    const retained = retainAll(result), first = retained.get('audio:reference:0')!
    const { asset: _asset, ...copyOnly } = first
    retained.set('audio:reference:0', copyOnly)
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retained)
    expect(rewritten.node.data).toMatchObject({ transferRecipe: { inputs: [{ state: 'unretained' }] } })
    expect(compile(rewritten.node, {}).ok).toBe(false)
  })
  it('rejects retained content mismatch rather than publishing a silent substitution', () => {
    const result = resultFor('video', { prompt: 'Reference', references: [{ kind: 'asset', assetId: 'old', mediaKind: 'image', order: 0, role: 'reference_image' }] }, videoConfig)
    const retained = retainAll(result), entry = retained.get('video:reference:0')!
    retained.set('video:reference:0', { ...entry, contentHash: 'b'.repeat(64) })
    expect(() => ChatResultRecipeMapper.applyRetainedDependencies(result, retained)).toThrow('A retained input does not match')
  })
  it('retains annotations by a re-registered reference and attachments by target-owned document identity', () => {
    const result = resultFor('video', { prompt: 'Annotated edit' }, { ...videoConfig, generationMode: 'edit', primarySource: { kind: 'asset', assetId: 'primary' },
      annotationDocument: { id: 'old-annotation', version: 3, sourceRevision: 'original-revision' }, attachments: [{ kind: 'document_asset', assetId: 'old-doc' }] })
    const retained = retainAll(result)
    retained.set('video:annotation', { ...retained.get('video:annotation')!, annotationDocument: { id: 'target-annotation', version: 1, sourceRevision: 'target-revision' } })
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retained)
    expect(rewritten.node.data).toMatchObject({ annotationDocument: { id: 'target-annotation' }, attachments: [{ kind: 'document_asset', assetId: 'target-video-attachment-0' }] })
    expect(rewritten.configurationSnapshot.annotationDocument).toMatchObject({ id: 'target-annotation' })
    expect(result.configurationSnapshot.annotationDocument).toMatchObject({ id: 'old-annotation' })
  })
  it('is idempotent when prepare resumes with the same retained identities', () => {
    const result = resultFor('video', { prompt: 'Reference', references: [{ kind: 'asset', assetId: 'old', mediaKind: 'image', order: 0, role: 'reference_image' }] }, videoConfig)
    const retained = retainAll(result), first = ChatResultRecipeMapper.applyRetainedDependencies(result, retained)
    expect(ChatResultRecipeMapper.applyRetainedDependencies(first, retained)).toEqual(first)
    expect(ChatResultRecipeMapper.rewriteDependencies(result, retained)).toEqual(first)
  })
  it('preserves absence in immutable snapshots and marks editing placeholders rather than pretending defaults are historical', () => {
    const result = resultFor('video', { prompt: '' }, { generationMode: 'text_only', modelConfigId: 'retired', seed: -1 })
    expect(result.configurationSnapshot).toEqual({ generationMode: 'text_only', modelConfigId: 'retired', seed: -1 })
    expect(result.node.data).toMatchObject({ transferRecipe: { missingFields: ['resolution', 'ratio', 'duration', 'generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'] } })
    expect(compile(result.node, {}).ok).toBe(false)
  })
  it.each([undefined, 0, -1])('keeps historical Seedance 2.5 seed=%s exact even though current generation may reject it', seed => {
    const { seed: _oldSeed, ...configuration } = videoConfig
    const result = resultFor('video', { prompt: 'Exact historical prompt' }, {
      ...configuration, provider: 'volcengine', model: 'doubao-seedance-2-5-260628',
      generationMode: 'text_only', duration: 5, ratio: '16:9',
      ...(seed === undefined ? {} : { seed }),
    })
    expect(result.node.type).toBe('video_generation')
    expect(result.node.data).not.toHaveProperty('sourceAsset')
    expect(result.dependencies).toEqual([])
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, new Map())
    const compiled = compile(rewritten.node, {})
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) throw new Error('Expected complete historical recipe to compile')
    for (const value of [rewritten.node.data, rewritten.configurationSnapshot, compiled.snapshot.configuration]) {
      if (seed === undefined) expect(value).not.toHaveProperty('seed')
      else expect(value).toHaveProperty('seed', seed)
    }
    expect(result.configurationSnapshot).toEqual(rewritten.configurationSnapshot)
  })
  it('blocks retained native inputs if Main sees a changed content hash, despite a matching asset ID', () => {
    const result = resultFor('video', { prompt: 'Reference', references: [{ kind: 'asset', assetId: 'old', mediaKind: 'image', order: 0, role: 'reference_image' }] }, videoConfig)
    const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(result, retainAll(result))
    const node = rewritten.node
    const compiled = compileCanvasGraphGenerationInput({ workflow: { ...createPrimaryWorkflow('target'), nodes: [node], edges: [] }, targetNodeId: node.id,
      artifacts: {}, selections: {}, candidates: {}, staticAssetContentIdentities: { 'target-video-reference-0': `sha256:${'b'.repeat(64)}` },
      assetMediaKinds: { 'target-video-reference-0': 'image' }, catalog: () => undefined })
    expect(compiled.ok ? [] : compiled.diagnostics.map(diagnostic => diagnostic.code)).toContain('stale_artifact')
  })
  it('retains speech delivery instructions without inventing required music fields, and keeps an intentionally absent parameter state', () => {
    const result = resultFor('audio', { prompt: 'Full speech', creation: { intent: 'speech', speechInstruction: 'Original delivery instruction' }, parameterState: null },
      { modelConfigId: 'historical-model', parameterState: { schemaId: 'wrong_later_state', values: { voiceId: 'wrong' } } })
    expect(result.node.data).toMatchObject({ audioContent: { speechInstruction: 'Original delivery instruction' },
      transferRecipe: { missingFields: ['parameterState'] } })
    expect(result.node.data).not.toHaveProperty('parameterState')
    expect(result.inputSnapshot.parameterState).toBe(null)
    expect(validateWorkflowDocument({ ...createPrimaryWorkflow('speech-target'), nodes: [result.node], edges: [] })).toMatchObject({ ok: true })
  })
  it('does not block description/instrumental music on a historically unused absent lyrics field', () => {
    const result = resultFor('audio', { prompt: 'Full description', creation: { intent: 'music', instrumental: false, musicInputMode: 'description' },
      parameterState: { schemaId: 'music_original', values: {} } }, { modelConfigId: 'historical-model' })
    expect(result.node.data).toMatchObject({ audioContent: { lyrics: '' }, transferRecipe: { missingFields: [] } })
    expect(result.inputSnapshot.creation).not.toHaveProperty('lyrics')
  })
  it('keeps missing masked/reference image inputs as gaps rather than silently becoming text-to-image', () => {
    const configuration = { providerProfileId: 'p', modelConfigId: 'm', size: 'auto', quality: 'auto', outputFormat: 'png', count: 1 }
    const masked = resultFor('image', { prompt: 'Edit', mode: { type: 'edit', image: { kind: 'asset', assetId: 'original' } } }, configuration)
    expect(masked.dependencies.map(item => [item.key, item.role])).toEqual([['image:0', 'image'], ['image:mask', 'mask']])
    const reference = resultFor('image', { prompt: 'Reference', mode: { type: 'image_to_image' } }, configuration)
    expect(reference.dependencies).toMatchObject([{ key: 'image:0', source: {} }])
  })
  it('removes stale retained identity fields if native registration is incomplete on prepare recovery', () => {
    const result = resultFor('audio', { prompt: 'Read this', creation: { intent: 'speech' }, parameterState: { schemaId: 'speech', values: {} },
      references: [{ source: { kind: 'workbench_content', contentId: 'old-audio' }, mediaKind: 'audio', order: 0 }] }, { modelConfigId: 'historical-model' })
    const retained = retainAll(result), first = ChatResultRecipeMapper.applyRetainedDependencies(result, retained)
    const { asset: _asset, ...copyOnly } = retained.get('audio:reference:0')!
    const incomplete = ChatResultRecipeMapper.applyRetainedDependencies(first, new Map([['audio:reference:0', copyOnly]]))
    expect(incomplete.node.data).toMatchObject({ transferRecipe: { inputs: [{ state: 'unretained' }] } })
    if ('transferRecipe' in incomplete.node.data) {
      expect(incomplete.node.data.transferRecipe!.inputs[0]).not.toHaveProperty('contentId')
      expect(incomplete.node.data.transferRecipe!.inputs[0]).not.toHaveProperty('assetId')
    }
    expect(validateWorkflowDocument({ ...createPrimaryWorkflow('audio-target'), nodes: [incomplete.node], edges: [] })).toMatchObject({ ok: true })
    expect(compile(incomplete.node, { 'target-audio-reference-0': 'audio' }).ok).toBe(false)
  })
})

describe('new provider video recipe identities', () => {
  it.each(['kling', 'google', 'moyu'])('preserves %s route, source-derived operation parameters and requires fresh face detection', provider => {
    const configuration = { ...videoConfig, provider, model: 'exact-reviewed-model', generationMode: 'lip_sync', draft: true, avatar: { quality: 'pro' }, motionControl: { quality: 'std' }, lipSync: { detectionId: 'old-detection', faceId: 'old-face', audioStartMs: 0, audioEndMs: 900, insertAtMs: 100, originalVolume: 0, outputVolume: 1 } }
    const result = resultFor('video', { prompt: 'Original intent' }, configuration)
    expect(result.node.data).toMatchObject({ provider, model: 'exact-reviewed-model', draft: true, avatar: { quality: 'pro' }, motionControl: { quality: 'std' }, lipSync: { audioStartMs: 0, audioEndMs: 900, insertAtMs: 100, originalVolume: 0, outputVolume: 1 } })
    expect(result.node.data).not.toHaveProperty('lipSync.detectionId')
    expect(result.node.data).not.toHaveProperty('lipSync.faceId')
    expect(result.configurationSnapshot).toEqual(configuration)
  })
})
