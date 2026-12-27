import { videoCreationDenial } from './VideoCreationAdmission'
import { wanReferencePrompt } from './VideoProductInputs'
import { resolveOfficialPortraitReferences, type OfficialPortraitResolver } from './OfficialPortraitReferences'
import type { GenerationRun } from '@hoodmagic/generation-core'
import {
  type GenerationPromptMaterialMentionSnapshot,
  getVideoModelInputRules,
  isVideoAnnotationSerializedPrompt,
  isWorkflowMaterialMentionBindingId,
  klingVideoElementCount,
  parseVideoOperationParameters,
  VIDEO_OPERATION_PARAMETER_KEYS,
  type VideoGenerationRequest,
  type VideoOperationParameters,
  validateVideoGenerationRequest,
} from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import {
  assertVideoAnnotationUserRequirement,
  prepareVideoAnnotation,
  type VideoAnnotationResolver,
} from './VideoAnnotationPreparation'
import { isCanonicalVideoContentIdentity } from './VideoGenerationContentIdentity'
import { parseVideoInputReference } from './VideoGenerationInputReferences'
import type { CanonicalVideoGenerationReference, VideoGenerationReferenceResolver } from './VideoGenerationReferences'
import {
  safeVideoGenerationTransportUrl,
  safeVideoInlineImageTransport,
  supportsInlineLocalImage,
  safeVideoInlineMediaTransport,
  videoGenerationReferenceMatchesResolution,
  videoGenerationRequestContentFor,
} from './VideoGenerationReferenceTransport'
import { assertVideoModelMediaFacts, assertVideoReferenceDurations } from './VideoModelMediaFacts'
import { prepareVideoAttachments, type VideoAttachmentResolver } from './VideoOperationAttachments'
import { compileVideoOperation, compileVideoOperationPrompt } from './VideoOperationCompiler'
import type { VideoProviderGatewayBinding } from './VideoProviderGateway'
import { resolveVideoV5GatewayBinding, VideoV5RuntimeBindingError } from './VideoV5RuntimeBinding'

export type {
  CanonicalVideoGenerationReference,
  ResolvedVideoGenerationReference,
  VideoGenerationReferenceResolver,
} from './VideoGenerationReferences'

const MAX_IDENTIFIER_LENGTH = 256
const MAX_PROMPT_LENGTH = 20_000

const VIDEO_GENERATION_MODES = new Set([
  'text_only',
  'first_frame',
  'last_frame',
  'first_last_frame',
  'reference',
  'edit',
  'extend',
  'avatar',
  'lip_sync',
  'motion_control',
])
const VIDEO_RESOLUTIONS = new Set(['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'])
const VIDEO_RATIOS = new Set(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])

type VideoGenerationMode =
  | 'text_only'
  | 'first_frame'
  | 'last_frame'
  | 'first_last_frame'
  | 'reference'
  | 'edit'
  | 'extend'
  | 'avatar'
  | 'lip_sync'
  | 'motion_control'

export type VideoGenerationRequestPreparerDependencies = Readonly<{
  resolveOfficialPortrait?: OfficialPortraitResolver
  resolveAnnotation?: VideoAnnotationResolver
  resolveAttachments?: VideoAttachmentResolver
  resolveRuntimeBinding?(modelConfigId: string, mediaKind: 'video'): Promise<MainOnlyResolvedProviderRuntimeBinding>
  /** @deprecated Test-shape compatibility only. Active runtime never reads this V4 resolver. */
  resolveMediaModel(modelConfigId: string, mediaKind: 'video'): Promise<unknown>
  /** @deprecated Test-shape compatibility only. Active runtime never reads this V4 credential accessor. */
  getMediaProviderCredential(providerId: string): Promise<unknown>
  references: VideoGenerationReferenceResolver
}>

export type PreparedVideoExecution = Readonly<{
  binding: VideoProviderGatewayBinding
  request: VideoGenerationRequest
}>

export type VideoGenerationRequestPreparerErrorCode =
  | 'video_generation_catalog_invalid'
  | 'video_generation_input_invalid'
  | 'video_generation_input_unavailable'
  | 'video_generation_request_invalid'
  | 'video_generation_run_invalid'
  | 'video_generation_snapshot_invalid'
  | 'video_generation_transport_invalid'
  | 'video_generation_web_search_text_only'
  | 'model_protocol_retired'

