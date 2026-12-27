import { createHash } from 'node:crypto'

import type { JsonObject, StartGenerationCommand } from '@hoodmagic/generation-core'
import type {
  CanvasCatalogModelCapability,
  GenerationInputReferenceSnapshot,
  GenerationInputSnapshot,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  createMainAuthoredVideoGenerationCommand,
  normalizeVideoGenerationGraph,
  videoGenerationCommandMatchesGraphSnapshot,
} from './VideoGenerationInputCompiler'

const MODEL_CONFIG_ID = 'video-model-config-v2'

const contentHash = (value: string): string => createHash('sha256').update(value).digest('hex')
const contentIdentity = (value: string): string => `sha256:${contentHash(value)}`

const capability: CanvasCatalogModelCapability = {
  providerId: 'provider-video-v2',
  modelId: 'seedance-upstream-v2',
  modelConfigId: MODEL_CONFIG_ID,
  outputMediaKind: 'video',
  acceptedInputMediaKinds: ['image', 'video', 'audio'],
}

const reference = (
  mediaKind: 'image' | 'video' | 'audio',
  order: number,
  identity: string,
  kind: 'asset' | 'generation_artifact' = 'asset',
): GenerationInputReferenceSnapshot => {
  const hash = contentHash(identity)
  const targetPortId =
    mediaKind === 'image' ? 'referenceImages' : mediaKind === 'video' ? 'referenceVideos' : 'referenceAudios'
  const role = mediaKind === 'image' ? 'reference_image' : mediaKind === 'video' ? 'reference_video' : 'reference_audio'
  return {
    sourceNodeId: `${mediaKind}-source-${order}`,
    sourcePortId: mediaKind,
    targetPortId,
    source:
      kind === 'asset'
        ? { kind: 'asset', assetId: `asset-${identity}` }
        : { kind: 'generation_artifact', artifactId: `artifact-${identity}`, runId: `run-${identity}` },
    origin: kind === 'asset' ? 'uploaded_asset' : 'provider_generation',
    mediaKind,
    contentIdentity: `sha256:${hash}`,
    contentHash: hash,
    role,
    order,
    resolvedUrl: `https://cdn.example.test/${identity}`,
    edgeId: `edge-${identity}`,
    ...(kind === 'asset'
      ? { assetId: `asset-${identity}` }
      : { artifactId: `artifact-${identity}`, runId: `run-${identity}` }),
  }
}

const snapshot = (
  references: readonly GenerationInputReferenceSnapshot[],
  generationMode?: 'text_only' | 'first_frame' | 'first_last_frame' | 'reference',
  mentions?: NonNullable<GenerationInputSnapshot['prompt']['mentions']>,
): GenerationInputSnapshot => ({
  workflowId: 'workflow-video-v2',
  workflowRevision: 7,
  targetNodeId: 'video-node-v2',
  outputMediaKind: 'video',
  model: {
    providerId: capability.providerId,
    modelId: capability.modelId,
    ...(capability.modelConfigId ? { modelConfigId: capability.modelConfigId } : {}),
  },
  prompt: {
    sourceNodeId: 'prompt-node',
    contentIdentity: 'prompt:7:prompt-node',
    text: 'Animate the mounted references.',
    ...(mentions && mentions.length > 0 ? { mentions, dialect: 'seedance_at_material' as const } : {}),
  },
  references,
  invocationInputs: [],
  configuration: {
    label: 'Legacy video node display label',
    provider: 'hoodmagic',
    model: 'legacy-stale-name',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    ...(generationMode ? { generationMode } : {}),
  },
})

const expectedBindings = (references: readonly GenerationInputReferenceSnapshot[]): JsonObject[] =>
  references.map((reference) => {
    const role =
      reference.mediaKind === 'image'
        ? 'reference_image'
        : reference.mediaKind === 'video'
          ? 'reference_video'
          : 'reference_audio'
    if (reference.source.kind === 'asset') {
      return {
        kind: 'asset' as const,
        origin: reference.origin,
        assetId: reference.source.assetId,
        contentIdentity: reference.contentIdentity,
        contentHash: reference.contentHash,
        mediaKind: reference.mediaKind,
        role,
        order: reference.order,
      }
    }
    if (reference.source.kind !== 'generation_artifact')
      throw new Error('Generated reference fixture is missing identity.')
    return {
      kind: 'generation_artifact' as const,
      origin: 'provider_generation' as const,
      artifactId: reference.source.artifactId,
      runId: reference.source.runId,
      ownerNodeId: reference.sourceNodeId,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
      mediaKind: reference.mediaKind,
      role,
      order: reference.order,
    }
  })

