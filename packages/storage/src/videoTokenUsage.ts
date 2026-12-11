import type { VideoTokenEstimatePolicy, VideoTokenEstimateResult, VideoTokenEstimateSnapshot } from './usageTypes'

export type UnknownRecord = Record<string, unknown>

export const unavailableSnapshot = (): VideoTokenEstimateSnapshot => ({
  draftMode: 'off',
  minimumFloorRequired: false,
})

export const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const hasOwn = (value: UnknownRecord, key: string): boolean => Object.hasOwn(value, key)

export const hasExactKeys = (
  value: UnknownRecord,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const allowed = new Set([...required, ...optional])
  return required.every((key) => hasOwn(value, key)) && Object.keys(value).every((key) => allowed.has(key))
}

export const nonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 32_768

export const finiteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

export const finitePositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

const clonePolicy = (policy: VideoTokenEstimatePolicy): VideoTokenEstimatePolicy => ({
  formulaVersion: 'volcengine-video-token-v1',
  denominator: 1024,
  supportedOutputSizes: Object.fromEntries(
    Object.entries(policy.supportedOutputSizes).map(([key, size]) => [key, { ...size }]),
  ),
  ...(policy.defaultFramesPerSecond !== undefined ? { defaultFramesPerSecond: policy.defaultFramesPerSecond } : {}),
  ...(policy.draft ? { draft: { ...policy.draft } } : {}),
  minimumFloorRequiredWhenInputVideo: policy.minimumFloorRequiredWhenInputVideo,
  minimumFloors: policy.minimumFloors.map((floor) => ({ ...floor })),
})

export const sanitizeVideoTokenEstimatePolicy = (value: unknown): VideoTokenEstimatePolicy | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['formulaVersion', 'denominator', 'supportedOutputSizes', 'minimumFloorRequiredWhenInputVideo', 'minimumFloors'],
      ['defaultFramesPerSecond', 'draft'],
    ) ||
    value.formulaVersion !== 'volcengine-video-token-v1' ||
    value.denominator !== 1024 ||
    !isRecord(value.supportedOutputSizes) ||
    Object.keys(value.supportedOutputSizes).length === 0 ||
    typeof value.minimumFloorRequiredWhenInputVideo !== 'boolean' ||
    !Array.isArray(value.minimumFloors) ||
    (hasOwn(value, 'defaultFramesPerSecond') && !finitePositive(value.defaultFramesPerSecond))
  ) {
    return undefined
  }

  const supportedOutputSizes: Record<string, { width: number; height: number }> = {}
  for (const [key, candidate] of Object.entries(value.supportedOutputSizes)) {
    if (
      !nonEmptyString(key) ||
      !isRecord(candidate) ||
      !hasExactKeys(candidate, ['width', 'height']) ||
      !Number.isSafeInteger(candidate.width) ||
      !Number.isSafeInteger(candidate.height) ||
      !finitePositive(candidate.width) ||
      !finitePositive(candidate.height)
    ) {
      return undefined
    }
    supportedOutputSizes[key] = { width: candidate.width, height: candidate.height }
  }

  let draft: VideoTokenEstimatePolicy['draft']
  if (hasOwn(value, 'draft')) {
    if (
      !isRecord(value.draft) ||
      !hasExactKeys(value.draft, ['noAudioFactor', 'audioFactor']) ||
      value.draft.noAudioFactor !== 0.7 ||
      value.draft.audioFactor !== 0.6
    ) {
      return undefined
    }
    draft = { noAudioFactor: 0.7, audioFactor: 0.6 }
  }

  const minimumFloors: VideoTokenEstimatePolicy['minimumFloors'] = []
  const seenFloors = new Set<string>()
  for (const candidate of value.minimumFloors) {
    if (
      !isRecord(candidate) ||
      !hasExactKeys(candidate, ['sizeKey', 'outputDurationSeconds', 'tokens']) ||
      !nonEmptyString(candidate.sizeKey) ||
      !finitePositive(candidate.outputDurationSeconds) ||
      !finiteNonNegative(candidate.tokens)
    ) {
      return undefined
    }
    const identity = `${candidate.sizeKey}\u0000${candidate.outputDurationSeconds}`
    if (seenFloors.has(identity)) return undefined
    seenFloors.add(identity)
    minimumFloors.push({
      sizeKey: candidate.sizeKey,
      outputDurationSeconds: candidate.outputDurationSeconds,
      tokens: candidate.tokens,
    })
  }

  return {
    formulaVersion: 'volcengine-video-token-v1',
    denominator: 1024,
    supportedOutputSizes,
    ...(hasOwn(value, 'defaultFramesPerSecond')
      ? { defaultFramesPerSecond: value.defaultFramesPerSecond as number }
      : {}),
    ...(draft ? { draft } : {}),
    minimumFloorRequiredWhenInputVideo: value.minimumFloorRequiredWhenInputVideo,
    minimumFloors,
  }
}

