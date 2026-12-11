import {
  type CanvasCatalogModelCapability,
  createPrimaryWorkflow,
  type GenerationInputSnapshot,
  type WorkflowAudioGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { assertCanvasStartCommand } from '../GenerationCanvasStartValidation'
import { commandMatchesGraphSnapshot } from '../GenerationGraphCommandSnapshot'
import { audioCapabilityDiagnostic } from './CanvasAudioGenerationPreflight'
import { CanvasGenerationCommandFactory } from './CanvasGenerationCommandFactory'

const node: WorkflowAudioGenerationNode = {
  id: 'sound',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'SFX',
    prompt: 'rain',
    providerId: '',
    model: 'Kling sound',
    modelConfigId: 'sound-config',
    audioIntent: 'video_to_sound',
    parameterState: { schemaId: 'kling_video_to_audio_v1', values: {} },
  },
}
const capability: CanvasCatalogModelCapability = {
  providerId: 'sound-provider',
  modelId: 'kling-video-to-audio',
  modelConfigId: 'sound-config',
  outputMediaKind: 'audio',
  acceptedInputMediaKinds: ['video'],
  executionConfiguration: {
    modelConfigId: 'sound-config',
    providerConnectionId: 'sound-connection',
    adapterId: 'kling.video-to-audio',
    contractVersion: 1,
    upstreamModel: 'kling-video-to-audio',
    capabilities: {
      operation: 'audio_generation',
      maxInputChars: 200,
      maxOutputDurationSeconds: 20,
      maxImageReferences: 0,
      maxAudioReferences: 0,
      maxVideoReferences: 1,
      allowsMixedReferences: false,
    },
  },
}
const reference: GenerationInputSnapshot['references'][number] = {
  sourceNodeId: 'video-source',
  sourcePortId: 'video',
  targetPortId: 'referenceVideos',
  source: { kind: 'asset', assetId: 'video-asset' },
  assetId: 'video-asset',
  origin: 'uploaded_asset',
  mediaKind: 'video',
  contentIdentity: 'sha256:' + 'a'.repeat(64),
  contentHash: 'a'.repeat(64),
  role: 'reference_video',
  order: 0,
  edgeId: 'video-to-sound',
  bindingId: 'edge:video-to-sound',
  bindingMode: 'follow_active',
}
const snapshot: GenerationInputSnapshot = {
  workflowId: 'workflow-sound',
  workflowRevision: 1,
  targetNodeId: node.id,
  outputMediaKind: 'audio',
  model: { providerId: capability.providerId, modelId: capability.modelId, modelConfigId: 'sound-config' },
  prompt: { sourceNodeId: node.id, contentIdentity: 'inline:1:sound', text: 'rain' },
  references: [reference],
  invocationInputs: [],
  configuration: {},
}
function create(target = node, frozen = snapshot) {
  const workflow = {
    ...createPrimaryWorkflow('project-sound', '2026-10-16T00:00:00.000Z'),
    id: frozen.workflowId,
    revision: frozen.workflowRevision,
    nodes: [target],
  }
  const command = new CanvasGenerationCommandFactory().create({
    identity: {
      commandId: 'sound-command',
      workflowId: workflow.id,
      nodeId: target.id,
      expectedWorkflowRevision: workflow.revision,
    },
    workflow,
    node: target,
    snapshot: frozen,
    capability,
  })
  return { command, workflow }
}
describe('Canvas video-to-sound authoritative command', () => {
  it.each(['asset', 'generation_artifact'] as const)(
    'preserves a controlled %s video through the graph and persisted command',
    (kind) => {
      const { assetId: _assetId, ...generatedReference } = reference
      const source: GenerationInputSnapshot['references'][number] =
        kind === 'asset'
          ? reference
          : {
              ...generatedReference,
              source: { kind, runId: 'video-run', artifactId: 'video-artifact' },
              origin: 'provider_generation',
              runId: 'video-run',
              artifactId: 'video-artifact',
              bindingMode: 'pinned',
            }
      const frozen = { ...snapshot, references: [source] }
      expect(audioCapabilityDiagnostic(node, capability, frozen)).toBeUndefined()
      const { command, workflow } = create(node, frozen)
      expect(command.inputSnapshot.creation).toMatchObject({ intent: 'video_to_sound' })
      expect(command.inputSnapshot.references).toMatchObject([
        { mediaKind: 'video', source: source.source, origin: source.origin, order: source.order },
      ])
      expect(commandMatchesGraphSnapshot(command, frozen)).toBe(true)
      expect(commandMatchesGraphSnapshot(JSON.parse(JSON.stringify(command)), frozen)).toBe(true)
      expect(() => assertCanvasStartCommand(command, workflow)).not.toThrow()
    },
  )
  it('does not broaden speech mode to video references', () => {
    const speech: WorkflowAudioGenerationNode = { ...node, data: { ...node.data, audioIntent: 'speech' } }
    expect(audioCapabilityDiagnostic(speech, capability, snapshot)).toBeDefined()
    expect(() => create(speech)).toThrow()
  })
  it.each(['two videos', 'mixed media'] as const)('rejects %s before submission', (variant) => {
    const second =
      variant === 'two videos'
        ? { ...reference, order: 1, edgeId: 'second-video', bindingId: 'edge:second-video' }
        : {
            ...reference,
            mediaKind: 'audio' as const,
            sourcePortId: 'audio' as const,
            targetPortId: 'referenceAudios' as const,
            order: 1,
            edgeId: 'audio-reference',
            bindingId: 'edge:audio-reference',
          }
    const frozen = { ...snapshot, references: [reference, second] }
    expect(audioCapabilityDiagnostic(node, capability, frozen)).toBeDefined()
    expect(() => create(node, frozen)).toThrow()
  })
})
