import {
  type CanvasGenerationWireFailure,
  canvasGenerationBridgeError,
  canvasGenerationFailureCode,
} from '../shared/ipc/canvasGenerationFailure'
import {
  CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS,
  CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS,
} from '../shared/ipc/canvasMaterialMention'
import { CANVAS_NODE_GENERATION_IPC_CHANNELS } from '../shared/ipc/canvasNodeGeneration'
import { CANVAS_RUNTIME_VIEWS_IPC_CHANNELS } from '../shared/ipc/canvasRuntimeViews'
import { MINIMAX_LYRICS_IPC_CHANNEL } from '../shared/ipc/minimaxLyrics'
import { MINIMAX_COVER_IPC_CHANNEL } from '../shared/ipc/minimaxCover'
import {
  AUDIO_GENERATION_V2_IPC_CHANNELS,
  CANVAS_GENERATION_IPC_CHANNELS,
  IMAGE_GENERATION_V2_IPC_CHANNELS,
  TEXT_GENERATION_IPC_CHANNELS,
  VIDEO_GENERATION_V2_IPC_CHANNELS,
  type VideoToolApi,
} from '../shared/video'

type GenerationV2IpcRenderer = Readonly<{
  invoke(channel: string, ...args: readonly unknown[]): Promise<unknown>
}>

type GenerationV2IpcApi = Pick<
  VideoToolApi,
  | 'getAudioGenerationAvailability'
  | 'writeMiniMaxLyrics'
  | 'miniMaxCover'
  | 'getAudioWaveform'
  | 'generateCanvasText'
  | 'getCanvasRuntimeViews'
  | 'preflightCanvasNodeGeneration'
  | 'startCanvasNodeGeneration'
  | 'bindAndAdoptCanvasAsset'
  | 'detachCanvasAsset'
  | 'getVideoPromptMaterialMentionCandidates'
  | 'chooseCanvasVideoPromptMaterialMention'
  | 'getAudioPromptMaterialMentionCandidates'
  | 'chooseCanvasAudioPromptMaterialMention'
  | 'startTextGeneration'
  | 'retryTextGeneration'
  | 'cancelTextGeneration'
  | 'recoverTextGenerationOutput'
  | 'getTextGenerationNodeView'
  | 'readTextGenerationEvents'
  | 'pinTextArtifact'
  | 'resumeTextAutoSelection'
  | 'importTextGenerationInput'
  | 'retryAudioGeneration'
  | 'recoverAudioGenerationResult'
  | 'cancelAudioGeneration'
  | 'getAudioGenerationNodeView'
  | 'readAudioGenerationEvents'
  | 'pinAudioArtifact'
  | 'resumeAudioAutoSelection'
  | 'downloadAudioArtifact'
  | 'revealAudioArtifact'
  | 'startImageGeneration'
  | 'retryImageGeneration'
  | 'cancelImageGeneration'
  | 'getImageGenerationNodeView'
  | 'pinImageArtifact'
  | 'resumeImageAutoSelection'
  | 'persistImageGenerationInput'
  | 'detectVideoFaces'
  | 'invalidateVideoFaces'
  | 'startVideoGeneration'
  | 'retryVideoGeneration'
  | 'reconcileVideoGenerationResult'
  | 'cancelVideoGeneration'
  | 'getVideoGenerationNodeView'
  | 'readVideoGenerationEvents'
  | 'pinVideoArtifact'
  | 'resumeVideoAutoSelection'
>

/**
 * Keeps the renderer bridge mechanically narrow: media V2 API methods forward
 * only their shared contract payloads to their dedicated IPC channels.
 */