export const sanitizeVideoTokenEstimateSnapshot = (value: unknown): VideoTokenEstimateSnapshot | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['draftMode', 'minimumFloorRequired'],
      [
        'policy',
        'inputVideoDurationSeconds',
        'outputVideoDurationSeconds',
        'outputWidth',
        'outputHeight',
        'framesPerSecond',
        'minimumTokenFloor',
      ],
    ) ||
    !['off', 'no_audio', 'audio'].includes(value.draftMode as string) ||
    typeof value.minimumFloorRequired !== 'boolean'
  ) {
    return undefined
  }
  const policy = hasOwn(value, 'policy') ? sanitizeVideoTokenEstimatePolicy(value.policy) : undefined
  if (hasOwn(value, 'policy') && !policy) return undefined
  if (
    (hasOwn(value, 'inputVideoDurationSeconds') && !finiteNonNegative(value.inputVideoDurationSeconds)) ||
    (hasOwn(value, 'outputVideoDurationSeconds') && !finitePositive(value.outputVideoDurationSeconds)) ||
    (hasOwn(value, 'outputWidth') && !finitePositive(value.outputWidth)) ||
    (hasOwn(value, 'outputHeight') && !finitePositive(value.outputHeight)) ||
    (hasOwn(value, 'framesPerSecond') && !finitePositive(value.framesPerSecond)) ||
    (hasOwn(value, 'minimumTokenFloor') && !finiteNonNegative(value.minimumTokenFloor))
  ) {
    return undefined
  }
  if (hasOwn(value, 'outputWidth') !== hasOwn(value, 'outputHeight')) return undefined

  return {
    ...(policy ? { policy: clonePolicy(policy) } : {}),
    draftMode: value.draftMode as VideoTokenEstimateSnapshot['draftMode'],
    ...(hasOwn(value, 'inputVideoDurationSeconds')
      ? { inputVideoDurationSeconds: value.inputVideoDurationSeconds as number }
      : {}),
    ...(hasOwn(value, 'outputVideoDurationSeconds')
      ? { outputVideoDurationSeconds: value.outputVideoDurationSeconds as number }
      : {}),
    ...(hasOwn(value, 'outputWidth') ? { outputWidth: value.outputWidth as number } : {}),
    ...(hasOwn(value, 'outputHeight') ? { outputHeight: value.outputHeight as number } : {}),
    ...(hasOwn(value, 'framesPerSecond') ? { framesPerSecond: value.framesPerSecond as number } : {}),
    minimumFloorRequired: value.minimumFloorRequired,
    ...(hasOwn(value, 'minimumTokenFloor') ? { minimumTokenFloor: value.minimumTokenFloor as number } : {}),
  }
}

export const estimateVolcengineVideoTokens = (snapshot: VideoTokenEstimateSnapshot): VideoTokenEstimateResult => {
  const policy = sanitizeVideoTokenEstimatePolicy(snapshot.policy)
  if (!policy) return { accuracy: 'unavailable', reason: 'policy_missing' }

  const width = snapshot.outputWidth
  const height = snapshot.outputHeight
  if (width === undefined && height === undefined) {
    return { accuracy: 'unavailable', reason: 'adaptive_output_size' }
  }
  if (!finitePositive(width) || !finitePositive(height)) {
    return { accuracy: 'unavailable', reason: 'invalid_formula_metadata' }
  }
  if (snapshot.outputVideoDurationSeconds === undefined) {
    return { accuracy: 'unavailable', reason: 'smart_output_duration' }
  }
  if (!finitePositive(snapshot.outputVideoDurationSeconds) || !finitePositive(snapshot.framesPerSecond)) {
    return { accuracy: 'unavailable', reason: 'invalid_formula_metadata' }
  }
  if (snapshot.minimumFloorRequired && snapshot.inputVideoDurationSeconds === undefined) {
    return { accuracy: 'unavailable', reason: 'input_video_duration_unknown' }
  }
  if (snapshot.inputVideoDurationSeconds !== undefined && !finiteNonNegative(snapshot.inputVideoDurationSeconds)) {
    return { accuracy: 'unavailable', reason: 'invalid_formula_metadata' }
  }

  // The legacy snapshot has no exact model/stage evidence. In particular these
  // historical 0.7/0.6 factors do not describe Seedance 2.5's two-task Draft mode.
  if (snapshot.draftMode !== 'off') {
    return { accuracy: 'unavailable', reason: 'draft_factor_missing' }
  }

  const formula =
    (((snapshot.inputVideoDurationSeconds ?? 0) + snapshot.outputVideoDurationSeconds) *
      width *
      height *
      snapshot.framesPerSecond) /
    policy.denominator
  const factored = formula

  if (snapshot.minimumFloorRequired) {
    if (!finiteNonNegative(snapshot.minimumTokenFloor)) {
      return { accuracy: 'unavailable', reason: 'minimum_token_policy_missing' }
    }
    return { accuracy: 'estimated', tokens: Math.max(factored, snapshot.minimumTokenFloor) }
  }
  return { accuracy: 'estimated', tokens: factored }
}
