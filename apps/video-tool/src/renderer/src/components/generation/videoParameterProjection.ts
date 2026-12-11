import type { VideoGenerationMode, VideoRatio, VideoResolution } from '@hoodmagic/video-core'
import { isVideoDurationValid, type VideoDurationCapabilities } from './VideoDurationPicker'

export type VideoParameterCapabilities = VideoDurationCapabilities & {
  parameterPolicies?: Readonly<
    Partial<
      Record<
        VideoGenerationMode,
        import('../../../../shared/providerConfigurationV5Contracts').VideoOperationParameterPolicy
      >
    >
  >
  supportedRatios?: readonly VideoRatio[]
  supportedResolutions?: readonly VideoResolution[]
  inputRules?: VideoDurationCapabilities['inputRules'] & { textRatioAdaptive?: boolean }
}

/** A reviewed first-frame role derives output shape without overwriting the user's saved preference. */
export function videoParameterCapabilitiesForInputs<T extends VideoParameterCapabilities>(
  capabilities: T,
  mode: VideoGenerationMode,
  parameters: Pick<import('@hoodmagic/video-core').VideoOperationParameters, 'bailian'>,
): T {
  const policy = capabilities.parameterPolicies?.[mode]
  if (
    mode !== 'reference' ||
    !policy?.bailianParameters?.includes('reference') ||
    parameters.bailian?.reference?.firstFrameImageIndex === undefined
  )
    return capabilities
  return {
    ...capabilities,
    parameterPolicies: { ...capabilities.parameterPolicies, [mode]: { ...policy, ratioSource: 'source' as const } },
  }
}

export type VideoParameterChange = { aspectRatio?: VideoRatio; resolution?: VideoResolution; duration?: number }
export type VideoParameterValues = Readonly<{
  aspectRatio?: VideoRatio | undefined
  resolution?: VideoResolution | undefined
  duration?: number | undefined
}>
export type VideoParameterField = 'ratio' | 'resolution' | 'duration'

export function isProjectedVideoDurationValid(
  duration: number,
  capabilities: VideoDurationCapabilities,
  followsSource = false,
): boolean {
  if (
    !Number.isSafeInteger(duration) ||
    capabilities.inputFactsReady === false ||
    (capabilities.durationMin !== undefined &&
      capabilities.durationMax !== undefined &&
      capabilities.durationMax < capabilities.durationMin)
  )
    return false
  if (followsSource) return duration === -1 && capabilities.allowSmartDuration !== false
  if (duration === -1) {
    // An unavailable model is not evidence that a recorded automatic value was absent.
    return capabilities.allowSmartDuration !== false
  }
  if (capabilities.durationMin === undefined && capabilities.durationMax === undefined) return duration > 0
  return isVideoDurationValid(duration, capabilities)
}

/**
 * Read-only projection of actual intent. transferRecipe markers outrank structural
 * placeholders; source-following rules never rewrite a saved explicit value.
 * Undefined capabilities preserve recorded values, not today's model defaults.
 */
export function projectVideoParameters(
  values: VideoParameterValues,
  capabilities: VideoParameterCapabilities,
  operation?: VideoGenerationMode,
  missingFields: readonly string[] = [],
) {
  const policy = operation ? capabilities.parameterPolicies?.[operation] : undefined
  const ratioFromInput = policy?.ratioSource === 'source'
  const resolutionFromInput = policy?.resolutionSource === 'source'
  const durationFromInput = policy?.durationSource !== undefined && policy.durationSource !== 'user'
  const followsSource =
    ratioFromInput ||
    ((operation === 'edit' || operation === 'extend') &&
      capabilities.inputRules?.operationRatioFollowsSource?.[operation] === true) ||
    ((operation === 'first_frame' || operation === 'first_last_frame') &&
      capabilities.inputRules?.frameRatioAdaptive === true)
  const followsDuration =
    durationFromInput || (operation === 'edit' && capabilities.inputRules?.editDurationFollowsSource === true)
  const ratioAllowed =
    values.aspectRatio !== undefined &&
    (ratioFromInput || !followsSource || values.aspectRatio === 'adaptive') &&
    (capabilities.supportedRatios === undefined || capabilities.supportedRatios.includes(values.aspectRatio)) &&
    !(
      operation === 'text_only' &&
      values.aspectRatio === 'adaptive' &&
      capabilities.inputRules?.textRatioAdaptive === false
    )
  const aspectRatio = !missingFields.includes('ratio') && ratioAllowed ? values.aspectRatio : undefined
  const resolution =
    !missingFields.includes('resolution') &&
    values.resolution !== undefined &&
    (capabilities.supportedResolutions === undefined || capabilities.supportedResolutions.includes(values.resolution))
      ? values.resolution
      : undefined
  const duration =
    !missingFields.includes('duration') &&
    values.duration !== undefined &&
    (durationFromInput ||
      (isProjectedVideoDurationValid(values.duration, capabilities, followsDuration) &&
        (!policy?.durationOptions || policy.durationOptions.includes(values.duration))))
      ? values.duration
      : undefined
  const pendingFields: VideoParameterField[] = []
  if (!ratioFromInput && aspectRatio === undefined) pendingFields.push('ratio')
  if (!resolutionFromInput && resolution === undefined) pendingFields.push('resolution')
  if (!durationFromInput && duration === undefined) pendingFields.push('duration')
  return {
    policy,
    ratioFromInput,
    resolutionFromInput,
    durationFromInput,
    aspectRatio,
    resolution,
    duration,
    followsSource,
    followsDuration,
    pendingFields,
    needsConfiguration: pendingFields.length > 0,
  }
}

export function videoParameterSummary(
  projection: ReturnType<typeof projectVideoParameters>,
  operation?: VideoGenerationMode,
  chinese = true,
): string {
  const parts = [
    projection.ratioFromInput
      ? chinese
        ? '跟随素材比例'
        : 'Source ratio'
      : projection.aspectRatio === undefined
        ? chinese
          ? '比例待选'
          : 'Aspect ratio pending'
        : projection.aspectRatio === 'adaptive'
          ? chinese
            ? '自动'
            : 'Auto'
          : projection.aspectRatio,
    projection.resolutionFromInput
      ? chinese
        ? '跟随素材分辨率'
        : 'Source resolution'
      : projection.resolution === undefined
        ? chinese
          ? '分辨率待选'
          : 'Resolution pending'
        : projection.resolution.toUpperCase(),
  ]
  if (operation !== 'extend' && !projection.followsDuration) {
    parts.push(
      projection.duration === undefined
        ? chinese
          ? '时长待选'
          : 'Duration pending'
        : projection.duration === -1
          ? chinese
            ? '自动'
            : 'Auto'
          : `${projection.duration}${chinese ? '秒' : 's'}`,
    )
  }
  if (projection.durationFromInput)
    parts.push(
      projection.policy?.durationSource === 'audio'
        ? chinese
          ? '时长跟随音频'
          : 'Audio duration'
        : projection.policy?.durationSource === 'provider'
          ? chinese
            ? '服务决定时长'
            : 'Provider duration'
          : chinese
            ? '时长跟随视频'
            : 'Video duration',
    )
  return parts.join(' · ')
}
