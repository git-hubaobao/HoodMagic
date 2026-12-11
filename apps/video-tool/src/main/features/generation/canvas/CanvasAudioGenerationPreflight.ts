import type { CanvasCatalogModelCapability, CanvasGenerationNode, GenerationInputSnapshot } from '@hoodmagic/video-core'
import { musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import { freezeAudioCreation } from '../audio/AudioCreationContent'
import { createAudioParameterSchemaRegistry } from '../audio/AudioParameterSchema'
import {
  type AudioAdapterId,
  type AudioAdapterModelConfig,
  type AudioSeedAudioCapabilities,
  type AudioUpstreamModel,
  isActiveAudioModel,
  isAudioAdapterId,
  normalizeAudioExecutionCapabilities,
  VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
} from '../audio/AudioProviderAdapter'

import { canvasGenerationDiagnostic } from './CanvasGenerationDiagnostics'
import { isCanvasRetiredProtocol } from './legacy/retired/CanvasRetiredProtocolBoundary'

export type CanvasAudioExecutionConfiguration =
  | Readonly<{ state: 'active'; model: AudioAdapterModelConfig }>
  | Readonly<{ state: 'retired' }>
  | Readonly<{ state: 'unconfigured' }>

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

const identifier = (value: unknown): string | undefined =>
  typeof value === 'string' && IDENTIFIER.test(value) ? value : undefined

const audioCapabilities = (value: unknown, adapterId: unknown): AudioSeedAudioCapabilities | undefined => {
  const raw = record(value)
  if (!raw || !isAudioAdapterId(adapterId)) return undefined
  try {
    return normalizeAudioExecutionCapabilities(adapterId as AudioAdapterId, raw)
  } catch {
    return undefined
  }
}

/**
 * Decodes the Main-owned V5 audio capability projection into the exact active
 * runtime contract. A legacy protocol is classified, never converted.
 */
export const resolveCanvasAudioExecutionConfiguration = (
  capability: CanvasCatalogModelCapability,
): CanvasAudioExecutionConfiguration => {
  const execution = record(capability.executionConfiguration)
  if (!execution) return Object.freeze({ state: 'unconfigured' })
  if (execution.state === 'retired' && execution.reasonCode === 'model_protocol_retired') {
    return Object.freeze({ state: 'retired' })
  }
  if (isCanvasRetiredProtocol(execution.protocol)) return Object.freeze({ state: 'retired' })
  if (Object.hasOwn(execution, 'protocol')) return Object.freeze({ state: 'unconfigured' })

  const modelConfigId = identifier(execution.modelConfigId)
  const providerConnectionId = identifier(execution.providerConnectionId)
  // Upstream names are provider contracts, not internal identifiers (hosted
  // MiniMax uses a slash). The exact adapter/model allowlist below is authority.
  const upstreamModel = typeof execution.upstreamModel === 'string' ? execution.upstreamModel : undefined
  const capabilities = audioCapabilities(execution.capabilities, execution.adapterId)
  if (
    !modelConfigId ||
    !providerConnectionId ||
    !upstreamModel ||
    capability.modelConfigId !== modelConfigId ||
    capability.modelId !== upstreamModel ||
    !isActiveAudioModel(execution.adapterId, upstreamModel) ||
    execution.contractVersion !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION ||
    (execution.parameterSchemaId !== undefined && execution.parameterSchemaId !== capabilities?.parameterSchemaId) ||
    !capabilities
  ) {
    return Object.freeze({ state: 'unconfigured' })
  }
  return Object.freeze({
    state: 'active',
    model: Object.freeze({
      id: modelConfigId,
      providerConnectionId,
      adapterId: execution.adapterId as AudioAdapterId,
      contractVersion: VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
      mediaKind: 'audio',
      upstreamModel: upstreamModel as AudioUpstreamModel,
      enabled: true,
      capabilities,
    }),
  })
}

export const audioCapabilityDiagnostic = (
  node: Extract<CanvasGenerationNode, { type: 'audio_generation' }>,
  capability: CanvasCatalogModelCapability,
  snapshot: GenerationInputSnapshot,
  referencePreparation = false,
) => {
  const execution = resolveCanvasAudioExecutionConfiguration(capability)
  if (execution.state === 'retired') {
    return canvasGenerationDiagnostic({
      code: 'model_protocol_retired',
      message: 'The selected audio model protocol has been retired.',
      nodeId: node.id,
      portId: 'model',
      path: `nodes.${node.id}.model`,
      retryable: false,
    })
  }
  if (execution.state !== 'active') {
    return canvasGenerationDiagnostic({
      code: 'model_unconfigured',
      message: 'The selected audio model has no executable V5 configuration.',
      nodeId: node.id,
      portId: 'model',
      path: `nodes.${node.id}.model`,
    })
  }
  const model = execution.model
  try {
    if (!referencePreparation)
      freezeAudioCreation(node.data, model.adapterId, snapshot.prompt.text, model.upstreamModel)
  } catch {
    return canvasGenerationDiagnostic({
      code: 'audio_parameter_schema_mismatch',
      message: 'The audio creation content does not match the selected model.',
      nodeId: node.id,
      portId: 'prompt',
      path: `nodes.${node.id}.data.audioContent`,
    })
  }
  if (
    !musicDescriptionIsDormant(model.capabilities.parameterSchemaId, model.upstreamModel, node.data.audioContent) &&
    snapshot.prompt.text.length > model.capabilities.maxInputChars
  ) {
    return canvasGenerationDiagnostic({
      code: 'prompt_too_long',
      message: 'The audio prompt exceeds the selected model limit.',
      nodeId: node.id,
      portId: 'prompt',
      path: `nodes.${node.id}.data.prompt`,
    })
  }
  try {
    const registry = createAudioParameterSchemaRegistry()
    if (node.data.transferRecipe) {
      const schema = registry.projectForModel(model.capabilities.parameterSchemaId, model)
      if (schema.controls.some((control) => !Object.hasOwn(node.data.parameterState?.values ?? {}, control.key))) {
        throw new TypeError('A restored audio parameter must be chosen explicitly, not filled from current defaults.')
      }
    }
    const parameters = registry.validateForModel(node.data.parameterState, model)
    if (parameters.values.voiceId === '__voice_unavailable__') throw new TypeError('Audio voice is unavailable.')
  } catch {
    return canvasGenerationDiagnostic({
      code: 'audio_parameter_schema_mismatch',
      message: 'The audio parameter schema does not match the selected model.',
      nodeId: node.id,
      portId: 'model',
      path: `nodes.${node.id}.data.parameterState`,
    })
  }
  const policy = model.capabilities.referencePolicy
  const imageCount = snapshot.references.filter((reference) => reference.mediaKind === 'image').length
  const audioCount = snapshot.references.filter((reference) => reference.mediaKind === 'audio').length
  const videoCount = snapshot.references.filter((reference) => reference.mediaKind === 'video').length
  if (node.data.audioIntent === 'video_to_sound' && (videoCount !== 1 || !policy.acceptedMedia.includes('video'))) {
    return canvasGenerationDiagnostic({
      code: 'audio_reference_media_unsupported',
      message: 'Video-to-sound requires one valid video and a compatible executable model.',
      nodeId: node.id,
      portId: 'referenceVideos',
      path: `nodes.${node.id}.inputs.referenceVideos`,
    })
  }
  if (
    videoCount > 0 &&
    (node.data.audioIntent !== 'video_to_sound' ||
      !policy.acceptedMedia.includes('video') ||
      videoCount > (policy.maxByMedia.video ?? 0))
  ) {
    return canvasGenerationDiagnostic({
      code: 'audio_reference_media_unsupported',
      message: 'The selected audio operation does not support this video reference set.',
      nodeId: node.id,
      portId: 'referenceVideos',
      path: `nodes.${node.id}.inputs.referenceVideos`,
    })
  }
  if (imageCount > 0 && (!policy.acceptedMedia.includes('image') || imageCount > (policy.maxByMedia.image ?? 0))) {
    return canvasGenerationDiagnostic({
      code: 'audio_reference_media_unsupported',
      message: 'The selected audio model does not support this image reference set.',
      nodeId: node.id,
      portId: 'referenceImages',
      path: `nodes.${node.id}.inputs.referenceImages`,
    })
  }
  if (audioCount > 0 && (!policy.acceptedMedia.includes('audio') || audioCount > (policy.maxByMedia.audio ?? 0))) {
    return canvasGenerationDiagnostic({
      code: 'audio_reference_media_unsupported',
      message: 'The selected audio model does not support this audio reference set.',
      nodeId: node.id,
      portId: 'referenceAudios',
      path: `nodes.${node.id}.inputs.referenceAudios`,
    })
  }
  if (!policy.allowsMixedMedia && [imageCount, audioCount, videoCount].filter((count) => count > 0).length > 1) {
    return canvasGenerationDiagnostic({
      code: 'audio_reference_media_mixed',
      message: 'The selected audio model cannot combine different reference media kinds.',
      nodeId: node.id,
      portId: 'inputs',
      path: `nodes.${node.id}.inputs`,
    })
  }
  return undefined
}
