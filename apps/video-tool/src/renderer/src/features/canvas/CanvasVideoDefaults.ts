import type { VideoRatio, VideoResolution } from '@hoodmagic/video-core'

/**
 * Canvas-only graph defaults. They contain no provider connection, endpoint,
 * credential, or adapter availability data; Main validates the selected V5
 * model again before it accepts a generation.
 */
export type CanvasVideoDefaults = Readonly<{
  duration: number
  generateAudio: boolean
  enableWebSearch: boolean
  ratio: VideoRatio
  resolution: VideoResolution
}>

export const canvasVideoDefaults: CanvasVideoDefaults = Object.freeze({
  duration: 5,
  generateAudio: false,
  enableWebSearch: false,
  ratio: 'adaptive',
  resolution: '720p',
})
