import type { VideoTaskError, VideoTaskUsage } from '@hoodmagic/video-core'

const safeProviderCodePattern = /^[A-Za-z0-9_.:-]{1,128}$/u

export const safeVideoProviderOutputUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.trim() !== value || value.length === 0 || value.length > 16_384) {
    return undefined
  }
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.hostname
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

export const safeVideoProviderTaskError = (value: VideoTaskError | undefined): VideoTaskError | undefined => {
  if (!value) return undefined
  const code = typeof value.code === 'string' && safeProviderCodePattern.test(value.code) ? value.code : undefined
  return Object.freeze({
    ...(code ? { code } : {}),
    message: 'Video provider reported a failed task.',
  })
}

export const safeVideoProviderTaskUsage = (value: VideoTaskUsage | undefined): VideoTaskUsage | undefined => {
  if (!value) return undefined
  const finite = (candidate: unknown): number | undefined =>
    typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0 ? candidate : undefined
  const totalTokens = finite(value.totalTokens)
  const completionTokens = finite(value.completionTokens)
  const webSearch = finite(value.toolUsage?.webSearch)
  if (totalTokens === undefined && completionTokens === undefined && webSearch === undefined) return undefined
  return Object.freeze({
    ...(totalTokens === undefined ? {} : { totalTokens }),
    ...(completionTokens === undefined ? {} : { completionTokens }),
    ...(webSearch === undefined ? {} : { toolUsage: Object.freeze({ webSearch }) }),
  })
}