export class VideoGenerationRequestPreparerError extends Error {
  constructor(readonly code: VideoGenerationRequestPreparerErrorCode) {
    super(code)
    this.name = 'VideoGenerationRequestPreparerError'
  }
}

type CanonicalVideoGenerationInput = Readonly<{
  prompt: string
  references: readonly CanonicalVideoGenerationReference[]
  mentions: readonly GenerationPromptMaterialMentionSnapshot[]
}>

type CanonicalVideoGenerationConfiguration = Readonly<
  VideoOperationParameters & {
    providerId: string
    modelId: string
    modelConfigId?: string
    resolution: VideoGenerationRequest['resolution']
    ratio: VideoGenerationRequest['ratio']
    duration: number
    generateAudio: boolean
    enableWebSearch: boolean
    watermark: boolean
    returnLastFrame: boolean
    seed?: number
    generationMode: VideoGenerationMode
  }
>

const fail = (code: VideoGenerationRequestPreparerErrorCode): never => {
  throw new VideoGenerationRequestPreparerError(code)
}

const requireValue = <T>(value: T | null | undefined, code: VideoGenerationRequestPreparerErrorCode): T => {
  if (value === null || value === undefined) fail(code)
  return value as T
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    return false
  }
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

const isDenseArray = (value: unknown): value is unknown[] =>
  Array.isArray(value) &&
  Object.keys(value).length === value.length &&
  Reflect.ownKeys(value).every((key) => key === 'length' || /^(?:0|[1-9]\d*)$/u.test(String(key)))

const isNonBlankString = (value: unknown, maximum = MAX_IDENTIFIER_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

const isVideoReferenceMediaKind = (value: unknown): value is CanonicalVideoGenerationReference['mediaKind'] =>
  value === 'image' || value === 'video' || value === 'audio'

const isVideoInputRole = (value: unknown): value is CanonicalVideoGenerationReference['role'] =>
  value === 'first_frame' ||
  value === 'last_frame' ||
  value === 'reference_image' ||
  value === 'reference_video' ||
  value === 'reference_audio'

const hasCanonicalContentHash = (contentHash: unknown, contentIdentity: unknown): contentHash is string =>
  typeof contentHash === 'string' && /^[a-f0-9]{64}$/u.test(contentHash) && contentIdentity === `sha256:${contentHash}`

const expectedRole = (
  mediaKind: CanonicalVideoGenerationReference['mediaKind'],
  generationMode: VideoGenerationMode,
  imageIndex: number,
): CanonicalVideoGenerationReference['role'] | undefined => {
  if (generationMode === 'avatar')
    return mediaKind === 'image' ? 'first_frame' : mediaKind === 'audio' ? 'reference_audio' : undefined
  if (generationMode === 'lip_sync')
    return mediaKind === 'image'
      ? 'reference_image'
      : mediaKind === 'video'
        ? 'reference_video'
        : mediaKind === 'audio'
          ? 'reference_audio'
          : undefined
  if (generationMode === 'motion_control')
    return mediaKind === 'image' ? 'first_frame' : mediaKind === 'video' ? 'reference_video' : undefined
  if (generationMode === 'last_frame') return mediaKind === 'image' ? 'last_frame' : undefined
  if (generationMode === 'first_frame') return mediaKind === 'image' ? 'first_frame' : undefined
  if (generationMode === 'first_last_frame') {
    if (mediaKind !== 'image') return undefined
    return imageIndex === 0 ? 'first_frame' : imageIndex === 1 ? 'last_frame' : undefined
  }
  if (!['reference', 'edit', 'extend'].includes(generationMode)) return undefined
  return mediaKind === 'image' ? 'reference_image' : mediaKind === 'video' ? 'reference_video' : 'reference_audio'
}

const parseReference = parseVideoInputReference

const parsePromptMaterialMention = (value: unknown): GenerationPromptMaterialMentionSnapshot | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, [
      'bindingId',
      'mediaKind',
      'ordinal',
      'sourceNodeId',
      'contentIdentity',
      'contentHash',
      'bindingMode',
    ]) ||
    !isWorkflowMaterialMentionBindingId(value.bindingId) ||
    !isVideoReferenceMediaKind(value.mediaKind) ||
    !Number.isSafeInteger(value.ordinal) ||
    (value.ordinal as number) <= 0 ||
    !isNonBlankString(value.sourceNodeId) ||
    !hasCanonicalContentHash(value.contentHash, value.contentIdentity) ||
    (value.bindingMode !== 'follow_active' && value.bindingMode !== 'pinned' && value.bindingMode !== 'direct') ||
    (value.bindingId.startsWith('direct:') ? value.bindingMode !== 'direct' : value.bindingMode === 'direct')
  ) {
    return undefined
  }
  return Object.freeze({
    bindingId: value.bindingId,
    mediaKind: value.mediaKind,
    ordinal: value.ordinal as number,
    sourceNodeId: value.sourceNodeId,
    contentIdentity: value.contentIdentity as string,
    contentHash: value.contentHash,
    bindingMode: value.bindingMode,
  })
}