const command = (
  references: readonly JsonObject[],
  configuration: JsonObject = {
    provider: 'hoodmagic',
    model: 'legacy-stale-name',
    modelConfigId: MODEL_CONFIG_ID,
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'reference',
  },
  mentions?: readonly JsonObject[],
): StartGenerationCommand => ({
  type: 'start_generation',
  commandId: 'command-video-v2',
  workflowId: 'workflow-video-v2',
  nodeId: 'video-node-v2',
  mediaKind: 'video',
  inputSnapshot: {
    prompt: 'Animate the mounted references.',
    references,
    ...(mentions && mentions.length > 0 ? { mentions } : {}),
  },
  configurationSnapshot: configuration,
  submittedBy: 'user',
  expectedNodeRevision: 7,
})

describe('VideoGenerationInputCompiler', () => {
  it('freezes URL-free compiled mention identities beside the canonical provider references', () => {
    const graphReference = reference('image', 0, 'image-mention')
    const mention = {
      bindingId: 'edge:edge-image-mention',
      mediaKind: 'image' as const,
      ordinal: 1,
      sourceNodeId: graphReference.sourceNodeId,
      contentIdentity: graphReference.contentIdentity,
      contentHash: graphReference.contentHash,
      bindingMode: 'follow_active' as const,
    }
    const normalized = normalizeVideoGenerationGraph(
      command(expectedBindings([graphReference]), undefined, [mention]),
      snapshot([graphReference], 'reference', [mention]),
      { ...capability, promptMaterialMentionDialect: 'seedance_at_material' },
    )

    expect(normalized?.command.inputSnapshot).toEqual({
      prompt: 'Animate the mounted references.',
      references: expectedBindings([graphReference]),
      mentions: [mention],
    })
    expect(JSON.stringify(normalized?.command.inputSnapshot)).not.toContain('hoodmagic:material-ref')
    expect(JSON.stringify(normalized?.command.inputSnapshot)).not.toContain('https://cdn.example.test')
  })

  it('rejects a mention whose frozen media identity does not match its canonical reference', () => {
    const graphReference = reference('image', 0, 'image-mismatch')
    const mention = {
      bindingId: 'edge:edge-image-mismatch',
      mediaKind: 'image' as const,
      ordinal: 1,
      sourceNodeId: graphReference.sourceNodeId,
      contentIdentity: graphReference.contentIdentity,
      contentHash: 'f'.repeat(64),
      bindingMode: 'follow_active' as const,
    }

    expect(
      normalizeVideoGenerationGraph(
        command(expectedBindings([graphReference]), undefined, [mention]),
        snapshot([graphReference], 'reference', [mention]),
        { ...capability, promptMaterialMentionDialect: 'seedance_at_material' },
      ),
    ).toBeUndefined()
  })

  it('freezes catalog-normalized V2 references without trusting legacy provider/model fields', () => {
    const graphReferences = [
      reference('image', 0, 'image-a'),
      reference('video', 1, 'video-a', 'generation_artifact'),
      reference('audio', 2, 'audio-a'),
    ]
    const normalized = normalizeVideoGenerationGraph(
      command(expectedBindings(graphReferences)),
      snapshot(graphReferences, 'reference'),
      capability,
    )

    expect(normalized).toBeDefined()
    if (!normalized) return
    expect(normalized.command.inputSnapshot).toEqual({
      prompt: 'Animate the mounted references.',
      references: expectedBindings(graphReferences),
    })
    expect(normalized.command.configurationSnapshot).toEqual({
      providerId: 'provider-video-v2',
      modelId: 'seedance-upstream-v2',
      modelConfigId: 'video-model-config-v2',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
      generationMode: 'reference',
    })
    expect(normalized.snapshot.references.map((item) => item.role)).toEqual([
      'reference_image',
      'reference_video',
      'reference_audio',
    ])
    expect(normalized.snapshot.configuration).toEqual(normalized.command.configurationSnapshot)
    expect(Object.isFrozen(normalized.command.inputSnapshot)).toBe(true)
    expect(Object.isFrozen(normalized.command.configurationSnapshot)).toBe(true)
    expect(Object.isFrozen(normalized.snapshot)).toBe(true)
    expect(Object.isFrozen(normalized.snapshot.references)).toBe(true)
    expect(videoGenerationCommandMatchesGraphSnapshot(normalized.command, normalized.snapshot)).toBe(true)
  })

  it('assigns first and last frame roles from the ordered graph, not upstream artifact roles', () => {
    const graphReferences = [reference('image', 0, 'frame-a'), reference('image', 1, 'frame-b', 'generation_artifact')]
    const normalized = normalizeVideoGenerationGraph(
      command(
        [
          {
            ...expectedBindings(graphReferences)[0],
            role: 'first_frame',
          },
          {
            ...expectedBindings(graphReferences)[1],
            role: 'last_frame',
          },
        ],
        {
          provider: 'hoodmagic',
          model: 'legacy-stale-name',
          modelConfigId: MODEL_CONFIG_ID,
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          enableWebSearch: false,
          watermark: false,
          returnLastFrame: false,
          generationMode: 'first_last_frame',
        },
      ),
      snapshot(graphReferences, 'first_last_frame'),
      capability,
    )

    expect(normalized?.snapshot.references.map((item) => item.role)).toEqual(['first_frame', 'last_frame'])
    expect(normalized && videoGenerationCommandMatchesGraphSnapshot(normalized.command, normalized.snapshot)).toBe(true)
  })

  it.each([
    ['a re-roled reference', (bindings: JsonObject[]) => [{ ...bindings[0], role: 'first_frame' }]],
    ['a re-ordered reference', (bindings: JsonObject[]) => [{ ...bindings[0], order: 1 }]],
    ['a changed identity', (bindings: JsonObject[]) => [{ ...bindings[0], contentIdentity: contentIdentity('other') }]],
    ['an injected field', (bindings: JsonObject[]) => [{ ...bindings[0], resolvedUrl: 'https://attacker.example' }]],
  ])('rejects %s', (_label, mutate) => {
    const graphReferences = [reference('image', 0, 'image-a')]
    const bindings = expectedBindings(graphReferences)
    const normalized = normalizeVideoGenerationGraph(
      command(mutate(bindings), {
        provider: 'hoodmagic',
        model: 'legacy-stale-name',
        modelConfigId: MODEL_CONFIG_ID,
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        generationMode: 'reference',
      }),
      snapshot(graphReferences, 'reference'),
      capability,
    )

    expect(normalized).toBeUndefined()
  })

  it('rejects an ambiguous legacy model claim unless its modelConfigId is the catalog identity', () => {
    const graphReferences = [reference('image', 0, 'image-a')]
    const bindings = expectedBindings(graphReferences)
    const wrongConfig = normalizeVideoGenerationGraph(
      command(bindings, {
        provider: 'hoodmagic',
        model: 'legacy-stale-name',
        modelConfigId: 'other-model-config',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        generationMode: 'reference',
      }),
      snapshot(graphReferences, 'reference'),
      capability,
    )
    const missingConfig = normalizeVideoGenerationGraph(
      command(bindings, {
        provider: 'hoodmagic',
        model: 'legacy-stale-name',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        generationMode: 'reference',
      }),
      snapshot(graphReferences, 'reference'),
      capability,
    )

    expect(wrongConfig).toBeUndefined()
    expect(missingConfig).toBeUndefined()
  })

  it('rejects an unverified legacy media locator before it can become a provider input', () => {
    const graphReferences = [{ ...reference('image', 0, 'image-a'), contentIdentity: 'asset://legacy-image' }]

    expect(
      normalizeVideoGenerationGraph(
        command(expectedBindings(graphReferences)),
        snapshot(graphReferences, 'reference'),
        capability,
      ),
    ).toBeUndefined()
  })

  it('rejects reference mode with only audio and rejects a persisted role change', () => {
    const audioOnly = [reference('audio', 0, 'audio-a')]
    expect(
      normalizeVideoGenerationGraph(command(expectedBindings(audioOnly)), snapshot(audioOnly, 'reference'), capability),
    ).toBeUndefined()

    const graphReferences = [reference('image', 0, 'image-a')]
    const normalized = normalizeVideoGenerationGraph(
      command(expectedBindings(graphReferences)),
      snapshot(graphReferences, 'reference'),
      capability,
    )
    expect(normalized).toBeDefined()
    if (!normalized) return
    const tampered = structuredClone(normalized.snapshot) as unknown as {
      references: GenerationInputReferenceSnapshot[]
    }
    const first = tampered.references[0]
    expect(first).toBeDefined()
    if (!first) return
    tampered.references = [{ ...first, role: 'last_frame' }]
    expect(
      videoGenerationCommandMatchesGraphSnapshot(normalized.command, tampered as unknown as GenerationInputSnapshot),
    ).toBe(false)
  })
})
it('keeps Canvas seed in the canonical saved configuration and rejects a changed seed claim', () => {
  const refs = [reference('image', 0, 'seed-input')]
  const graph = snapshot(refs, 'reference')
  const graphWithSeed = { ...graph, configuration: { ...graph.configuration, seed: 42 } }
  const intent = command(expectedBindings(refs))
  const claimed = { ...intent, configurationSnapshot: { ...intent.configurationSnapshot, seed: 42 } }
  const normalized = normalizeVideoGenerationGraph(claimed, graphWithSeed, capability)
  expect(normalized?.command.configurationSnapshot.seed).toBe(42)
  expect(videoGenerationCommandMatchesGraphSnapshot(normalized!.command, normalized!.snapshot)).toBe(true)
  expect(
    normalizeVideoGenerationGraph(
      { ...claimed, configurationSnapshot: { ...claimed.configurationSnapshot, seed: 43 } },
      graphWithSeed,
      capability,
    ),
  ).toBeUndefined()
})

