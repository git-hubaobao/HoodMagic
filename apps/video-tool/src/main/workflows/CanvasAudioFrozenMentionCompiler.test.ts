import {
  type CanvasCatalogModelCapability,
  compileWorkflowMaterialMentions,
  createPrimaryWorkflow,
  encodeWorkflowMaterialMention,
  type GenerationInputSnapshot,
  type WorkflowMaterialMentionReference,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { CanvasGenerationCommandFactory } from '../features/generation/canvas/CanvasGenerationCommandFactory'
import { commandMatchesGraphSnapshot } from '../features/generation/GenerationGraphCommandSnapshot'

import {
  type CanvasAudioFrozenMentionError,
  compileCanvasAudioFrozenMentions,
} from './CanvasAudioFrozenMentionCompiler'

const reference = (id: string, order: number): GenerationInputSnapshot['references'][number] => {
  const hash = String(order + 1).repeat(64)
  return {
    bindingId: `edge:${id}`,
    bindingMode: 'pinned',
    edgeId: id,
    sourceNodeId: `source-${id}`,
    sourcePortId: 'audio',
    targetPortId: 'referenceAudios',
    source: { kind: 'generation_artifact', runId: `run-${id}`, artifactId: `artifact-${id}` },
    runId: `run-${id}`,
    artifactId: `artifact-${id}`,
    origin: 'provider_generation',
    mediaKind: 'audio',
    contentIdentity: `sha256:${hash}`,
    contentHash: hash,
    role: 'reference_audio',
    order,
  }
}

const capability = (adapterId: 'volcengine.seed-audio' | 'bailian.qwen-audio'): CanvasCatalogModelCapability => ({
  providerId: 'arbitrary-configured-provider',
  modelId: adapterId === 'volcengine.seed-audio' ? 'seed-audio-1.0' : 'qwen-audio-3.1-tts-next',
  modelConfigId: 'exact-audio-model',
  outputMediaKind: 'audio',
  acceptedInputMediaKinds: ['audio'],
  promptMaterialMentionDialect: 'ordered_audio_mentions',
  executionConfiguration: {
    modelConfigId: 'exact-audio-model',
    providerConnectionId: 'exact-connection',
    adapterId,
    upstreamModel: adapterId === 'volcengine.seed-audio' ? 'seed-audio-1.0' : 'qwen-audio-3.1-tts-next',
    contractVersion: 1,
    capabilities: {
      operation: 'audio_generation',
      maxInputChars: 3000,
      maxOutputDurationSeconds: 120,
      maxImageReferences: adapterId === 'volcengine.seed-audio' ? 1 : 0,
      maxAudioReferences: 3,
      allowsMixedReferences: false,
    },
  },
})

const fixture = (
  adapterId: 'volcengine.seed-audio' | 'bailian.qwen-audio' = 'volcengine.seed-audio',
  sourcePrompt = `Start ${encodeWorkflowMaterialMention('edge:second')} then ${encodeWorkflowMaterialMention('edge:first')} and repeat ${encodeWorkflowMaterialMention('edge:second')}.`,
) => {
  const references = [reference('first', 0), reference('second', 1)]
  const frozen = compileWorkflowMaterialMentions({
    text: sourcePrompt,
    dialect: 'ordered_audio_mentions',
    references: references as WorkflowMaterialMentionReference[],
    allowLegacyAssetMarkers: false,
  })
  const model = capability(adapterId)
  const snapshot: GenerationInputSnapshot = {
    workflowId: 'workflow',
    workflowRevision: 7,
    targetNodeId: 'target-audio',
    outputMediaKind: 'audio',
    model: {
      providerId: model.providerId,
      modelId: model.modelId,
      ...(model.modelConfigId ? { modelConfigId: model.modelConfigId } : {}),
    },
    prompt: {
      sourceNodeId: 'target-audio',
      contentIdentity: 'inline:7:target-audio',
      text: frozen.text,
      mentions: frozen.mentions,
      dialect: 'ordered_audio_mentions',
    },
    references,
    invocationInputs: [],
    configuration: {},
  }
  return { sourcePrompt, snapshot, capability: model }
}

const errorCode = (run: () => unknown, code: CanvasAudioFrozenMentionError['code']) =>
  expect(run).toThrowError(expect.objectContaining({ code }))

describe('compileCanvasAudioFrozenMentions', () => {
  it.each([
    ['volcengine.seed-audio', 'Start @音频2 then @音频1 and repeat @音频2.'],
    ['bailian.qwen-audio', 'Start @voice2 then @voice1 and repeat @voice2.'],
  ] as const)('freezes the %s provider prompt in the executable Canvas command', (adapterId, expected) => {
    const sample = fixture(adapterId)
    const workflow = createPrimaryWorkflow('project-audio-mention', '2026-09-23T00:00:00.000Z')
    const node = {
      id: sample.snapshot.targetNodeId,
      type: 'audio_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio', prompt: sample.sourcePrompt,
        providerId: sample.capability.providerId, model: sample.capability.modelId,
        modelConfigId: sample.capability.modelConfigId ?? 'exact-audio-model',
        audioIntent: 'speech' as const,
        parameterState: {
          schemaId: adapterId === 'volcengine.seed-audio'
            ? 'volcengine_seed_audio_v1'
            : 'bailian_qwen_audio_v1',
          values: {},
        },
      },
    }
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: `command-${adapterId}`,
        workflowId: sample.snapshot.workflowId,
        nodeId: node.id,
        expectedWorkflowRevision: sample.snapshot.workflowRevision,
      },
      workflow: {
        ...workflow,
        id: sample.snapshot.workflowId,
        revision: sample.snapshot.workflowRevision,
        nodes: [node],
      },
      node,
      snapshot: sample.snapshot,
      capability: sample.capability,
    })
    expect(command.inputSnapshot.prompt).toBe(expected)
    expect((command.graphSnapshot?.prompt as { text: string }).text).toBe(expected)
    expect(commandMatchesGraphSnapshot(command,
      command.graphSnapshot as unknown as GenerationInputSnapshot)).toBe(true)
  })
  it.each([
    ['volcengine.seed-audio', 'Start @音频2 then @音频1 and repeat @音频2.'],
    ['bailian.qwen-audio', 'Start @voice2 then @voice1 and repeat @voice2.'],
  ] as const)('compiles %s in prose order using frozen reference ordinals', (adapter, expected) => {
    expect(compileCanvasAudioFrozenMentions(fixture(adapter))).toBe(expected)
  })

  it('does not infer dialect from a provider display name or unreviewed adapter', () => {
    const input = fixture()
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          capability: { ...input.capability, executionConfiguration: { adapterId: 'unreviewed.seed-audio' } },
        }),
      'snapshot_mismatch',
    )
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          capability: { ...input.capability, promptMaterialMentionDialect: 'unsupported' },
        }),
      'material_mention_model_unsupported',
    )
  })

  it('rejects removed edges, changed frozen content and tampered text rather than rebinding by ordinal', () => {
    const input = fixture()
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: { ...input.snapshot, references: input.snapshot.references.slice(1) },
        }),
      'material_mention_unbound',
    )
    const [first, second] = input.snapshot.references
    if (!first || !second) throw new Error('Missing test references.')
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: {
            ...input.snapshot,
            references: [
              { ...first, contentHash: 'f'.repeat(64), contentIdentity: `sha256:${'f'.repeat(64)}` },
              second,
            ],
          },
        }),
      'snapshot_mismatch',
    )
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          sourcePrompt: `Altered ${input.sourcePrompt}`,
        }),
      'snapshot_mismatch',
    )
  })

  it('rejects unscoped direct markers after a source replacement, even if Core resolved them to a new asset', () => {
    const marker = encodeWorkflowMaterialMention('direct:target-audio')
    const input = fixture()
    const hash = 'a'.repeat(64)
    const direct: GenerationInputSnapshot['references'][number] = {
      ...reference('first', 0),
      bindingId: 'direct:target-audio',
      bindingMode: 'direct',
      source: { kind: 'asset', assetId: 'new-source' },
      origin: 'uploaded_asset',
      contentHash: hash,
      contentIdentity: `sha256:${hash}`,
    }
    const frozen = compileWorkflowMaterialMentions({
      text: `Keep ${marker} in this position.`,
      dialect: 'ordered_audio_mentions',
      references: [direct as WorkflowMaterialMentionReference],
    })
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: {
            ...input.snapshot,
            prompt: { ...input.snapshot.prompt, text: frozen.text, mentions: frozen.mentions },
            references: [direct],
          },
        }),
      'material_mention_unbound',
    )
  })

  it('accepts an asset-scoped direct ID only when its current frozen source identity matches', () => {
    const hash = 'a'.repeat(64)
    const direct = {
      ...reference('first', 0),
      bindingId: 'direct:target-audio:asset:original-source',
      bindingMode: 'direct' as const,
      source: { kind: 'asset' as const, assetId: 'original-source' },
      origin: 'uploaded_asset' as const,
      contentHash: hash,
      contentIdentity: `sha256:${hash}`,
    }
    const sourcePrompt = `Here ${encodeWorkflowMaterialMention(direct.bindingId)} then this.`
    const frozen = compileWorkflowMaterialMentions({
      text: sourcePrompt,
      dialect: 'ordered_audio_mentions',
      references: [direct],
    })
    const base = fixture()
    const input = {
      ...base,
      sourcePrompt,
      snapshot: {
        ...base.snapshot,
        references: [direct],
        prompt: { ...base.snapshot.prompt, text: frozen.text, mentions: frozen.mentions },
      },
    }
    expect(compileCanvasAudioFrozenMentions(input)).toBe('Here @音频1 then this.')
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: {
            ...input.snapshot,
            references: [{ ...direct, source: { kind: 'asset', assetId: 'replacement' } }],
          },
        }),
      'material_mention_unbound',
    )
  })

  it('refuses more than three references and missing or duplicate frozen mentions', () => {
    const input = fixture()
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: {
            ...input.snapshot,
            references: [...input.snapshot.references, reference('third', 2), reference('fourth', 3)],
          },
        }),
      'material_mention_reference_limit',
    )
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: { ...input.snapshot, prompt: { ...input.snapshot.prompt, mentions: [] } },
        }),
      'material_mention_unbound',
    )
    const first = input.snapshot.prompt.mentions?.[0]
    if (!first) throw new Error('Missing frozen mention.')
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...input,
          snapshot: { ...input.snapshot, prompt: { ...input.snapshot.prompt, mentions: [first, first] } },
        }),
      'snapshot_mismatch',
    )
  })

  it('supports exactly three ordered references and rejects legacy asset markers', () => {
    const third = reference('third', 2)
    const sourcePrompt = `One ${encodeWorkflowMaterialMention('edge:first')}; three ${encodeWorkflowMaterialMention('edge:third')}; two ${encodeWorkflowMaterialMention('edge:second')}.`
    const base = fixture()
    const references = [...base.snapshot.references, third]
    const frozen = compileWorkflowMaterialMentions({
      text: sourcePrompt,
      dialect: 'ordered_audio_mentions',
      references: references as WorkflowMaterialMentionReference[],
      allowLegacyAssetMarkers: false,
    })
    const input = {
      ...base,
      sourcePrompt,
      snapshot: {
        ...base.snapshot,
        references,
        prompt: { ...base.snapshot.prompt, text: frozen.text, mentions: frozen.mentions },
      },
    }
    expect(compileCanvasAudioFrozenMentions(input)).toBe('One @音频1; three @音频3; two @音频2.')
    errorCode(
      () =>
        compileCanvasAudioFrozenMentions({
          ...base,
          sourcePrompt: '{{hoodmagic:asset:private-id}}',
          snapshot: {
            ...base.snapshot,
            prompt: { ...base.snapshot.prompt, text: '{{hoodmagic:asset:private-id}}', mentions: [] },
          },
        }),
      'material_mention_invalid',
    )
  })
})