const mentionsMatchReferences = (
  mentions: readonly GenerationPromptMaterialMentionSnapshot[],
  references: readonly CanonicalVideoGenerationReference[],
): boolean => {
  const ordinalByKind: Record<CanonicalVideoGenerationReference['mediaKind'], number> = {
    image: 0,
    video: 0,
    audio: 0,
  }
  const referenceByOrdinal = new Map<string, CanonicalVideoGenerationReference>()
  for (const reference of [...references].sort((left, right) => left.order - right.order)) {
    ordinalByKind[reference.mediaKind] += 1
    const ordinal = ordinalByKind[reference.mediaKind]
    referenceByOrdinal.set(`${reference.mediaKind}\u0000${ordinal}`, reference)
  }
  const bindings = new Set<string>()
  for (const mention of mentions) {
    if (bindings.has(mention.bindingId)) return false
    bindings.add(mention.bindingId)
    const reference = referenceByOrdinal.get(`${mention.mediaKind}\u0000${mention.ordinal}`)
    if (
      !reference ||
      reference.contentIdentity !== mention.contentIdentity ||
      reference.contentHash !== mention.contentHash
    ) {
      return false
    }
  }
  return true
}

const referencesMatchMode = (
  references: readonly CanonicalVideoGenerationReference[],
  generationMode: VideoGenerationMode,
  mentions: readonly GenerationPromptMaterialMentionSnapshot[],
  model: string,
  hasAttachments = false,
  providerResources: readonly Pick<import('@hoodmagic/video-core').ProviderResourceReference, 'mediaKind'>[] = [],
  inputRules?: import('@hoodmagic/video-core').VideoModelInputRules,
  elementCount = 0,
): boolean => {
  if (
    providerResources.length &&
    (!['reference', 'edit', 'extend'].includes(generationMode) ||
      (generationMode !== 'reference' && providerResources.some((ref) => ref.mediaKind === 'video')))
  )
    return false
  const limits = inputRules ?? getVideoModelInputRules(model)
  const identities = new Set<string>()
  const counts: Record<CanonicalVideoGenerationReference['mediaKind'], number> = { image: 0, video: 0, audio: 0 }
  for (const resource of providerResources) counts[resource.mediaKind] += 1
  let imageIndex = 0
  for (const [index, reference] of references.entries()) {
    if (reference.order !== index) return false
    const identity =
      reference.kind === 'storyboard_cell_content'
        ? `cell\u0000${reference.bookId}\u0000${reference.cellId}\u0000${reference.contentId}\u0000${reference.role}`
        : reference.kind === 'workbench_content'
        ? `workbench\u0000${reference.contentId}\u0000${reference.role}`
        : reference.kind === 'asset'
          ? `asset\u0000${reference.assetId}`
          : `artifact\u0000${reference.runId}\u0000${reference.artifactId}`
    if (identities.has(identity)) return false
    identities.add(identity)
    const role = expectedRole(reference.mediaKind, generationMode, imageIndex)
    const specializedImageRole =
      ['avatar', 'motion_control'].includes(generationMode) &&
      reference.mediaKind === 'image' &&
      reference.role === 'reference_image'
    if (!role || (role !== reference.role && !specializedImageRole)) return false
    counts[reference.mediaKind] += 1
    if (reference.mediaKind === 'image') imageIndex += 1
  }

  if (counts.image > limits.imageMax || counts.video > limits.videoMax || counts.audio > limits.audioMax) return false
  if (mentions.length > 0 && !['reference', 'edit', 'extend'].includes(generationMode)) return false
  if (generationMode === 'avatar') return counts.image === 1 && counts.audio === 1 && counts.video === 0
  if (generationMode === 'lip_sync')
    return (
      counts.video === 1 &&
      counts.audio === 1 &&
      counts.image <= (('lipSyncImageMax' in limits ? limits.lipSyncImageMax : 0) ?? 0)
    )
  if (generationMode === 'motion_control') return counts.image === 1 && counts.video === 1 && counts.audio === 0
  if (generationMode === 'text_only') return references.length === 0
  if (generationMode === 'last_frame') return counts.image === 1 && counts.video === 0 && counts.audio === 0
  if ((generationMode === 'edit' || generationMode === 'extend') && counts.video === 0) return false
  if (generationMode === 'first_frame') return counts.image === 1 && counts.video === 0 && counts.audio === 0
  if (generationMode === 'first_last_frame') return counts.image === 2 && counts.video === 0 && counts.audio === 0
  return (
    (references.length + providerResources.length + elementCount > 0 || hasAttachments) &&
    (!limits.audioRequiresVisualReference || counts.image + counts.video + elementCount > 0) &&
    mentionsMatchReferences(mentions, references)
  )
}

