import type { JsonObject } from '@hoodmagic/generation-core'
import {
  createPrimaryWorkflow,
  type GenerationInputSnapshot,
  type GenerationInvocationInputSnapshot,
  type WorkflowAudioGenerationNode,
  type WorkflowImageGenerationNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { assertCanvasStartCommand } from '../GenerationCanvasStartValidation'
import { commandMatchesGraphSnapshot } from '../GenerationGraphCommandSnapshot'
import {
  decodeCanonicalImageInvocationBinding,
  encodeCanonicalImageInvocationBinding,
} from '../image/ImageInvocationBindingSnapshot'
import { decodeImagePreparationInput } from '../image/ImageGenerationRequestPreparerSnapshot'
import { CanvasGenerationCommandFactory } from './CanvasGenerationCommandFactory'

const hash = 'a'.repeat(64)

const node: WorkflowImageGenerationNode = {
  id: 'image-editor',
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Image editor',
    prompt: 'Replace the selected area with a red kite.',
    providerProfileId: 'provider-1',
    modelConfigId: 'model-1',
    aspectRatio: '3:4',
    resolutionTier: '2k',
    size: '1536x2048',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    functionMode: 'image_editor',
  },
}

const snapshot: GenerationInputSnapshot = {
  workflowId: 'workflow-1',
  workflowRevision: 3,
  targetNodeId: node.id,
  outputMediaKind: 'image',
  model: { providerId: 'provider-1', modelId: 'upstream-image', modelConfigId: 'model-1' },
  prompt: {
    sourceNodeId: node.id,
    contentIdentity: 'inline:3:image-editor',
    text: 'Replace the selected area with a red kite.',
  },
  references: [],
  invocationInputs: [
    {
      kind: 'managed_input',
      role: 'image',
      order: 0,
      inputId: hash,
      contentHash: hash,
      contentIdentity: `sha256:${hash}`,
      mimeType: 'image/png',
      width: 1536,
      height: 2048,
      sizeBytes: 4096,
    },
    {
      kind: 'managed_input',
      role: 'mask',
      order: 1,
      inputId: 'b'.repeat(64),
      contentHash: 'b'.repeat(64),
      contentIdentity: `sha256:${'b'.repeat(64)}`,
      mimeType: 'image/png',
      width: 1536,
      height: 2048,
      sizeBytes: 4096,
    },
  ],
  configuration: {
    providerProfileId: 'provider-1',
    modelConfigId: 'model-1',
    aspectRatio: '3:4',
    resolutionTier: '2k',
    providerSize: '1536x2048',
    size: '1536x2048',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    capabilities: { text_to_image: true, image_to_image: true, edit: true, variation: false },
  },
}

const managedInput = (role: 'image' | 'mask', order: number, character: string): GenerationInvocationInputSnapshot => {
  const contentHash = character.repeat(64)
  return {
    kind: 'managed_input',
    role,
    order,
    inputId: contentHash,
    contentHash,
    contentIdentity: `sha256:${contentHash}`,
    mimeType: 'image/png',
    width: 1536,
    height: 2048,
    sizeBytes: 4096,
  }
}

const createImageEditorCommand = (invocationInputs: readonly GenerationInvocationInputSnapshot[]) =>
  new CanvasGenerationCommandFactory().create({
    identity: {
      commandId: 'image-editor-contract-command',
      workflowId: snapshot.workflowId,
      nodeId: node.id,
      expectedWorkflowRevision: snapshot.workflowRevision,
    },
    workflow: {
      ...createPrimaryWorkflow('project-1', '2026-01-01T00:00:00.000Z'),
      id: snapshot.workflowId,
      revision: snapshot.workflowRevision,
      nodes: [node],
    },
    node,
    snapshot: { ...snapshot, invocationInputs },
    capability: {
      providerId: 'provider-1',
      modelId: 'upstream-image',
      modelConfigId: 'model-1',
      outputMediaKind: 'image',
      acceptedInputMediaKinds: ['image'],
    },
  })

const sourceBindings = [
  {
    name: 'managed input',
    source: managedInput('image', 0, 'a'),
  },
  {
    name: 'generation artifact',
    source: {
      kind: 'generation_artifact',
      origin: 'provider_generation',
      role: 'image',
      order: 0,
      artifactId: 'generation-artifact-source',
      runId: 'generation-run-source',
      contentHash: 'b'.repeat(64),
      contentIdentity: `sha256:${'b'.repeat(64)}`,
    },
  },
  {
    name: 'uploaded asset',
    source: {
      kind: 'asset',
      origin: 'uploaded_asset',
      role: 'image',
      order: 0,
      assetId: 'uploaded-asset-source',
      contentHash: 'c'.repeat(64),
      contentIdentity: `sha256:${'c'.repeat(64)}`,
    },
  },
  {
    name: 'legacy artifact',
    source: {
      kind: 'legacy_artifact',
      role: 'image',
      order: 0,
      legacyArtifactId: 'legacy-artifact-source',
      contentHash: 'd'.repeat(64),
      contentIdentity: `sha256:${'d'.repeat(64)}`,
    },
  },
] satisfies readonly { name: string; source: GenerationInvocationInputSnapshot }[]