describe('official first-frame reference freezing',()=>{
 it('derives adaptive only from Main exact-contract flag and leaves persisted preference unchanged',()=>{
  const selected={...capability,modelId:'wan2.7-r2v',videoFirstFrameRatio:'adaptive' as const}
  const graph={...snapshot([reference('image',0,'frame'),reference('image',1,'subject')],'reference'),model:{providerId:selected.providerId,modelId:selected.modelId,modelConfigId:MODEL_CONFIG_ID}}
  const original={...graph,configuration:{...graph.configuration,ratio:'16:9',bailian:{reference:{firstFrameImageIndex:0}}}}
  const input={commandId:'explicit',workflowId:original.workflowId,nodeId:original.targetNodeId,expectedNodeRevision:original.workflowRevision}
  const frozen=createMainAuthoredVideoGenerationCommand(input,original,selected)!
  expect(frozen.command.configurationSnapshot.ratio).toBe('adaptive')
  expect(frozen.snapshot.configuration.ratio).toBe('adaptive')
  expect(original.configuration.ratio).toBe('16:9')
  expect(videoGenerationCommandMatchesGraphSnapshot(frozen.command,frozen.snapshot)).toBe(true)
  const {videoFirstFrameRatio:_flag,...compatible}=selected
  expect(createMainAuthoredVideoGenerationCommand(input,original,compatible)!.command.configurationSnapshot.ratio).toBe('16:9')
 })
})

