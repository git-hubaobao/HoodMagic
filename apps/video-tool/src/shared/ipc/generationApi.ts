import type { AudioGenerationIpcApi } from './audioGeneration'
import type { MiniMaxLyricsIpcApi } from './minimaxLyrics'
import type { MiniMaxCoverIpcApi } from './minimaxCover'
import type { ImageGenerationIpcApi } from './imageGeneration'
import type { TextGenerationIpcApi } from './textGeneration'
import type { VideoGenerationIpcApi } from './videoGeneration'

export * from './audioGeneration'
export * from './minimaxLyrics'
export * from './imageGeneration'
export * from './textGeneration'
export * from './videoGeneration'

export type GenerationIpcApi = MiniMaxCoverIpcApi & MiniMaxLyricsIpcApi &
  AudioGenerationIpcApi &
  ImageGenerationIpcApi &
  TextGenerationIpcApi &
  VideoGenerationIpcApi
