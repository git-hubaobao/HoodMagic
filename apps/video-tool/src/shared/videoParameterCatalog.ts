import type { VideoRatio, VideoResolution } from '@hoodmagic/video-core'

/** Editing choices are independent of configured models; execution validates capabilities. */
export const VIDEO_RATIO_CATALOG: readonly VideoRatio[] = ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
export const VIDEO_BASE_RESOLUTIONS: readonly VideoResolution[] = ['480p', '720p', '1080p', '4k']
export const VIDEO_RESOLUTION_CATALOG: readonly VideoResolution[] = [...VIDEO_BASE_RESOLUTIONS, '360p', '512p', '540p', '768p', '2k']
/** Book editing has a short, model-independent menu. Values keep the video contract identities. */
export const STORYBOARD_RESOLUTION_CATALOG: readonly VideoResolution[] = ['480p', '720p', '2k', '4k']
export const STORYBOARD_DURATION_CATALOG: readonly number[] = Array.from({ length: 27 }, (_, i) => i + 4)
export function videoRatioLabel(value: string, chinese: boolean): string { return value === 'adaptive' ? chinese ? '自动' : 'Auto' : value }
export function videoResolutionLabel(value: string): string { return value.toUpperCase() }
export function videoResolutionOptions(values: readonly VideoResolution[] = []): readonly VideoResolution[] {
  const available = new Set([...VIDEO_BASE_RESOLUTIONS, ...values])
  return VIDEO_RESOLUTION_CATALOG.filter(value => available.has(value))
}