const decodeInput = (value: unknown): CanonicalVideoGenerationInput | undefined => {
  if (
    !isPlainRecord(value) ||
    !hasExactKeys(value, ['prompt', 'references'], ['mentions']) ||
    typeof value.prompt !== 'string' ||
    value.prompt.length > MAX_PROMPT_LENGTH ||
    !isVideoAnnotationSerializedPrompt(value.prompt) ||
    !isDenseArray(value.references)
  ) {
    return undefined
  }
  const references: CanonicalVideoGenerationReference[] = []
  for (const candidate of value.references) {
    const reference = parseReference(candidate)
    if (!reference) return undefined
    references.push(reference)
  }
  if (Object.hasOwn(value, 'mentions') && !isDenseArray(value.mentions)) return undefined
  const mentions: GenerationPromptMaterialMentionSnapshot[] = []
  for (const candidate of (value.mentions ?? []) as unknown[]) {
    const mention = parsePromptMaterialMention(candidate)
    if (!mention) return undefined
    mentions.push(mention)
  }
  return Object.freeze({
    prompt: value.prompt,
    references: Object.freeze(references),
    mentions: Object.freeze(mentions),
  })
}

const decodeConfiguration = (value: unknown): CanonicalVideoGenerationConfiguration | undefined => {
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
    typeof value.generationMode !== 'string' ||
    !VIDEO_GENERATION_MODES.has(value.generationMode)
  ) {
    return undefined
  }
  return Object.freeze({
    providerId: value.providerId,
    modelId: value.modelId,
    ...(Object.hasOwn(value, 'modelConfigId') ? { modelConfigId: value.modelConfigId as string } : {}),
    ...parseVideoOperationParameters(value),
    resolution: value.resolution as VideoGenerationRequest['resolution'],
    ratio: value.ratio as VideoGenerationRequest['ratio'],
    duration: value.duration as number,
    generateAudio: value.generateAudio,
    enableWebSearch: value.enableWebSearch,
    watermark: value.watermark,
    returnLastFrame: value.returnLastFrame,
    ...(value.seed !== undefined ? { seed: value.seed as number } : {}),
    generationMode: value.generationMode as VideoGenerationMode,
  })
}

const requireNotAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) fail('video_generation_input_unavailable')
}

export class VideoGenerationRequestPreparer {
  constructor(private readonly dependencies: VideoGenerationRequestPreparerDependencies) {}

