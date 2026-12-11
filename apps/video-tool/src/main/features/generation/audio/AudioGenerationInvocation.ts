import { assertVoiceResourceScope } from './VoiceResourceCatalog'
import { musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import { createHash } from 'node:crypto'
import { authoritativeChatAudioReferences, authoritativeStoryboardAudioReferences } from './AudioChatSnapshotReferences'

import type { GenerationRun } from '@hoodmagic/generation-core'
import type { GenerationInputReferenceSnapshot } from '@hoodmagic/video-core'
import { compactAudioReferencesMatch } from '../GenerationGraphAudioReferenceSnapshot'
import { audioPreparationError } from './AudioGenerationError'
import {
  type AudioParameterSchemaRegistry,
  type AudioParameterState,
  createAudioParameterSchemaRegistry,
} from './AudioParameterSchema'
import {
  type AudioAdapterId,
  type AudioAdapterModelConfig,
  type AudioRuntimeBindingResolver,
  audioAdapterModelFromRuntimeBinding,
  isAudioAdapterId,
  isActiveAudioModel,
  VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
} from './AudioProviderAdapter'
import { rejectRetiredAudioSnapshot } from './legacy/retired/retiredAudioSnapshot'
import { type FrozenAudioCreation, freezeAudioCreation, parseFrozenAudioCreation } from './AudioCreationContent'

export type AudioRuntimeModelIdentity = Readonly<{
  modelConfigId: string
  providerConnectionId: string
  adapterId: AudioAdapterId
  contractVersion: typeof VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
  upstreamModel: string
  /**
   * Transitional fingerprint input only. V5 snapshots and the active parser
   * never accept this field.
   */
  protocol?: string
}>

/**
 * Compatibility input for calculating the immutable fingerprint of an
 * existing snapshot. It is not an executable identity; canonical V5 parsing
 * always converts into AudioRuntimeModelIdentity before resolving a binding.
 */
export type AudioCapabilityFingerprintIdentity = Readonly<{
  providerId?: string
  modelConfigId?: string
  providerConnectionId?: string
  adapterId?: string
  contractVersion?: number
  upstreamModel: string
  protocol?: string
}>

export type AudioCanonicalReferenceIdentity = Readonly<Record<string, unknown>>

export type PreparedAudioInvocation = Readonly<{
  runId: string
  workflowId: string
  model: AudioAdapterModelConfig
  binding: Awaited<ReturnType<AudioRuntimeBindingResolver>>
  prompt: string
  creation: FrozenAudioCreation
  /** Public operation identity only; the temporary provider feature never enters this snapshot. */
  coverPreparationOperationId?: string
  mentionedAudioOrdinals: readonly number[]
  parameterState: AudioParameterState
  references: readonly AudioCanonicalReferenceIdentity[]
}>

export type AudioGenerationInvocationCompilerOptions = Readonly<{
  resolveRuntimeBinding: AudioRuntimeBindingResolver
  parameterSchemas?: AudioParameterSchemaRegistry
}>

const SHA256 = /^[a-f0-9]{64}$/u
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u
const CANONICAL_INPUT_KEYS = new Set([
  'version',
  'prompt',
  'modelConfigId',
  'providerConnectionId',
  'adapterId',
  'contractVersion',
  'upstreamModel',
  'capabilityFingerprint',
  'parameterState',
  'references',
])
const CANONICAL_INPUT_V3_KEYS = new Set([...CANONICAL_INPUT_KEYS, 'creation'])
const CANONICAL_INPUT_V4_KEYS = new Set([...CANONICAL_INPUT_V3_KEYS, 'coverPreparationOperationId'])
const CANONICAL_CONFIGURATION_KEYS = new Set([
  'modelConfigId',
  'providerConnectionId',
  'adapterId',
  'contractVersion',
  'upstreamModel',
  'capabilityFingerprint',
  'parameterSchemaId',
  'parameterState',
  'capabilities',
])

const record = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} is invalid.`)
  return value as Record<string, unknown>
}

const exactKeys = (value: Record<string, unknown>, keys: ReadonlySet<string>, label: string): void => {
  if (Object.keys(value).some((key) => !keys.has(key))) throw new TypeError(`${label} contains an unknown field.`)
}

const requiredIdentifier = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new TypeError(`${label} is invalid.`)
  return value
}

const requiredPrompt = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 9_999) {
    throw new TypeError('Audio prompt is invalid.')
  }
  return value
}

const requiredAdapterId = (value: unknown): AudioAdapterId => {
  if (!isAudioAdapterId(value)) throw new TypeError('Audio adapter identity is invalid.')
  return value
}

const requiredContractVersion = (value: unknown): typeof VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION => {
  if (value !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION)
    throw new TypeError('Audio adapter contract version is invalid.')
  return VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
}

export const audioCapabilityFingerprint = (
  identity: AudioCapabilityFingerprintIdentity,
  capabilities: unknown,
  parameterSchemaId: string,
): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        modelConfigId: identity.modelConfigId,
        providerConnectionId: identity.providerConnectionId,
        adapterId: identity.adapterId,
        contractVersion: identity.contractVersion,
        upstreamModel: identity.upstreamModel,
        capabilities,
        parameterSchemaId,
      }),
    )
    .digest('hex')

const assertReferenceValue = (value: unknown, depth = 0, allowContentHash = false): void => {
  if (depth > 4) throw new TypeError('Audio reference identity is too deeply nested.')
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return
  if (typeof value === 'string') {
    if (value.length > 1_024 || /^(?:https?:|file:|data:|[A-Za-z]:[\\/]|\/)/iu.test(value)) {
      throw new TypeError('Audio reference identity contains an unsafe locator.')
    }
    return
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Audio reference identity is invalid.')
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (/(?:url|path|base64|credential|secret|token|key|hash)/iu.test(key)) {
      if (allowContentHash && key === 'contentHash' && typeof child === 'string' && SHA256.test(child)) {
        continue
      }
      throw new TypeError('Audio reference identity contains a forbidden field.')
    }
    assertReferenceValue(child, depth + 1, allowContentHash)
  }
}

const immutableReferences = (
  value: unknown,
  options: Readonly<{ allowContentHash?: boolean }> = {},
): readonly AudioCanonicalReferenceIdentity[] => {
  if (!Array.isArray(value) || value.length > 4) throw new TypeError('Audio reference identities are invalid.')
  return Object.freeze(
    value.map((reference) => {
      const identity = record(reference, 'Audio reference identity')
      assertReferenceValue(identity, 0, options.allowContentHash === true)
      return Object.freeze({ ...identity })
    }),
  )
}

const authoritativeGraphReferences = (
  run: GenerationRun,
  compactReferences: readonly AudioCanonicalReferenceIdentity[],
): readonly AudioCanonicalReferenceIdentity[] => {
  if (run.graphSnapshot === undefined) {
    if (compactReferences.length === 0) return compactReferences
    throw new TypeError('Audio graph snapshot is required for reference resolution.')
  }
  const graph = record(run.graphSnapshot, 'Audio graph snapshot')
  if (graph.workflowId !== run.workflowId || graph.targetNodeId !== run.nodeId || graph.outputMediaKind !== 'audio') {
    throw new TypeError('Audio graph snapshot identity does not match the generation run.')
  }
  const references = immutableReferences(graph.references, { allowContentHash: true })
  if (!compactAudioReferencesMatch(compactReferences, references as readonly GenerationInputReferenceSnapshot[])) {
    throw new TypeError('Audio input references do not match the immutable graph snapshot.')
  }
  return references
}

const sameIdentity = (left: AudioRuntimeModelIdentity, right: AudioRuntimeModelIdentity): boolean =>
  left.modelConfigId === right.modelConfigId &&
  left.providerConnectionId === right.providerConnectionId &&
  left.adapterId === right.adapterId &&
  left.contractVersion === right.contractVersion &&
  left.upstreamModel === right.upstreamModel

const canonicalIdentity = (value: Record<string, unknown>): AudioRuntimeModelIdentity =>
  Object.freeze({
    modelConfigId: requiredIdentifier(value.modelConfigId, 'Audio model config id'),
    providerConnectionId: requiredIdentifier(value.providerConnectionId, 'Audio provider connection id'),
    adapterId: requiredAdapterId(value.adapterId),
    contractVersion: requiredContractVersion(value.contractVersion),
    upstreamModel: (() => {
      const upstreamModel = typeof value.upstreamModel === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(value.upstreamModel)
        ? value.upstreamModel : (() => { throw new TypeError('Audio upstream model is invalid.') })()
      if (!isActiveAudioModel(value.adapterId, upstreamModel)) throw new TypeError('Audio upstream model is invalid.')
      return upstreamModel
    })(),
  })

const canonicalInvocation = async (
  run: GenerationRun,
  schemas: AudioParameterSchemaRegistry,
  resolveRuntimeBinding: AudioRuntimeBindingResolver,
  acceptedTask = false,
): Promise<PreparedAudioInvocation> => {
  const input = record(run.inputSnapshot, 'Audio input snapshot')
  const configuration = record(run.configurationSnapshot, 'Audio configuration snapshot')
  exactKeys(input, input.version === 4 ? CANONICAL_INPUT_V4_KEYS : input.version === 3 ? CANONICAL_INPUT_V3_KEYS : CANONICAL_INPUT_KEYS, 'Audio input snapshot')
  exactKeys(configuration, CANONICAL_CONFIGURATION_KEYS, 'Audio configuration snapshot')
  if (input.version !== 2 && input.version !== 3 && input.version !== 4) throw new TypeError('Audio input snapshot version is invalid.')
  const chatReferences = input.version === 4 ? (run.owner?.kind === 'storyboard' ? authoritativeStoryboardAudioReferences(run) : authoritativeChatAudioReferences(run)) : undefined
  if (run.owner?.kind === 'chat' && !chatReferences) throw new TypeError('Chat audio requires a standalone V4 invocation.')

  const inputIdentity = canonicalIdentity(input)
  const configurationIdentity = canonicalIdentity(configuration)
  if (!sameIdentity(inputIdentity, configurationIdentity)) {
    throw new TypeError('Audio snapshot identities do not match.')
  }
  if (
    typeof input.capabilityFingerprint !== 'string' ||
    typeof configuration.capabilityFingerprint !== 'string' ||
    !SHA256.test(input.capabilityFingerprint) ||
    input.capabilityFingerprint !== configuration.capabilityFingerprint
  ) {
    throw new TypeError('Audio capability fingerprint is invalid.')
  }
  if (typeof configuration.parameterSchemaId !== 'string' || !configuration.parameterSchemaId.trim()) {
    throw new TypeError('Audio parameter schema identity is invalid.')
  }
  const expectedFingerprint = audioCapabilityFingerprint(
    configurationIdentity,
    configuration.capabilities,
    configuration.parameterSchemaId,
  )
  if (expectedFingerprint !== input.capabilityFingerprint) {
    throw new TypeError('Audio capability fingerprint does not match the canonical configuration.')
  }

  const binding = await resolveRuntimeBinding(configurationIdentity.modelConfigId).catch((cause: unknown) => {
    throw audioPreparationError('audio_configuration_invalid', cause)
  })
  const model = audioAdapterModelFromRuntimeBinding(binding)
  if (input.version === 2 && model.adapterId !== 'volcengine.seed-audio' && model.adapterId !== 'minimax.speech')
    throw new TypeError('Legacy audio snapshot cannot be upgraded to a different provider contract.')
  if (
    model.id !== configurationIdentity.modelConfigId ||
    model.providerConnectionId !== configurationIdentity.providerConnectionId ||
    model.adapterId !== configurationIdentity.adapterId ||
    model.contractVersion !== configurationIdentity.contractVersion ||
    model.upstreamModel !== configurationIdentity.upstreamModel
  ) {
    throw new TypeError('Resolved audio runtime binding does not match the immutable snapshot.')
  }
  if (
    audioCapabilityFingerprint(configurationIdentity, model.capabilities, configuration.parameterSchemaId) !==
    input.capabilityFingerprint
  ) {
    throw new TypeError('Resolved audio capabilities do not match the immutable snapshot.')
  }
  const validateParameters = (state: unknown) => {
    try {
      const validated = schemas.validateForModel(state, model, acceptedTask)
      if (!acceptedTask) assertVoiceResourceScope(binding, validated.values.voiceId ?? validated.values.speaker)
      if (validated.values.voiceId === '__voice_unavailable__') throw new TypeError('Audio voice is unavailable.')
      return validated
    } catch (cause) {
      throw audioPreparationError('audio_parameters_invalid', cause)
    }
  }
  const parameterState = validateParameters(input.parameterState)
  if (!musicDescriptionIsDormant(model.capabilities.parameterSchemaId, model.upstreamModel, input.creation as Record<string, unknown> | undefined) && requiredPrompt(input.prompt).length > model.capabilities.maxInputChars) {
    throw new TypeError('Audio input exceeds the selected model capability.')
  }
  const creation = input.version === 3 || input.version === 4
    ? parseFrozenAudioCreation(input.creation, model.adapterId, requiredPrompt(input.prompt), model.upstreamModel)
    : freezeAudioCreation({}, model.adapterId, requiredPrompt(input.prompt), model.upstreamModel)
  const coverPreparationOperationId = input.coverPreparationOperationId === undefined ? undefined : requiredIdentifier(input.coverPreparationOperationId, 'Cover preparation operation')
  if (coverPreparationOperationId && (input.version !== 4 || model.adapterId !== 'minimax.music' || model.upstreamModel !== 'music-cover')) throw new TypeError('This audio invocation does not support a cover preparation.')
  const configuredState = validateParameters(configuration.parameterState)
  const graph = run.graphSnapshot && typeof run.graphSnapshot === 'object'
    ? run.graphSnapshot as Record<string, unknown>
    : undefined
  const graphPrompt = graph?.prompt && typeof graph.prompt === 'object' && !Array.isArray(graph.prompt)
    ? graph.prompt as Record<string, unknown>
    : undefined
  const rawMentions = graphPrompt?.mentions
  if (rawMentions !== undefined && !Array.isArray(rawMentions))
    throw new TypeError('Audio material mentions are invalid.')
  const mentionedAudioOrdinals = (rawMentions ?? []).map((mention: unknown) => {
    const value = record(mention, 'Audio material mention')
    if (value.mediaKind !== 'audio' || !Number.isSafeInteger(value.ordinal) ||
        (value.ordinal as number) < 1 || (value.ordinal as number) > 3)
      throw new TypeError('Audio material mention is invalid.')
    return value.ordinal as number
  })
  if (new Set(mentionedAudioOrdinals).size !== mentionedAudioOrdinals.length)
    throw new TypeError('Audio material mention ordinals are duplicated.')
  if (
    parameterState.schemaId !== configuration.parameterSchemaId ||
    configuredState.schemaId !== parameterState.schemaId ||
    JSON.stringify(configuredState.values) !== JSON.stringify(parameterState.values)
  ) {
    throw new TypeError('Audio parameter state does not match the canonical configuration.')
  }
  const references = chatReferences ?? authoritativeGraphReferences(run, immutableReferences(input.references))
  if (input.version === 4) {
    const policy = model.capabilities.referencePolicy
    const counts = { image: 0, audio: 0, video: 0 }
    for (const reference of references) {
      const kind = reference.mediaKind
      if (kind !== 'image' && kind !== 'audio' && kind !== 'video' || !policy.acceptedMedia.includes(kind)) throw new TypeError('Standalone audio reference media is unsupported by this exact model.')
      counts[kind] += 1
      if (counts[kind] > (policy.maxByMedia[kind] ?? 0)) throw new TypeError('Standalone audio reference count exceeds the exact model policy.')
    }
    if (!policy.allowsMixedMedia && Object.values(counts).filter(count => count > 0).length > 1) throw new TypeError('Standalone audio references cannot mix media kinds.')
    if (counts.video && creation.intent !== 'video_to_sound') throw new TypeError('Only video-to-sound accepts a video original.')
  }
  return Object.freeze({
    runId: run.id,
    workflowId: run.workflowId,
    model,
    binding,
    prompt: requiredPrompt(input.prompt),
    creation,
    ...(coverPreparationOperationId ? { coverPreparationOperationId } : {}),
    mentionedAudioOrdinals: Object.freeze(mentionedAudioOrdinals),
    parameterState,
    references,
  })
}

export class AudioGenerationInvocationCompiler {
  private readonly schemas: AudioParameterSchemaRegistry

  constructor(private readonly options: AudioGenerationInvocationCompilerOptions) {
    this.schemas = options.parameterSchemas ?? createAudioParameterSchemaRegistry()
  }

  async compile(run: GenerationRun, options?: Readonly<{ recoverAcceptedTask: true }>): Promise<PreparedAudioInvocation> {
    if (run.mediaKind !== 'audio') throw new TypeError(`Run ${run.id} is not an audio generation run.`)
    rejectRetiredAudioSnapshot(run.inputSnapshot, run.configurationSnapshot)
    const input = record(run.inputSnapshot, 'Audio input snapshot')
    if (input.version !== 2 && input.version !== 3 && input.version !== 4) {
      throw Object.assign(new TypeError('Audio snapshot is not a V5 Seed Audio snapshot.'), {
        code: 'snapshot_mismatch',
      })
    }
    return canonicalInvocation(run, this.schemas, this.options.resolveRuntimeBinding, options?.recoverAcceptedTask === true)
  }
}