const assetSource = sourceBindings[2]?.source as GenerationInvocationInputSnapshot
const providerSource = sourceBindings[1]?.source as GenerationInvocationInputSnapshot
const contractTamperCases = [
  {
    name: 'missing asset origin',
    source: assetSource,
    tamper: (binding: Record<string, unknown>) => Reflect.deleteProperty(binding, 'origin'),
  },
  {
    name: 'missing provider origin',
    source: providerSource,
    tamper: (binding: Record<string, unknown>) => Reflect.deleteProperty(binding, 'origin'),
  },
  {
    name: 'missing contentHash',
    source: providerSource,
    tamper: (binding: Record<string, unknown>) => Reflect.deleteProperty(binding, 'contentHash'),
  },
  {
    name: 'hash and contentIdentity mismatch',
    source: providerSource,
    tamper: (binding: Record<string, unknown>) => {
      binding.contentIdentity = `sha256:${'f'.repeat(64)}`
    },
  },
  {
    name: 'asset origin tampering',
    source: assetSource,
    tamper: (binding: Record<string, unknown>) => {
      binding.origin = 'provider_generation'
    },
  },
  {
    name: 'provider origin tampering',
    source: providerSource,
    tamper: (binding: Record<string, unknown>) => {
      binding.origin = 'uploaded_asset'
    },
  },
] satisfies readonly {
  name: string
  source: GenerationInvocationInputSnapshot
  tamper: (binding: Record<string, unknown>) => unknown
}[]

const videoNode: WorkflowVideoGenerationNode = {
  id: 'video-node',
  type: 'video_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Video',
    prompt: '',
    modelConfigId: 'video-model-1',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'reference',
  },
}

const videoSnapshot: GenerationInputSnapshot = {
  workflowId: 'workflow-video-1',
  workflowRevision: 4,
  targetNodeId: videoNode.id,
  outputMediaKind: 'video',
  model: { providerId: 'video-provider-1', modelId: 'seedance-2', modelConfigId: 'video-model-1' },
  prompt: {
    sourceNodeId: 'txt-b',
    artifactId: 'text-artifact-b',
    runId: 'text-run-b',
    contentIdentity: `sha256:${'c'.repeat(64)}`,
    text: 'A leaf moves in a breeze.',
  },
  references: [
    {
      sourceNodeId: 'image-node',
      sourcePortId: 'image',
      targetPortId: 'referenceImages',
      source: { kind: 'generation_artifact', runId: 'image-run-1', artifactId: 'image-artifact-1' },
      origin: 'provider_generation',
      mediaKind: 'image',
      artifactId: 'image-artifact-1',
      runId: 'image-run-1',
      contentIdentity: `sha256:${'d'.repeat(64)}`,
      contentHash: 'd'.repeat(64),
      role: 'reference_image',
      order: 0,
      edgeId: 'image-to-video',
    },
  ],
  invocationInputs: [],
  configuration: {
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'reference',
  },
}

const audioNode: WorkflowAudioGenerationNode = {
  id: 'audio-node',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio',
    prompt: 'Create a short audio cue.',
    modelConfigId: 'audio-model-1',
    providerId: '',
    model: 'Reviewed Seed Audio',
    parameterState: {
      schemaId: 'volcengine_seed_audio_v1',
      values: {},
    },
  },
}

const audioSnapshot: GenerationInputSnapshot = {
  workflowId: 'workflow-audio-1',
  workflowRevision: 6,
  targetNodeId: audioNode.id,
  outputMediaKind: 'audio',
  model: {
    providerId: 'audio-provider-1',
    modelId: 'seed-audio-1.0',
    modelConfigId: 'audio-model-1',
  },
  prompt: {
    sourceNodeId: audioNode.id,
    contentIdentity: 'inline:6:audio-node',
    text: audioNode.data.prompt,
  },
  references: [],
  invocationInputs: [],
  configuration: {},
}

