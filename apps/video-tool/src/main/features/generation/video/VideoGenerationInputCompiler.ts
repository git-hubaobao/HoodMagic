import { klingVideoElementCount } from '@hoodmagic/video-core'
import { immutableJsonSnapshot, type JsonObject, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type {
  CanvasCatalogModelCapability,
  GenerationInputSnapshot,
  GenerationPromptMaterialMentionSnapshot,
} from '@hoodmagic/video-core'
import {
  parseVideoOperationParameters,
  VIDEO_OPERATION_PARAMETER_KEYS,
  type VideoOperationParameters,
} from '@hoodmagic/video-core'

import {
  normalizeVideoGenerationReferences,
  parseVideoGenerationInputSnapshot,
  sameVideoGenerationMentions,
  sameVideoGenerationReferences,
  videoGenerationBindingsFromReferences,
  videoGenerationMentionsMatchReferences,
  videoGenerationModeFor,
} from './VideoGenerationInputReferences'
import type { CanonicalVideoGenerationReference, VideoGenerationMode } from './VideoGenerationReferences'

const MAX_IDENTIFIER_LENGTH = 256

const VIDEO_GENERATION_MODES = new Set([
  'text_only',
  'first_frame',
  'last_frame',
  'first_last_frame',
  'reference',
  'edit',
  'extend',
  'avatar', 'lip_sync', 'motion_control',
])
const VIDEO_RESOLUTIONS = new Set(['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'])
const VIDEO_RATIOS = new Set(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])

type VideoControls = Readonly<
  VideoOperationParameters & {
    resolution: string
    ratio: string
    duration: number
    generateAudio: boolean
    enableWebSearch: boolean
    watermark: boolean
    returnLastFrame: boolean
    seed?: number
    generationMode?: VideoGenerationMode
  }
>

type VideoConfigurationClaim =
  | Readonly<{
      kind: 'legacy'
      provider: string
      model: string
      modelConfigId?: string
      controls: VideoControls
    }>
  | Readonly<{
      kind: 'canonical'
      providerId: string
      modelId: string
      modelConfigId?: string
      controls: VideoControls
    }>

export type EffectiveVideoGenerationConfiguration = Readonly<
  VideoOperationParameters & {
    providerId: string
    modelId: string
    modelConfigId?: string
    resolution: string
    ratio: string
    duration: number
    generateAudio: boolean
    enableWebSearch: boolean
    watermark: boolean
    returnLastFrame: boolean
    seed?: number
    generationMode: VideoGenerationMode
  }
>

export type NormalizedVideoGenerationGraph = Readonly<{
  command: StartGenerationCommand
  snapshot: GenerationInputSnapshot
}>

/** Minimal request identity received by Main for a graph-authored V2 start. */
export type MainAuthoredVideoGenerationCommandInput = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
}>

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const hasExactKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const allowed = new Set([...required, ...optional])
  const keys = Object.keys(value)
  return (
    Reflect.ownKeys(value).length === keys.length &&
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => allowed.has(key))
  )
}