describe('official prompt-free service freezing', () => {
  it('freezes no text only for the Main contract flag without destroying the saved draft', () => {
    const selected = { ...capability, videoPromptRequirement: 'none' as const }
    const refs = [reference('image', 0, 'portrait')]
    const graph = snapshot(refs, 'first_frame')
    const originalPrompt = graph.prompt.text
    const input = { commandId: 'portrait-command', workflowId: graph.workflowId, nodeId: graph.targetNodeId, expectedNodeRevision: graph.workflowRevision }
    const frozen = createMainAuthoredVideoGenerationCommand(input, graph, selected)!
    expect(frozen.command.inputSnapshot.prompt).toBe('')
    expect(frozen.snapshot.prompt.text).toBe('')
    expect(graph.prompt.text).toBe(originalPrompt)
    expect(videoGenerationCommandMatchesGraphSnapshot(frozen.command, frozen.snapshot)).toBe(true)
    expect(createMainAuthoredVideoGenerationCommand(input, graph, capability)!.command.inputSnapshot.prompt).toBe(originalPrompt)
  })
})

describe('product reference draft compilation', () => {
  const input = {commandId:'product',workflowId:'workflow-video-v2',nodeId:'video-node-v2',expectedNodeRevision:7}
  const selected = {...capability,videoOperations:{reference:'ready',text_only:'ready'} as const}
  it('freezes prompt-only internally without changing the authored reference draft', () => {
    const graph = snapshot([], 'reference')
    const frozen = createMainAuthoredVideoGenerationCommand(input,graph,selected)!
    expect(frozen.command.configurationSnapshot.generationMode).toBe('text_only')
    expect(graph.configuration.generationMode).toBe('reference')
    expect(videoGenerationCommandMatchesGraphSnapshot(frozen.command,frozen.snapshot)).toBe(true)
    expect(createMainAuthoredVideoGenerationCommand(input,snapshot([], 'text_only'),selected)).toBeUndefined()
  })
  it('does not synthesize a first frame or downgrade audio or visual-only bindings', () => {
    expect(createMainAuthoredVideoGenerationCommand(input,snapshot([], 'reference'),{
      ...selected,videoOperations:{reference:'ready',text_only:'unsupported'},
    })).toBeUndefined()
    expect(createMainAuthoredVideoGenerationCommand(input,snapshot([reference('audio',0,'song')], 'reference'),selected)).toBeUndefined()
    const graph = snapshot([reference('image',0,'still')], 'reference')
    const frozen = createMainAuthoredVideoGenerationCommand(input,graph,selected)!
    expect(frozen.command.configurationSnapshot.generationMode).toBe('reference')
    expect(frozen.snapshot.references[0]?.role).toBe('reference_image')
  })
})