const audioCapability = (executionConfiguration: Readonly<Record<string, unknown>>) => ({
  providerId: 'audio-provider-1',
  modelId: 'seed-audio-1.0',
  modelConfigId: 'audio-model-1',
  outputMediaKind: 'audio' as const,
  acceptedInputMediaKinds: [],
  executionConfiguration,
})

const activeAudioExecutionConfiguration: Readonly<Record<string, unknown>> = Object.freeze({
  modelConfigId: 'audio-model-1',
  providerConnectionId: 'audio-connection-1',
  adapterId: 'volcengine.seed-audio',
  contractVersion: 1,
  upstreamModel: 'seed-audio-1.0',
  capabilities: Object.freeze({
    operation: 'audio_generation',
    maxInputChars: 3000,
    maxOutputDurationSeconds: 120,
    maxImageReferences: 1,
    maxAudioReferences: 3,
    allowsMixedReferences: false,
  }),
})

const createAudioCommand = (executionConfiguration = activeAudioExecutionConfiguration) =>
  new CanvasGenerationCommandFactory().create({
    identity: {
      commandId: 'audio-command-1',
      workflowId: audioSnapshot.workflowId,
      nodeId: audioNode.id,
      expectedWorkflowRevision: audioSnapshot.workflowRevision,
    },
    workflow: {
      ...createPrimaryWorkflow('project-audio-1', '2026-09-04T00:00:00.000Z'),
      id: audioSnapshot.workflowId,
      revision: audioSnapshot.workflowRevision,
      nodes: [audioNode],
    },
    node: audioNode,
    snapshot: audioSnapshot,
    capability: audioCapability(executionConfiguration),
  })