const isNonBlankString = (value: unknown, maximum = MAX_IDENTIFIER_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

const isVideoGenerationMode = (value: unknown): value is VideoGenerationMode =>
  typeof value === 'string' && VIDEO_GENERATION_MODES.has(value)

const parseVideoControls = (value: Record<string, unknown>): VideoControls | undefined => {
  if (
    !parseVideoOperationParameters(value) ||
    !VIDEO_RESOLUTIONS.has(value.resolution as string) ||
    !VIDEO_RATIOS.has(value.ratio as string) ||
    !Number.isSafeInteger(value.duration) ||
    (value.duration as number) < -1 ||
    typeof value.generateAudio !== 'boolean' ||
    typeof value.enableWebSearch !== 'boolean' ||
    typeof value.watermark !== 'boolean' ||
    typeof value.returnLastFrame !== 'boolean' ||
    (value.seed !== undefined &&
      (!Number.isInteger(value.seed) || (value.seed as number) < -1 || (value.seed as number) > 2147483647)) ||
    (Object.hasOwn(value, 'generationMode') && !isVideoGenerationMode(value.generationMode))
  ) {
    return undefined
  }
  return Object.freeze({
    ...parseVideoOperationParameters(value),
    resolution: value.resolution as string,
    ratio: value.ratio as string,
    duration: value.duration as number,
    generateAudio: value.generateAudio,
    enableWebSearch: value.enableWebSearch,
    watermark: value.watermark,
    returnLastFrame: value.returnLastFrame,
    ...(value.seed !== undefined ? { seed: value.seed as number } : {}),
    ...(Object.hasOwn(value, 'generationMode') ? { generationMode: value.generationMode as VideoGenerationMode } : {}),
  })
}

const readGraphVideoControls = (value: unknown): VideoControls | undefined => {
  if (!isPlainRecord(value)) return undefined
  return parseVideoControls(value)
}

const parseVideoConfigurationClaim = (value: unknown): VideoConfigurationClaim | undefined => {
  if (!isPlainRecord(value)) return undefined
  const controls = parseVideoControls(value)
  if (!controls) return undefined

  const shared = [
    'resolution',
    'ratio',
    'duration',
    'generateAudio',
    'enableWebSearch',
    'watermark',
    'returnLastFrame',
  ] as const
  const optional = ['modelConfigId', 'generationMode', 'seed', ...VIDEO_OPERATION_PARAMETER_KEYS] as const
  if (
    hasExactKeys(value, ['provider', 'model', ...shared], optional) &&
    isNonBlankString(value.provider) &&
    isNonBlankString(value.model, 500) &&
    (!Object.hasOwn(value, 'modelConfigId') || isNonBlankString(value.modelConfigId))
  ) {
    return Object.freeze({
      kind: 'legacy' as const,
      provider: value.provider,
      model: value.model,
      ...(Object.hasOwn(value, 'modelConfigId') ? { modelConfigId: value.modelConfigId as string } : {}),
      controls,
    })
  }
  if (
    hasExactKeys(value, ['providerId', 'modelId', ...shared], optional) &&
    isNonBlankString(value.providerId) &&
    isNonBlankString(value.modelId, 500) &&
    (!Object.hasOwn(value, 'modelConfigId') || isNonBlankString(value.modelConfigId))
  ) {
    return Object.freeze({
      kind: 'canonical' as const,
      providerId: value.providerId,
      modelId: value.modelId,
      ...(Object.hasOwn(value, 'modelConfigId') ? { modelConfigId: value.modelConfigId as string } : {}),
      controls,
    })
  }
  return undefined
}

const controlsMatch = (left: VideoControls, right: VideoControls, mode: VideoGenerationMode): boolean =>
  JSON.stringify(parseVideoOperationParameters(left as unknown as Record<string, unknown>)) ===
    JSON.stringify(parseVideoOperationParameters(right as unknown as Record<string, unknown>)) &&
  left.resolution === right.resolution &&
  left.ratio === right.ratio &&
  left.duration === right.duration &&
  left.generateAudio === right.generateAudio &&
  left.enableWebSearch === right.enableWebSearch &&
  left.watermark === right.watermark &&
  left.returnLastFrame === right.returnLastFrame &&
  left.seed === right.seed &&
  (left.generationMode === undefined || left.generationMode === mode)

function compiledMode(controls: VideoControls, snapshot: GenerationInputSnapshot, capability: CanvasCatalogModelCapability) {
  const resources = (controls.officialRegistrations?.length ?? 0) + (controls.providerResources?.length ?? 0)
  const requested = controls.generationMode ?? (resources ? 'reference' : videoGenerationModeFor(undefined, snapshot.references))
  if (requested === 'reference' && !snapshot.references.length && !resources && !controls.attachments?.length &&
      capability.videoOperations?.text_only === 'ready' && capability.videoOperations.reference === 'ready') return 'text_only'
  return requested
}

const canonicalConfiguration = (
  capability: CanvasCatalogModelCapability,
  controls: VideoControls,
  generationMode: VideoGenerationMode,
): EffectiveVideoGenerationConfiguration | undefined => {
  if (
    capability.outputMediaKind !== 'video' ||
    (capability.videoOperations !== undefined && capability.videoOperations[generationMode] !== 'ready') ||
    !isNonBlankString(capability.providerId) ||
    !isNonBlankString(capability.modelId, 500) ||
    (capability.modelConfigId !== undefined && !isNonBlankString(capability.modelConfigId))
  ) {
    return undefined
  }
  return Object.freeze({
    providerId: capability.providerId,
    modelId: capability.modelId,
    ...(capability.modelConfigId ? { modelConfigId: capability.modelConfigId } : {}),
    ...parseVideoOperationParameters(controls as unknown as Record<string, unknown>),
    resolution: controls.resolution,
    ratio: capability.videoFirstFrameRatio === 'adaptive' && generationMode === 'reference' && controls.bailian?.reference?.firstFrameImageIndex !== undefined ? 'adaptive' : controls.ratio,
    duration: controls.duration,
    generateAudio: controls.generateAudio,
    enableWebSearch: controls.enableWebSearch,
    watermark: controls.watermark,
    returnLastFrame: controls.returnLastFrame,
    ...(controls.seed !== undefined ? { seed: controls.seed } : {}),
    generationMode,
  })
}

const effectiveConfigurationFrom = (value: unknown): EffectiveVideoGenerationConfiguration | undefined => {
  if (!isPlainRecord(value)) return undefined
  const required = [
    'providerId',
    'modelId',
    'resolution',
    'ratio',
    'duration',
    'generateAudio',
    'enableWebSearch',
    'watermark',
    'returnLastFrame',
    'generationMode',
  ]
  if (
    !hasExactKeys(value, required, ['modelConfigId', 'seed', ...VIDEO_OPERATION_PARAMETER_KEYS]) ||
    !isNonBlankString(value.providerId) ||
    !isNonBlankString(value.modelId, 500) ||
    (Object.hasOwn(value, 'modelConfigId') && !isNonBlankString(value.modelConfigId)) ||
    !isVideoGenerationMode(value.generationMode)
  ) {
    return undefined
  }
  const controls = parseVideoControls(value)
  if (!controls) return undefined
  return Object.freeze({
    providerId: value.providerId,
    modelId: value.modelId,
    ...(Object.hasOwn(value, 'modelConfigId') ? { modelConfigId: value.modelConfigId as string } : {}),
    ...parseVideoOperationParameters(controls as unknown as Record<string, unknown>),
    resolution: controls.resolution,
    ratio: controls.ratio,
    duration: controls.duration,
    generateAudio: controls.generateAudio,
    enableWebSearch: controls.enableWebSearch,
    watermark: controls.watermark,
    returnLastFrame: controls.returnLastFrame,
    ...(controls.seed !== undefined ? { seed: controls.seed } : {}),
    generationMode: value.generationMode,
  })
}

const sameEffectiveConfiguration = (
  left: EffectiveVideoGenerationConfiguration,
  right: EffectiveVideoGenerationConfiguration,
): boolean =>
  left.providerId === right.providerId &&
  left.modelId === right.modelId &&
  left.modelConfigId === right.modelConfigId &&
  JSON.stringify(parseVideoOperationParameters(left as unknown as Record<string, unknown>)) ===
    JSON.stringify(parseVideoOperationParameters(right as unknown as Record<string, unknown>)) &&
  left.resolution === right.resolution &&
  left.ratio === right.ratio &&
  left.duration === right.duration &&
  left.generateAudio === right.generateAudio &&
  left.enableWebSearch === right.enableWebSearch &&
  left.watermark === right.watermark &&
  left.returnLastFrame === right.returnLastFrame &&
  left.seed === right.seed &&
  left.generationMode === right.generationMode

const claimMatchesCapability = (claim: VideoConfigurationClaim, capability: CanvasCatalogModelCapability): boolean => {
  if (claim.modelConfigId !== undefined && claim.modelConfigId !== capability.modelConfigId) return false
  if (claim.kind === 'canonical') {
    return claim.providerId === capability.providerId && claim.modelId === capability.modelId
  }
  if (capability.modelConfigId !== undefined && claim.modelConfigId === capability.modelConfigId) {
    // A catalog modelConfigId is the primary V2 identity. Legacy provider/model fields
    // are presentation compatibility fields and cannot steer the effective provider route.
    return true
  }
  return claim.provider === capability.providerId && claim.model === capability.modelId
}

const modelMatchesConfiguration = (
  model: GenerationInputSnapshot['model'],
  configuration: EffectiveVideoGenerationConfiguration,
): boolean =>
  model.providerId === configuration.providerId &&
  model.modelId === configuration.modelId &&
  model.modelConfigId === configuration.modelConfigId

const canonicalInputSnapshot = (
  prompt: string,
  references: readonly CanonicalVideoGenerationReference[],
  mentions: readonly GenerationPromptMaterialMentionSnapshot[] | undefined,
): JsonObject =>
  immutableJsonSnapshot({
    prompt,
    references,
    ...(mentions && mentions.length > 0 ? { mentions } : {}),
  })

const canonicalConfigurationSnapshot = (value: EffectiveVideoGenerationConfiguration): JsonObject =>
  immutableJsonSnapshot(value)

/**
 * Builds a canonical V2 video command from a Main-compiled graph snapshot.
 * No renderer claim is consulted here: the caller supplies only the command
 * identity and revision while the persisted workflow and catalog produce the
 * prompt, reference identities, model identity, and controls.
 */
export const createMainAuthoredVideoGenerationCommand = (
  input: MainAuthoredVideoGenerationCommandInput,
  snapshot: GenerationInputSnapshot,
  capability: CanvasCatalogModelCapability,
): NormalizedVideoGenerationGraph | undefined => {
  if (
    snapshot.outputMediaKind !== 'video' ||
    snapshot.invocationInputs.length !== 0 ||
    input.workflowId !== snapshot.workflowId ||
    input.nodeId !== snapshot.targetNodeId ||
    input.expectedNodeRevision !== snapshot.workflowRevision
  ) {
    return undefined
  }
  const graphControls = readGraphVideoControls(snapshot.configuration)
  if (!graphControls || (capability.videoOperations && graphControls.generationMode &&
    !['reference','edit'].includes(graphControls.generationMode))) return undefined
  const generationMode = compiledMode(graphControls, snapshot, capability)
  const references = normalizeVideoGenerationReferences(
    snapshot.references,
    generationMode,
    false,
    capability.modelId,
    Boolean(graphControls.attachments?.length),
    [...(graphControls.providerResources ?? []), ...(graphControls.officialRegistrations ?? [])],
    capability.videoInputRules,
    klingVideoElementCount(capability.modelId, generationMode, graphControls.kling),
  )
  const configuration = canonicalConfiguration(capability, graphControls, generationMode)
  const bindings = references ? videoGenerationBindingsFromReferences(references) : undefined
  const mentions = snapshot.prompt.mentions ?? []
  if (
    !references ||
    !configuration ||
    !bindings ||
    !modelMatchesConfiguration(snapshot.model, configuration) ||
    (mentions.length > 0 && !['reference', 'edit', 'extend'].includes(generationMode)) ||
    !videoGenerationMentionsMatchReferences(mentions, bindings)
  ) {
    return undefined
  }
  const frozenPrompt = capability.videoPromptRequirement === 'none' ? '' : snapshot.prompt.text
  const inputSnapshot = canonicalInputSnapshot(frozenPrompt, bindings, mentions)
  const configurationSnapshot = canonicalConfigurationSnapshot(configuration)
  const normalizedSnapshot: GenerationInputSnapshot = Object.freeze({
    workflowId: snapshot.workflowId,
    workflowRevision: snapshot.workflowRevision,
    targetNodeId: snapshot.targetNodeId,
    outputMediaKind: 'video',
    ...(snapshot.storyboard ? { storyboard: snapshot.storyboard } : {}),
    model: Object.freeze({
      providerId: configuration.providerId,
      modelId: configuration.modelId,
      ...(configuration.modelConfigId ? { modelConfigId: configuration.modelConfigId } : {}),
    }),
    prompt: Object.freeze({ ...snapshot.prompt, text: frozenPrompt }),
    references,
    invocationInputs: Object.freeze([]),
    configuration: configurationSnapshot,
  })
  return Object.freeze({
    command: Object.freeze({
      type: 'start_generation',
      commandId: input.commandId,
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      mediaKind: 'video',
      inputSnapshot,
      configurationSnapshot,
      submittedBy: 'user',
      expectedNodeRevision: input.expectedNodeRevision,
    }),
    snapshot: normalizedSnapshot,
  })
}

/**
 * Converts a renderer claim plus a compiled graph into the one V2 video input contract.
 * The graph and catalog are authoritative; renderer values only prove that the submitted
 * graph selection has not been reordered, re-roled, or retargeted in transit.
 */
export const normalizeVideoGenerationGraph = (
  command: StartGenerationCommand,
  snapshot: GenerationInputSnapshot,
  capability: CanvasCatalogModelCapability,
): NormalizedVideoGenerationGraph | undefined => {
  if (command.mediaKind !== 'video' || snapshot.outputMediaKind !== 'video' || snapshot.invocationInputs.length !== 0) {
    return undefined
  }
  const graphControls = readGraphVideoControls(snapshot.configuration)
  if (!graphControls || (capability.videoOperations && graphControls.generationMode &&
    !['reference','edit'].includes(graphControls.generationMode))) return undefined
  const generationMode = compiledMode(graphControls, snapshot, capability)
  const references = normalizeVideoGenerationReferences(
    snapshot.references,
    generationMode,
    false,
    capability.modelId,
    Boolean(graphControls.attachments?.length),
    [...(graphControls.providerResources ?? []), ...(graphControls.officialRegistrations ?? [])],
    capability.videoInputRules,
    klingVideoElementCount(capability.modelId, generationMode, graphControls.kling),
  )
  if (!references) return undefined
  const bindings = videoGenerationBindingsFromReferences(references)

  const claim = parseVideoConfigurationClaim(command.configurationSnapshot)
  const input = parseVideoGenerationInputSnapshot(command.inputSnapshot)
  const configuration = canonicalConfiguration(capability, graphControls, generationMode)
  if (
    !claim ||
    !input ||
    !configuration ||
    !controlsMatch(claim.controls, graphControls, graphControls.generationMode ?? generationMode) ||
    !claimMatchesCapability(claim, capability) ||
    !modelMatchesConfiguration(snapshot.model, configuration) ||
    input.prompt !== snapshot.prompt.text ||
    (input.mentions.length > 0 && !['reference', 'edit', 'extend'].includes(generationMode)) ||
    !videoGenerationMentionsMatchReferences(input.mentions, bindings ?? []) ||
    !sameVideoGenerationMentions(input.mentions, snapshot.prompt.mentions)
  ) {
    return undefined
  }
  if (!bindings || !sameVideoGenerationReferences(input.references, bindings)) return undefined

  const frozenPrompt = capability.videoPromptRequirement === 'none' ? '' : snapshot.prompt.text
  const inputSnapshot = canonicalInputSnapshot(frozenPrompt, bindings, input.mentions)
  const configurationSnapshot = canonicalConfigurationSnapshot(configuration)
  const normalizedSnapshot: GenerationInputSnapshot = Object.freeze({
    workflowId: snapshot.workflowId,
    workflowRevision: snapshot.workflowRevision,
    targetNodeId: snapshot.targetNodeId,
    outputMediaKind: 'video',
    ...(snapshot.storyboard ? { storyboard: snapshot.storyboard } : {}),
    model: Object.freeze({
      providerId: configuration.providerId,
      modelId: configuration.modelId,
      ...(configuration.modelConfigId ? { modelConfigId: configuration.modelConfigId } : {}),
    }),
    prompt: Object.freeze({ ...snapshot.prompt, text: frozenPrompt }),
    references,
    invocationInputs: Object.freeze([]),
    configuration: configurationSnapshot,
  })
  return Object.freeze({
    command: Object.freeze({
      ...command,
      inputSnapshot,
      configurationSnapshot,
    }),
    snapshot: normalizedSnapshot,
  })
}

/** Validates only the canonical, Main-authored V2 video snapshots persisted on a run. */
export const videoGenerationCommandMatchesGraphSnapshot = (
  command: Pick<
    StartGenerationCommand,
    'configurationSnapshot' | 'inputSnapshot' | 'mediaKind' | 'nodeId' | 'workflowId'
  >,
  snapshot: GenerationInputSnapshot,
): boolean => {
  if (
    command.mediaKind !== 'video' ||
    snapshot.outputMediaKind !== 'video' ||
    command.workflowId !== snapshot.workflowId ||
    command.nodeId !== snapshot.targetNodeId ||
    snapshot.invocationInputs.length !== 0
  ) {
    return false
  }
  const configuration = effectiveConfigurationFrom(command.configurationSnapshot)
  const graphConfiguration = effectiveConfigurationFrom(snapshot.configuration)
  const input = parseVideoGenerationInputSnapshot(command.inputSnapshot)
  if (
    !configuration ||
    !graphConfiguration ||
    !input ||
    !sameEffectiveConfiguration(configuration, graphConfiguration) ||
    !modelMatchesConfiguration(snapshot.model, configuration) ||
    input.prompt !== snapshot.prompt.text
  ) {
    return false
  }
  const normalizedReferences = normalizeVideoGenerationReferences(
    snapshot.references,
    graphConfiguration.generationMode,
    true,
    graphConfiguration.modelId,
    Boolean(graphConfiguration.attachments?.length),
    [...(graphConfiguration.providerResources ?? []), ...(graphConfiguration.officialRegistrations ?? [])],
    // Snapshot equality is structural. Exact provider limits are checked with Main's resolved binding before dispatch.
    {imageMax: 50, videoMax: 50, audioMax: 50, audioRequiresVisualReference: false, lipSyncImageMax: 1},
    klingVideoElementCount(graphConfiguration.modelId, graphConfiguration.generationMode, graphConfiguration.kling),
  )
  const bindings = normalizedReferences ? videoGenerationBindingsFromReferences(normalizedReferences) : undefined
  return (
    bindings !== undefined &&
    sameVideoGenerationReferences(input.references, bindings) &&
    (input.mentions.length === 0 || ['reference', 'edit', 'extend'].includes(graphConfiguration.generationMode)) &&
    videoGenerationMentionsMatchReferences(input.mentions, bindings) &&
    sameVideoGenerationMentions(input.mentions, snapshot.prompt.mentions)
  )
}