  async prepare(run: GenerationRun, signal?: AbortSignal): Promise<PreparedVideoExecution> {
    requireNotAborted(signal)
    if (run.mediaKind !== 'video') fail('video_generation_run_invalid')

    const input = requireValue(decodeInput(run.inputSnapshot), 'video_generation_snapshot_invalid')
    const configuration = requireValue(
      decodeConfiguration(run.configurationSnapshot),
      'video_generation_snapshot_invalid',
    )
    const modelConfigId = requireValue(configuration.modelConfigId, 'video_generation_snapshot_invalid')

    let runtimeBinding: MainOnlyResolvedProviderRuntimeBinding
    try {
      const resolver = this.dependencies.resolveRuntimeBinding
      if (!resolver) return fail('video_generation_catalog_invalid')
      runtimeBinding = await resolver(modelConfigId, 'video')
    } catch (error) {
      if (error instanceof VideoV5RuntimeBindingError && error.code === 'model_protocol_retired') {
        return fail('model_protocol_retired')
      }
      if ((error as { code?: unknown }).code === 'model_protocol_retired') return fail('model_protocol_retired')
      return fail('video_generation_catalog_invalid')
    }
    requireNotAborted(signal)
    if (
      runtimeBinding.mediaKind !== 'video' ||
      runtimeBinding.modelConfigId !== modelConfigId ||
      runtimeBinding.providerProfileId !== configuration.providerId ||
      runtimeBinding.upstreamModel !== configuration.modelId
    ) {
      fail('video_generation_catalog_invalid')
    }
    let binding: VideoProviderGatewayBinding
    try {
      binding = resolveVideoV5GatewayBinding(runtimeBinding)
    } catch (error) {
      if (error instanceof VideoV5RuntimeBindingError && error.code === 'model_protocol_retired') {
        return fail('model_protocol_retired')
      }
      return fail('video_generation_catalog_invalid')
    }
    if (configuration.providerResources?.length) return fail('model_protocol_retired')
    const denial = videoCreationDenial(runtimeBinding, binding.config.baseUrl, configuration, input.references)
    if (denial) return fail(denial)
    const inputRules = getVideoModelInputRules(configuration.modelId)
    const registrationSelections = configuration.officialRegistrations ?? []
    const officialAssetReferences = await resolveOfficialPortraitReferences(registrationSelections, runtimeBinding, configuration.generationMode, configuration.duration, this.dependencies.resolveOfficialPortrait)
    const elementCount =
      binding.provider === 'kling'
        ? klingVideoElementCount(configuration.modelId, configuration.generationMode, configuration.kling)
        : 0
    if (
      !referencesMatchMode(
        input.references,
        configuration.generationMode,
        input.mentions,
        configuration.modelId,
        Boolean(configuration.attachments?.length),
        registrationSelections,
        inputRules,
        elementCount,
      )
    )
      fail('video_generation_snapshot_invalid')
    const configuredModel = requireValue(binding.config.models[0], 'video_generation_catalog_invalid')
    if (configuration.enableWebSearch && !configuredModel.supportsWebSearch) {
      fail('video_generation_request_invalid')
    }

    if (
      configuration.generationMode === 'edit' ||
      configuration.generationMode === 'extend' ||
      (configuration.generationMode === 'lip_sync' && configuration.primarySource)
    ) {
      const primary = configuration.primarySource
      const videos = input.references.filter((reference) => reference.mediaKind === 'video')
      const matches = videos.filter((reference) =>
        primary?.kind === 'asset'
          ? reference.kind === 'asset' && reference.assetId === primary.assetId
          : primary?.kind === 'generation_artifact' &&
            reference.kind === 'generation_artifact' &&
            reference.runId === primary.runId &&
            reference.artifactId === primary.artifactId,
      )
      // Identity alone is insufficient: an imported/local alias can contain the
      // same primary bytes. Reject before annotations or cloud promotion.
      if (
        matches.length !== 1 ||
        videos.filter((reference) => reference.contentHash === matches[0]!.contentHash).length !== 1
      ) {
        fail('video_generation_input_invalid')
      }
    }
    const annotation = await prepareVideoAnnotation(
      configuration,
      configuration.generationMode,
      runtimeBinding,
      this.dependencies.resolveAnnotation,
      input.prompt,
    )
    requireNotAborted(signal)
    if (
      configuration.generationMode === 'edit' &&
      getVideoModelInputRules(configuration.modelId).promptRequired
    )
      assertVideoAnnotationUserRequirement(input.prompt, annotation, configuration.annotationPrompt)
    const existingImages = new Set(
      input.references.filter((reference) => reference.mediaKind === 'image').map((reference) => reference.contentHash),
    )
    const references: readonly CanonicalVideoGenerationReference[] = Object.freeze([
      ...input.references,
      ...[...new Map(annotation.frames.map((frame) => [frame.contentHash, frame])).values()]
        .filter((frame) => !existingImages.has(frame.contentHash))
        .map((frame, index) =>
          Object.freeze({
            kind: 'asset' as const,
            origin: 'uploaded_asset' as const,
            assetId: frame.assetId,
            contentIdentity: `sha256:${frame.contentHash}`,
            contentHash: frame.contentHash,
            mediaKind: 'image' as const,
            role: 'reference_image' as const,
            order: input.references.length + index,
          }),
        ),
    ])
    if (
      !referencesMatchMode(
        references,
        configuration.generationMode,
        input.mentions,
        configuration.modelId,
        Boolean(configuration.attachments?.length),
        registrationSelections,
        inputRules,
        elementCount,
      )
    )
      fail('video_generation_request_invalid')
    if (configuration.annotationDocument) {
      const videos = references.filter((reference) => reference.mediaKind === 'video')
      const primary = configuration.primarySource
      const ordinal =
        videos.findIndex((reference) =>
          primary?.kind === 'asset'
            ? reference.kind === 'asset' && reference.assetId === primary.assetId
            : primary?.kind === 'generation_artifact' &&
              reference.kind === 'generation_artifact' &&
              reference.runId === primary.runId &&
              reference.artifactId === primary.artifactId,
        ) + 1
      const images = references.filter((reference) => reference.mediaKind === 'image')
      compileVideoOperationPrompt(
        {
          ...configuration,
          model: configuration.modelId,
          mode: configuration.generationMode,
          prompt: input.prompt,
          ...(annotation.editRange ? { editRange: annotation.editRange } : {}),
        },
        ordinal,
        annotation.frames.map((frame) => ({
          ...frame,
          imageOrdinal: images.findIndex((reference) => reference.contentHash === frame.contentHash) + 1,
        })),
      )
    }
    const resolvedReferences = await Promise.all(
      references.map(async (reference) => {
        const resolved = requireValue(
          await this.dependencies.references
            .resolve({
              workflowId: run.workflowId,
              runId: run.id,
              providerId: runtimeBinding.providerProfileId,
              modelConfigId,
              reference,
              ...(signal ? { signal } : {}),
            }),
          'video_generation_input_unavailable',
        )
        requireNotAborted(signal)
        if (!videoGenerationReferenceMatchesResolution(run, reference, resolved)) {
          fail('video_generation_input_invalid')
        }
        const inline =
          runtimeBinding.providerDefinitionId === 'google' && runtimeBinding.adapterId === 'google.video'
            ? safeVideoInlineMediaTransport(resolved.url)
            : reference.mediaKind === 'image' && supportsInlineLocalImage(runtimeBinding)
              ? safeVideoInlineImageTransport(resolved.url)
              : undefined
        const url = requireValue(
          inline ?? safeVideoGenerationTransportUrl(resolved.url),
          'video_generation_transport_invalid',
        )
        assertVideoModelMediaFacts(resolved.mediaFacts, reference.mediaKind, configuration.modelId)
        return Object.freeze({ reference, url, mediaFacts: resolved.mediaFacts, generatedBy: resolved.generatedBy })
      }),
    )

      assertVideoReferenceDurations(
        [...officialAssetReferences.map(item => ({kind:item.mediaKind,facts:item.mediaFacts})), ...resolvedReferences.map((item) => ({
          kind: item.reference.mediaKind,
          ...(item.mediaFacts ? { facts: item.mediaFacts } : {}),
        }))],
        configuration.modelId,
        configuration.duration,
      )
    const firstFrame = configuration.bailian?.reference?.firstFrameImageIndex
    const prompt = configuration.modelId === 'wan2.6-r2v' || configuration.modelId === 'wan2.6-r2v-flash' || firstFrame !== undefined
      ? wanReferencePrompt(input.prompt, references, input.mentions, firstFrame) : input.prompt
    const content: VideoGenerationRequest['content'] = [
      Object.freeze({ type: 'text' as const, text: prompt }),
      ...resolvedReferences.map(({ reference, url }) =>
        requireValue(videoGenerationRequestContentFor(reference, url), 'video_generation_snapshot_invalid'),
      ),
    ]
    Object.freeze(content)
    const tools = configuration.enableWebSearch
      ? ([Object.freeze({ type: 'web_search' as const })] as NonNullable<VideoGenerationRequest['tools']>)
      : undefined
    if (tools) Object.freeze(tools)
    const operationParameters = parseVideoOperationParameters(configuration as unknown as Record<string, unknown>)
    // Lip sync uses the authoritative video reference plus its scoped detection receipt.
    // Keep the local primary identity in the frozen recipe, but do not send edit-only parameters.
    const { primarySource: _lipPrimarySource, ...lipParameters } = operationParameters ?? {}
    const operationRequest: VideoGenerationRequest = compileVideoOperation(
      Object.freeze({
        ...(configuration.generationMode === 'lip_sync' ? lipParameters : operationParameters),
        ...(annotation.editRange ? { editRange: annotation.editRange } : {}),
        provider: binding.provider,
        modelConfigId,
        model: configuration.modelId,
        prompt,
        mode: configuration.generationMode,
        content,
        resolution: configuration.resolution,
        ratio: configuration.ratio,
        duration: configuration.duration,
        generateAudio: configuration.generateAudio,
        watermark: configuration.watermark,
        returnLastFrame: configuration.returnLastFrame,
        ...(configuration.seed !== undefined ? { seed: configuration.seed } : {}),
        ...(tools ? { tools } : {}),
      }),
      resolvedReferences
        .filter(
          (
            item,
          ): item is typeof item & {
            reference: Exclude<CanonicalVideoGenerationReference, { kind: 'workbench_content' | 'storyboard_cell_content' }>
          } => item.reference.mediaKind === 'video' && item.reference.kind !== 'workbench_content' && item.reference.kind !== 'storyboard_cell_content',
        )
        .map((item) => ({
          identity:
            item.reference.kind === 'asset'
              ? { kind: 'asset' as const, assetId: item.reference.assetId }
              : {
                  kind: 'generation_artifact' as const,
                  artifactId: item.reference.artifactId,
                  runId: item.reference.runId,
                },
          url: item.url,
          facts: item.mediaFacts,
        })),
      annotation.frames.map((frame) => ({
        ...frame,
        url: resolvedReferences.find(
          (item) => item.reference.mediaKind === 'image' && item.reference.contentHash === frame.contentHash,
        )!.url,
      })),
    )
    const request = await prepareVideoAttachments(
      operationRequest,
      runtimeBinding.providerConnectionId,
      this.dependencies.resolveAttachments,
      signal,
    )
    if (!validateVideoGenerationRequest({ ...request, officialAssetReferences }, configuredModel).ok) {
      fail('video_generation_request_invalid')
    }

    return Object.freeze({
      binding,
      request: Object.freeze({
        ...request,
        ...(officialAssetReferences.length ? { officialAssetReferences } : {}),
        ...(request.kling?.editSession
          ? { editSessionOwner: `canvas:${run.workflowId}:${run.nodeId}`, editSessionSubmissionId: run.id }
          : {}),
        ...(['kling', 'google', 'bailian', 'minimax'].includes(binding.provider)
          ? {
              providerMedia: Object.freeze(
                resolvedReferences.map(({ reference, url, mediaFacts, generatedBy }) => ({
                  kind: reference.mediaKind,
                  url,
                  contentIdentity: reference.contentIdentity,
                  ...(mediaFacts ?? {}),
                  ...(generatedBy ? { generatedBy } : {}),
                })),
              ),
            }
          : {}),
      }),
    })
  }

  async discard(_prepared: PreparedVideoExecution): Promise<void> {}
}