describe('CanvasGenerationCommandFactory', () => {
  it('submits lyrics-only Fun-Music without inventing a prompt and keeps the immutable lyrics snapshot', () => {
    const musicNode: WorkflowAudioGenerationNode = {
      ...audioNode,
      data: {
        ...audioNode.data,
        prompt: '',
        audioIntent: 'music',
        audioContent: { lyrics: 'A chorus under the stars', instrumental: false, musicInputMode: 'lyrics' },
        parameterState: { schemaId: 'bailian_fun_music_v1', values: {} },
      },
    }
    const musicSnapshot: GenerationInputSnapshot = {
      ...audioSnapshot,
      model: { ...audioSnapshot.model, modelId: 'fun-music-v1' },
      prompt: { ...audioSnapshot.prompt, text: '' },
    }
    const workflow = {
      ...createPrimaryWorkflow('project-audio-lyrics', '2026-09-23T00:00:00.000Z'),
      id: musicSnapshot.workflowId,
      revision: musicSnapshot.workflowRevision,
      nodes: [musicNode],
    }
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'lyrics-only-command',
        workflowId: musicSnapshot.workflowId,
        nodeId: musicNode.id,
        expectedWorkflowRevision: musicSnapshot.workflowRevision,
      },
      workflow,
      node: musicNode,
      snapshot: musicSnapshot,
      capability: {
        providerId: musicSnapshot.model.providerId,
        modelId: 'fun-music-v1',
        modelConfigId: 'audio-model-1',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: [],
        executionConfiguration: {
          modelConfigId: 'audio-model-1',
          providerConnectionId: 'audio-connection-1',
          adapterId: 'bailian.fun-music',
          contractVersion: 1,
          upstreamModel: 'fun-music-v1',
          capabilities: {
            operation: 'audio_generation', maxInputChars: 2_000, maxOutputDurationSeconds: 600,
            maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false,
          },
        },
      },
    })
    expect(command.inputSnapshot.prompt).toBe('')
    expect(command.inputSnapshot.creation).toMatchObject({
      intent: 'music', musicInputMode: 'lyrics', lyrics: musicNode.data.audioContent?.lyrics,
    })
    expect(commandMatchesGraphSnapshot(command, musicSnapshot)).toBe(true)
    expect(() => assertCanvasStartCommand(command, workflow)).not.toThrow()
  })

  it('creates V5-only audio snapshots bound to a model, connection, and adapter contract', () => {
    const command = createAudioCommand()

    expect(command.inputSnapshot).toEqual({
      version: 3,
      prompt: 'Create a short audio cue.',
      creation: { intent: 'speech' },
      modelConfigId: 'audio-model-1',
      providerConnectionId: 'audio-connection-1',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
      upstreamModel: 'seed-audio-1.0',
      capabilityFingerprint: expect.any(String),
      parameterState: {
        schemaId: 'volcengine_seed_audio_v1',
        values: { speaker: '__none__',
          format: 'mp3',
          sampleRate: 44100,
          speechRate: 0,
          loudnessRate: 0,
          pitchRate: 0,
          enableSubtitle: false,
        },
      },
      references: [],
    })
    expect(command.configurationSnapshot).toEqual({
      modelConfigId: 'audio-model-1',
      providerConnectionId: 'audio-connection-1',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
      upstreamModel: 'seed-audio-1.0',
      capabilityFingerprint: expect.any(String),
      parameterSchemaId: 'volcengine_seed_audio_v1',
      parameterState: {
        schemaId: 'volcengine_seed_audio_v1',
        values: { speaker: '__none__',
          format: 'mp3',
          sampleRate: 44100,
          speechRate: 0,
          loudnessRate: 0,
          pitchRate: 0,
          enableSubtitle: false,
        },
      },
      capabilities: {
        operation: 'audio_generation',
        maxInputChars: 3000,
        maxOutputDurationSeconds: 120,
        maxImageReferences: 1,
        maxAudioReferences: 3,
        allowsMixedReferences: false,
        parameterSchemaId: 'volcengine_seed_audio_v1',
        referencePolicy: {
          acceptedMedia: ['image', 'audio'],
          maxByMedia: { image: 1, audio: 3 },
          maxBytesPerReference: 10 * 1024 * 1024,
          maxAudioDurationSeconds: 30,
          imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
          audioFormats: ['mp3', 'wav', 'opus'],
          allowsMixedMedia: false,
        },
      },
    })
    expect(JSON.stringify({ input: command.inputSnapshot, configuration: command.configurationSnapshot })).not.toMatch(
      /providerId|protocol|credential|baseUrl|contentHash|base64/iu,
    )
    expect(commandMatchesGraphSnapshot(command, audioSnapshot)).toBe(true)
    expect(() =>
      assertCanvasStartCommand(command, {
        ...createPrimaryWorkflow('project-audio-1', '2026-09-04T00:00:00.000Z'),
        id: audioSnapshot.workflowId,
        revision: audioSnapshot.workflowRevision,
        nodes: [audioNode],
      }),
    ).not.toThrow()
  })

  it('rejects a forged creation payload even when the model, prompt, and graph identities match', () => {
    const command = createAudioCommand()
    const tampered = {
      ...command,
      inputSnapshot: { ...command.inputSnapshot, creation: { intent: 'speech', lyrics: 'injected' } },
    }
    expect(() => assertCanvasStartCommand(tampered, {
      ...createPrimaryWorkflow('project-audio-1', '2026-09-04T00:00:00.000Z'),
      id: audioSnapshot.workflowId,
      revision: audioSnapshot.workflowRevision,
      nodes: [audioNode],
    })).toThrow('creation snapshot')
  })

  it('matches a compact V5 audio reference against the immutable Main graph identity', () => {
    const referencedSnapshot: GenerationInputSnapshot = {
      ...audioSnapshot,
      references: [
        {
          sourceNodeId: 'image-source',
          sourcePortId: 'image',
          targetPortId: 'referenceImages',
          source: { kind: 'asset', assetId: 'image-asset-1' },
          origin: 'uploaded_asset',
          mediaKind: 'image',
          assetId: 'image-asset-1',
          contentIdentity: `sha256:${'e'.repeat(64)}`,
          contentHash: 'e'.repeat(64),
          role: 'reference_image',
          order: 0,
          edgeId: 'image-to-audio',
          bindingId: 'edge:image-to-audio',
          bindingMode: 'follow_active',
        },
      ],
    }
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'audio-reference-command-1',
        workflowId: referencedSnapshot.workflowId,
        nodeId: audioNode.id,
        expectedWorkflowRevision: referencedSnapshot.workflowRevision,
      },
      workflow: {
        ...createPrimaryWorkflow('project-audio-1', '2026-09-04T00:00:00.000Z'),
        id: referencedSnapshot.workflowId,
        revision: referencedSnapshot.workflowRevision,
        nodes: [audioNode],
      },
      node: audioNode,
      snapshot: referencedSnapshot,
      capability: audioCapability(activeAudioExecutionConfiguration),
    })

    expect(command.inputSnapshot.references).toEqual([
      {
        source: { kind: 'asset', assetId: 'image-asset-1' },
        origin: 'uploaded_asset',
        mediaKind: 'image',
        order: 0,
      },
    ])
    expect(commandMatchesGraphSnapshot(command, referencedSnapshot)).toBe(true)
    expect(() =>
      assertCanvasStartCommand(command, {
        ...createPrimaryWorkflow('project-audio-1', '2026-09-04T00:00:00.000Z'),
        id: referencedSnapshot.workflowId,
        revision: referencedSnapshot.workflowRevision,
        nodes: [audioNode],
      }),
    ).not.toThrow()
    expect(
      commandMatchesGraphSnapshot(
        {
          ...command,
          inputSnapshot: {
            ...command.inputSnapshot,
            references: [
              {
                source: { kind: 'asset', assetId: 'other-image-asset' },
                origin: 'uploaded_asset',
                mediaKind: 'image',
                order: 0,
              },
            ],
          },
        },
        referencedSnapshot,
      ),
    ).toBe(false)
  })

  it.each(['openai-speech', 'hoodmagic-speech'] as const)(
    'rejects the retired %s audio protocol instead of creating a new Canvas run',
    (protocol) => {
      expect(() =>
        createAudioCommand({
          ...(activeAudioExecutionConfiguration as unknown as Record<string, unknown>),
          protocol,
        } as never),
      ).toThrow(
        expect.objectContaining({
          code: 'model_protocol_retired',
        }),
      )
    },
  )

  it('rejects the former Volcengine audio protocol rather than treating it as the active V5 adapter', () => {
    expect(() =>
      createAudioCommand({
        ...(activeAudioExecutionConfiguration as unknown as Record<string, unknown>),
        protocol: 'volcengine-audio-generation',
      } as never),
    ).toThrow(expect.objectContaining({ code: 'model_unconfigured' }))
  })

  it('rejects the retired video protocol before it reaches a Canvas video command', () => {
    const workflow = {
      ...createPrimaryWorkflow('project-video-retired', '2026-09-04T00:00:00.000Z'),
      id: videoSnapshot.workflowId,
      revision: videoSnapshot.workflowRevision,
      nodes: [videoNode],
    }

    expect(() =>
      new CanvasGenerationCommandFactory().create({
        identity: {
          commandId: 'retired-video-command',
          workflowId: videoSnapshot.workflowId,
          nodeId: videoNode.id,
          expectedWorkflowRevision: videoSnapshot.workflowRevision,
        },
        workflow,
        node: videoNode,
        snapshot: videoSnapshot,
        capability: {
          providerId: 'video-provider-1',
          modelId: 'retired-video',
          modelConfigId: 'retired-video-model-1',
          outputMediaKind: 'video',
          acceptedInputMediaKinds: ['image'],
          executionConfiguration: { protocol: 'hoodmagic-openai-video' },
        },
      }),
    ).toThrow(expect.objectContaining({ code: 'model_protocol_retired' }))
  })

  it.each(sourceBindings)(
    'round-trips a $name source with a managed mask through the shared producer and decoder contract',
    ({ source }) => {
      const mask = managedInput('mask', 1, 'e')
      const command = createImageEditorCommand([source, mask])
      const producedMode = command.inputSnapshot.mode as Record<string, unknown>

      expect(producedMode).toEqual({
        type: 'edit',
        image: encodeCanonicalImageInvocationBinding(source),
        mask: encodeCanonicalImageInvocationBinding(mask),
      })
      expect(decodeCanonicalImageInvocationBinding(producedMode.image, 'inputSnapshot.mode.image')).toEqual(source)
      expect(decodeCanonicalImageInvocationBinding(producedMode.mask, 'inputSnapshot.mode.mask')).toEqual(mask)

      const decoded = decodeImagePreparationInput(command.inputSnapshot)
      expect(decoded.mode.type).toBe('edit')
      if (decoded.mode.type !== 'edit') return
      expect(decoded.mode.image).toEqual(source)
      expect(decoded.mode.mask).toEqual(mask)
      expect([
        [decoded.mode.image.role, decoded.mode.image.order],
        [decoded.mode.mask?.role, decoded.mode.mask?.order],
      ]).toEqual([
        ['image', 0],
        ['mask', 1],
      ])
    },
  )

  it.each(contractTamperCases)('fails closed for $name after factory production', ({ source, tamper }) => {
    const command = createImageEditorCommand([source, managedInput('mask', 1, 'e')])
    const tamperedInput = structuredClone(command.inputSnapshot) as {
      mode: { image: Record<string, unknown> }
    }
    tamper(tamperedInput.mode.image)

    expect(() => decodeCanonicalImageInvocationBinding(tamperedInput.mode.image, 'inputSnapshot.mode.image')).toThrow(
      TypeError,
    )
    expect(() => decodeImagePreparationInput(tamperedInput as unknown as JsonObject)).toThrow()
  })

  it('preserves the complete Main-owned image runtime binding in the accepted command', () => {
    const capabilityFingerprint = 'c'.repeat(64)
    const configuration = {
      ...snapshot.configuration,
      providerConnectionId: 'connection-image-1',
      adapterId: 'openai.images',
      contractVersion: 1,
      upstreamModel: 'upstream-image',
      capabilityFingerprint,
    }
    const fullSnapshot = { ...snapshot, configuration }
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'image-runtime-binding-command',
        workflowId: snapshot.workflowId,
        nodeId: node.id,
        expectedWorkflowRevision: snapshot.workflowRevision,
      },
      workflow: {
        ...createPrimaryWorkflow('project-1', '2026-01-01T00:00:00.000Z'),
        id: snapshot.workflowId,
        revision: snapshot.workflowRevision,
        nodes: [node],
      },
      node,
      snapshot: fullSnapshot,
      capability: {
        providerId: 'provider-1',
        modelId: 'upstream-image',
        modelConfigId: 'model-1',
        outputMediaKind: 'image',
        acceptedInputMediaKinds: ['image'],
        executionConfiguration: configuration,
      },
    })

    expect(command.configurationSnapshot).toMatchObject({
      providerProfileId: 'provider-1',
      modelConfigId: 'model-1',
      providerConnectionId: 'connection-image-1',
      adapterId: 'openai.images',
      contractVersion: 1,
      upstreamModel: 'upstream-image',
      capabilityFingerprint,
    })
    expect(commandMatchesGraphSnapshot(command, fullSnapshot)).toBe(true)
  })

  it.each(['minimax.images', 'volcengine.ark-images'] as const)(
    'accepts the reviewed %s image binding only when it matches the Main capability',
    (adapterId) => {
      const capabilityFingerprint = adapterId === 'minimax.images' ? 'd'.repeat(64) : 'e'.repeat(64)
      const upstreamModel = adapterId === 'minimax.images' ? 'image-01' : 'doubao-seedream-5-0-pro-260628'
      const configuration = {
        ...snapshot.configuration,
        providerConnectionId: `connection-${adapterId}`,
        adapterId,
        contractVersion: 1,
        upstreamModel,
        capabilityFingerprint,
      }
      const fullSnapshot = {
        ...snapshot,
        model: { ...snapshot.model, modelId: upstreamModel },
        configuration,
      }
      const command = new CanvasGenerationCommandFactory().create({
        identity: {
          commandId: `image-runtime-${adapterId}`,
          workflowId: snapshot.workflowId,
          nodeId: node.id,
          expectedWorkflowRevision: snapshot.workflowRevision,
        },
        workflow: {
          ...createPrimaryWorkflow('project-1', '2026-01-01T00:00:00.000Z'),
          id: snapshot.workflowId,
          revision: snapshot.workflowRevision,
          nodes: [node],
        },
        node,
        snapshot: fullSnapshot,
        capability: {
          providerId: 'provider-1',
          modelId: upstreamModel,
          modelConfigId: 'model-1',
          outputMediaKind: 'image',
          acceptedInputMediaKinds: [],
          executionConfiguration: configuration,
        },
      })

      expect(command.configurationSnapshot).toMatchObject({
        providerConnectionId: `connection-${adapterId}`,
        adapterId,
        upstreamModel,
        capabilityFingerprint,
      })
    },
  )

  it('keeps the source asset hash and origin in a decodable direct image-to-image command', () => {
    const directNode: WorkflowImageGenerationNode = {
      ...node,
      id: 'image-source',
      data: { ...node.data, functionMode: 'generate' },
    }
    const contentHash = 'e'.repeat(64)
    const directSnapshot: GenerationInputSnapshot = {
      ...snapshot,
      targetNodeId: directNode.id,
      references: [
        {
          sourceNodeId: directNode.id,
          sourcePortId: 'image',
          targetPortId: 'referenceImages',
          source: { kind: 'asset', assetId: 'uploaded-image-1' },
          origin: 'uploaded_asset',
          mediaKind: 'image',
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
          role: 'source_asset',
          order: 0,
          assetId: 'uploaded-image-1',
        },
      ],
      invocationInputs: [],
    }

    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'image-source-command',
        workflowId: directSnapshot.workflowId,
        nodeId: directNode.id,
        expectedWorkflowRevision: directSnapshot.workflowRevision,
      },
      workflow: {
        ...createPrimaryWorkflow('project-1', '2026-01-01T00:00:00.000Z'),
        id: directSnapshot.workflowId,
        revision: directSnapshot.workflowRevision,
        nodes: [directNode],
      },
      node: directNode,
      snapshot: directSnapshot,
      capability: {
        providerId: 'provider-1',
        modelId: 'upstream-image',
        modelConfigId: 'model-1',
        outputMediaKind: 'image',
        acceptedInputMediaKinds: ['image'],
      },
    })

    expect(command.inputSnapshot).toEqual({
      prompt: snapshot.prompt.text,
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'asset',
          assetId: 'uploaded-image-1',
          origin: 'uploaded_asset',
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
        },
      },
    })

    expect(decodeImagePreparationInput(command.inputSnapshot)).toEqual({
      prompt: snapshot.prompt.text,
      mode: {
        type: 'image_to_image',
        input: {
          kind: 'asset',
          assetId: 'uploaded-image-1',
          origin: 'uploaded_asset',
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
        },
      },
    })

    expect(commandMatchesGraphSnapshot(command, directSnapshot)).toBe(true)
    const mode = command.inputSnapshot.mode as Record<string, unknown>
    const binding = mode.input as Record<string, unknown>
    for (const patch of [
      { contentHash: 'f'.repeat(64) },
      { origin: 'provider_generation' },
      { role: 'reference_image' },
      { order: 1 },
      { role: 'image', order: 0 },
      { kind: 'generation_artifact', runId: 'other-run', artifactId: 'other-artifact' },
    ]) {
      const tampered = {
        ...command,
        inputSnapshot: { ...command.inputSnapshot, mode: { ...mode, input: { ...binding, ...patch } } },
      }
      expect(commandMatchesGraphSnapshot(tampered, directSnapshot)).toBe(false)
    }
  })

  it('compiles durable masked-editor identities to a Main-authored edit command with fixed pixels', () => {
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'command-1',
        workflowId: 'workflow-1',
        nodeId: node.id,
        expectedWorkflowRevision: 3,
      },
      workflow: { ...createPrimaryWorkflow('project-1', '2026-01-01T00:00:00.000Z'), id: 'workflow-1', revision: 3 },
      node,
      snapshot,
      capability: {
        providerId: 'provider-1',
        modelId: 'upstream-image',
        modelConfigId: 'model-1',
        outputMediaKind: 'image',
        acceptedInputMediaKinds: ['image'],
      },
    })

    expect(command.inputSnapshot).toMatchObject({
      prompt: snapshot.prompt.text,
      mode: {
        type: 'edit',
        image: { kind: 'managed_input', inputId: hash },
        mask: { kind: 'managed_input', inputId: 'b'.repeat(64) },
      },
    })
    expect(command.configurationSnapshot).toMatchObject({
      aspectRatio: '3:4',
      resolutionTier: '2k',
      providerSize: '1536x2048',
      size: '1536x2048',
    })
  })

  it('preserves the Main-authored video graph snapshot for the identity-only Canvas start boundary', () => {
    const workflow = {
      ...createPrimaryWorkflow('project-video-1', '2026-08-10T00:00:00.000Z'),
      id: videoSnapshot.workflowId,
      revision: videoSnapshot.workflowRevision,
      nodes: [videoNode],
    }
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'video-command-1',
        workflowId: videoSnapshot.workflowId,
        nodeId: videoNode.id,
        expectedWorkflowRevision: videoSnapshot.workflowRevision,
      },
      workflow,
      node: videoNode,
      snapshot: videoSnapshot,
      capability: {
        providerId: 'video-provider-1',
        modelId: 'seedance-2',
        modelConfigId: 'video-model-1',
        outputMediaKind: 'video',
        acceptedInputMediaKinds: ['image'],
      },
    })

    expect(command.graphSnapshot).toMatchObject({
      workflowId: videoSnapshot.workflowId,
      workflowRevision: videoSnapshot.workflowRevision,
      targetNodeId: videoNode.id,
      outputMediaKind: 'video',
      prompt: videoSnapshot.prompt,
      references: [
        expect.objectContaining({
          artifactId: 'image-artifact-1',
          contentIdentity: `sha256:${'d'.repeat(64)}`,
          runId: 'image-run-1',
          role: 'reference_image',
        }),
      ],
      configuration: expect.objectContaining({
        generationMode: 'reference',
        modelConfigId: 'video-model-1',
        modelId: 'seedance-2',
        providerId: 'video-provider-1',
      }),
    })
    expect(() => assertCanvasStartCommand(command, workflow)).not.toThrow()
  })

  it('preserves a verified video node sourceAsset as the direct order-zero video material', () => {
    const contentHash = 'f'.repeat(64)
    const directVideoNode: WorkflowVideoGenerationNode = {
      ...videoNode,
      id: 'video-direct-source',
      data: {
        ...videoNode.data,
        sourceAsset: {
          assetId: 'uploaded-video-1',
          assetUrl: 'hoodmagic-media://asset/uploaded-video-1',
          name: 'Uploaded video',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
    }
    const directSnapshot: GenerationInputSnapshot = {
      ...videoSnapshot,
      targetNodeId: directVideoNode.id,
      references: [
        {
          sourceNodeId: directVideoNode.id,
          sourcePortId: 'video',
          targetPortId: 'referenceVideos',
          source: { kind: 'asset', assetId: 'uploaded-video-1' },
          origin: 'uploaded_asset',
          mediaKind: 'video',
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
          role: 'source_asset',
          order: 0,
          assetId: 'uploaded-video-1',
        },
      ],
    }
    const workflow = {
      ...createPrimaryWorkflow('project-video-direct', '2026-08-10T00:00:00.000Z'),
      id: directSnapshot.workflowId,
      revision: directSnapshot.workflowRevision,
      nodes: [directVideoNode],
    }
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'video-direct-source-command',
        workflowId: directSnapshot.workflowId,
        nodeId: directVideoNode.id,
        expectedWorkflowRevision: directSnapshot.workflowRevision,
      },
      workflow,
      node: directVideoNode,
      snapshot: directSnapshot,
      capability: {
        providerId: 'video-provider-1',
        modelId: 'seedance-2',
        modelConfigId: 'video-model-1',
        outputMediaKind: 'video',
        acceptedInputMediaKinds: ['image', 'video', 'audio'],
      },
    })

    expect(command.inputSnapshot).toEqual({
      prompt: videoSnapshot.prompt.text,
      references: [
        {
          kind: 'asset',
          assetId: 'uploaded-video-1',
          origin: 'uploaded_asset',
          contentIdentity: `sha256:${contentHash}`,
          contentHash,
          mediaKind: 'video',
          role: 'reference_video',
          order: 0,
        },
      ],
    })
    expect(command.graphSnapshot).toMatchObject({
      references: [
        {
          source: { kind: 'asset', assetId: 'uploaded-video-1' },
          origin: 'uploaded_asset',
          mediaKind: 'video',
          contentHash,
          order: 0,
        },
      ],
    })
  })
})