export const createGenerationV2IpcApi = (ipcRenderer: GenerationV2IpcRenderer): GenerationV2IpcApi => ({
  writeMiniMaxLyrics: (request) =>
    ipcRenderer.invoke(MINIMAX_LYRICS_IPC_CHANNEL, request) as ReturnType<VideoToolApi['writeMiniMaxLyrics']>,
  miniMaxCover: (request) =>
    ipcRenderer.invoke(MINIMAX_COVER_IPC_CHANNEL, request) as ReturnType<VideoToolApi['miniMaxCover']>,
  getAudioGenerationAvailability: () =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getAvailability) as ReturnType<
      VideoToolApi['getAudioGenerationAvailability']
    >,
  generateCanvasText: (request) =>
    ipcRenderer.invoke(CANVAS_GENERATION_IPC_CHANNELS.generateText, request) as ReturnType<
      VideoToolApi['generateCanvasText']
    >,
  getCanvasRuntimeViews: (request) =>
    ipcRenderer.invoke(CANVAS_RUNTIME_VIEWS_IPC_CHANNELS.getViews, request) as ReturnType<
      VideoToolApi['getCanvasRuntimeViews']
    >,
  preflightCanvasNodeGeneration: (request) =>
    ipcRenderer.invoke(CANVAS_NODE_GENERATION_IPC_CHANNELS.preflight, request) as ReturnType<
      VideoToolApi['preflightCanvasNodeGeneration']
    >,
  startCanvasNodeGeneration: async (request) => {
    const result = (await ipcRenderer.invoke(CANVAS_NODE_GENERATION_IPC_CHANNELS.start, request)) as
      | Awaited<ReturnType<VideoToolApi['startCanvasNodeGeneration']>>
      | CanvasGenerationWireFailure
    if (result && 'ok' in result && result.ok === false) {
      throw canvasGenerationBridgeError(canvasGenerationFailureCode(result.error.code) ?? 'canvas_generation_failed')
    }
    return result as Awaited<ReturnType<VideoToolApi['startCanvasNodeGeneration']>>
  },
  bindAndAdoptCanvasAsset: (request) =>
    ipcRenderer.invoke(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset, request) as ReturnType<
      VideoToolApi['bindAndAdoptCanvasAsset']
    >,
  detachCanvasAsset: (request) =>
    ipcRenderer.invoke(CANVAS_NODE_GENERATION_IPC_CHANNELS.detachAsset, request) as ReturnType<
      VideoToolApi['detachCanvasAsset']
    >,
  getVideoPromptMaterialMentionCandidates: (request) =>
    ipcRenderer.invoke(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.getCandidates, request) as ReturnType<
      VideoToolApi['getVideoPromptMaterialMentionCandidates']
    >,
  chooseCanvasVideoPromptMaterialMention: (request) =>
    ipcRenderer.invoke(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.choose, request) as ReturnType<
      VideoToolApi['chooseCanvasVideoPromptMaterialMention']
    >,
  getAudioPromptMaterialMentionCandidates: (request) =>
    ipcRenderer.invoke(CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS.getCandidates, request) as ReturnType<
      VideoToolApi['getAudioPromptMaterialMentionCandidates']
    >,
  chooseCanvasAudioPromptMaterialMention: (request) =>
    ipcRenderer.invoke(CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS.choose, request) as ReturnType<
      VideoToolApi['chooseCanvasAudioPromptMaterialMention']
    >,
  startTextGeneration: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.start, request) as ReturnType<VideoToolApi['startTextGeneration']>,
  importTextGenerationInput: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.importInput, request) as ReturnType<
      VideoToolApi['importTextGenerationInput']
    >,
  retryTextGeneration: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.retrySameSnapshot, request) as ReturnType<
      VideoToolApi['retryTextGeneration']
    >,
  cancelTextGeneration: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.cancel, request) as ReturnType<
      VideoToolApi['cancelTextGeneration']
    >,
  recoverTextGenerationOutput: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.recoverLocalOutput, request) as ReturnType<VideoToolApi['recoverTextGenerationOutput']>,
  getTextGenerationNodeView: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.getNodeView, request) as ReturnType<
      VideoToolApi['getTextGenerationNodeView']
    >,
  readTextGenerationEvents: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.readEvents, request) as ReturnType<
      VideoToolApi['readTextGenerationEvents']
    >,
  pinTextArtifact: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.pinArtifact, request) as ReturnType<
      VideoToolApi['pinTextArtifact']
    >,
  resumeTextAutoSelection: (request) =>
    ipcRenderer.invoke(TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection, request) as ReturnType<
      VideoToolApi['resumeTextAutoSelection']
    >,
  retryAudioGeneration: async (request) => {
    const result = (await ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, request)) as
      | Awaited<ReturnType<VideoToolApi['retryAudioGeneration']>>
      | CanvasGenerationWireFailure
    if (result && 'ok' in result && result.ok === false) {
      throw canvasGenerationBridgeError(canvasGenerationFailureCode(result.error.code) ?? 'canvas_generation_failed')
    }
    return result as Awaited<ReturnType<VideoToolApi['retryAudioGeneration']>>
  },
  recoverAudioGenerationResult: async (request) => {
    const result = (await ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.recoverResult, request)) as
      | Awaited<ReturnType<VideoToolApi['recoverAudioGenerationResult']>> | CanvasGenerationWireFailure
    if (result && 'ok' in result && result.ok === false) {
      throw canvasGenerationBridgeError(canvasGenerationFailureCode(result.error.code) ?? 'audio_result_save_failed')
    }
    return result as Awaited<ReturnType<VideoToolApi['recoverAudioGenerationResult']>>
  },
  cancelAudioGeneration: (request) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.cancel, request) as ReturnType<
      VideoToolApi['cancelAudioGeneration']
    >,
  getAudioGenerationNodeView: (request) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getNodeView, request) as ReturnType<
      VideoToolApi['getAudioGenerationNodeView']
    >,
  readAudioGenerationEvents: (request) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.readEvents, request) as ReturnType<
      VideoToolApi['readAudioGenerationEvents']
    >,
  pinAudioArtifact: (request) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.pinArtifact, request) as ReturnType<
      VideoToolApi['pinAudioArtifact']
    >,
  resumeAudioAutoSelection: (request) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, request) as ReturnType<
      VideoToolApi['resumeAudioAutoSelection']
    >,
  downloadAudioArtifact: (artifactId) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.downloadArtifact, artifactId) as ReturnType<
      VideoToolApi['downloadAudioArtifact']
    >,
  getAudioWaveform: (source) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, source) as ReturnType<
      VideoToolApi['getAudioWaveform']
    >,
  revealAudioArtifact: (artifactId) =>
    ipcRenderer.invoke(AUDIO_GENERATION_V2_IPC_CHANNELS.revealArtifact, artifactId) as ReturnType<
      VideoToolApi['revealAudioArtifact']
    >,
  startImageGeneration: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.start, request) as ReturnType<
      VideoToolApi['startImageGeneration']
    >,
  retryImageGeneration: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, request) as ReturnType<
      VideoToolApi['retryImageGeneration']
    >,
  cancelImageGeneration: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.cancel, request) as ReturnType<
      VideoToolApi['cancelImageGeneration']
    >,
  getImageGenerationNodeView: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.getNodeView, request) as ReturnType<
      VideoToolApi['getImageGenerationNodeView']
    >,
  pinImageArtifact: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.pinArtifact, request) as ReturnType<
      VideoToolApi['pinImageArtifact']
    >,
  resumeImageAutoSelection: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, request) as ReturnType<
      VideoToolApi['resumeImageAutoSelection']
    >,
  persistImageGenerationInput: (request) =>
    ipcRenderer.invoke(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput, request) as ReturnType<
      VideoToolApi['persistImageGenerationInput']
    >,
  detectVideoFaces: (request) => ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.detectFaces, request) as ReturnType<VideoToolApi['detectVideoFaces']>,
  invalidateVideoFaces: (request) => ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.invalidateFaces, request) as ReturnType<VideoToolApi['invalidateVideoFaces']>,
  startVideoGeneration: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.start, request) as ReturnType<
      VideoToolApi['startVideoGeneration']
    >,
  retryVideoGeneration: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, request) as ReturnType<
      VideoToolApi['retryVideoGeneration']
    >,
  reconcileVideoGenerationResult: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.reconcileResult, request) as ReturnType<
      VideoToolApi['reconcileVideoGenerationResult']
    >,
  cancelVideoGeneration: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.cancel, request) as ReturnType<
      VideoToolApi['cancelVideoGeneration']
    >,
  getVideoGenerationNodeView: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.getNodeView, request) as ReturnType<
      VideoToolApi['getVideoGenerationNodeView']
    >,
  readVideoGenerationEvents: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.readEvents, request) as ReturnType<
      VideoToolApi['readVideoGenerationEvents']
    >,
  pinVideoArtifact: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.pinArtifact, request) as ReturnType<
      VideoToolApi['pinVideoArtifact']
    >,
  resumeVideoAutoSelection: (request) =>
    ipcRenderer.invoke(VIDEO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, request) as ReturnType<
      VideoToolApi['resumeVideoAutoSelection']
    >,
})