describe('frozen native video-to-image and image advanced options',()=>{
 const receipt='37f8e64e-0121-43d1-adef-427e912f02ed'
 const make=(advancedOptions:Record<string,unknown>)=>{
  const {functionMode:_mode,...data}=node.data
  const videoNode:WorkflowImageGenerationNode={...node,data:{...data}}
  const next:GenerationInputSnapshot={...snapshot,invocationInputs:[],configuration:{...snapshot.configuration,advancedOptions,capabilities:{text_to_image:true,image_to_image:true,video_to_image:true,edit:false,variation:false}}}
  const command=new CanvasGenerationCommandFactory().create({identity:{commandId:'video-image',workflowId:snapshot.workflowId,nodeId:node.id,expectedWorkflowRevision:snapshot.workflowRevision},workflow:{...createPrimaryWorkflow('project-1','2026-01-01T00:00:00.000Z'),id:snapshot.workflowId,revision:snapshot.workflowRevision,nodes:[videoNode]},node:videoNode,snapshot:next,capability:{providerId:'provider-1',modelId:'upstream-image',modelConfigId:'model-1',outputMediaKind:'image',acceptedInputMediaKinds:['image']}})
  return {command,snapshot:next}
 }
 it('keeps explicit mode and same opaque receipt in the authoritative graph snapshot',()=>{
  const result=make({videoInputReceipt:receipt})
  expect(result.command.inputSnapshot.mode).toEqual({type:'video_to_image',videoInputReceipt:receipt})
  expect(commandMatchesGraphSnapshot(result.command,result.snapshot)).toBe(true)
  expect(commandMatchesGraphSnapshot({...result.command,inputSnapshot:{...result.command.inputSnapshot,mode:{type:'text_to_image'}}},result.snapshot)).toBe(false)
  expect(commandMatchesGraphSnapshot({...result.command,configurationSnapshot:{...result.command.configurationSnapshot,advancedOptions:{videoInputReceipt:'47f8e64e-0121-43d1-adef-427e912f02ed'}}},result.snapshot)).toBe(false)
 })
 it('preserves existing image advanced parameters but rejects mutation rather than rejecting all advanced controls',()=>{
  const result=make({background:'opaque',stream:true,partialImages:1})
  expect(commandMatchesGraphSnapshot(result.command,result.snapshot)).toBe(true)
  expect(commandMatchesGraphSnapshot({...result.command,configurationSnapshot:{...result.command.configurationSnapshot,advancedOptions:{background:'transparent'}}},result.snapshot)).toBe(false)
 })
})
