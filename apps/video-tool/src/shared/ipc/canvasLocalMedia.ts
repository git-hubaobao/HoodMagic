import type { EditSequenceSource } from '@hoodmagic/video-core'

export const CANVAS_LOCAL_MEDIA_IPC = {
  sequenceOutput: 'video-tool:canvas-local-media:sequence-output',
  films: 'video-tool:canvas-local-media:films', exportFilm: 'video-tool:canvas-local-media:export-film', playback: 'video-tool:canvas-local-media:playback', source: 'video-tool:canvas-local-media:source', save: 'video-tool:canvas-local-media:save', start: 'video-tool:canvas-local-media:start', get: 'video-tool:canvas-local-media:get', cancel: 'video-tool:canvas-local-media:cancel',
} as const

export type CanvasLocalMediaIdentity = Readonly<{ workflowId: string; operationId: string }>
type Dimensions = Readonly<{ width: number; height: number }>
export type CanvasLocalMediaRequest = CanvasLocalMediaIdentity & Readonly<{
  nodeId: string
  expectedGraphRevision: number
  action:
    | ({ kind: 'render_sequence'; expectedSequenceRevision: number; frameRate: { numerator: number; denominator: number } } & Dimensions)
    | { kind: 'extract_frame'; frame: { mode: 'first' | 'last' } | { mode: 'at'; atMs: number } }
    | { kind: 'separate_av'; audioStreamIndex?: number }
    | { kind: 'run_recipe'; name?: string }
    | ({ kind: 'crop_resize'; crop?: Dimensions & { x: number; y: number } } & Dimensions)
}>
export type CanvasLocalMediaReceipt = Readonly<CanvasLocalMediaIdentity & {
  nodeId: string
  state: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  sequenceRevision?: number
  current?: boolean
  name?: string
  workflowRun?: true
  lineage?: {
    graphRevision: number
    sequenceRevision: number
    upstreamOperationId: string
    inputs: readonly {
      edgeId: string
      sourceNodeId: string
      sourcePort: 'silentVideo' | 'separatedAudio'
      targetTrack: 'sequencePicture' | 'sequenceAudio'
      contentId: string
      contentHash: string
      durationMs: number
    }[]
  }
  audioStatus?: 'extracted' | 'no_track'
  timestampMs?: number
  durationMs?: number
  artifacts?: readonly { role: 'video' | 'audio' | 'image'; contentId: string; previewUrl: string }[]
  errorCode?: string
}>
export type CanvasSequenceOutputReceipt = CanvasLocalMediaReceipt & {
  artifacts?: readonly (NonNullable<CanvasLocalMediaReceipt['artifacts']>[number] & { durationMs?: number })[]
}
export type CanvasSequencePlaybackRequest = Readonly<{
  workflowId: string
  sequenceNodeId: string
  expectedGraphRevision: number
  expectedSequenceRevision: number
}>
export type CanvasSequencePlayback = Readonly<{ sources: readonly { clipId: string; url: string }[] }>
export type CanvasAvFilm = CanvasLocalMediaReceipt & { ownedByHuman?: true }
export type CanvasLocalMediaIpcApi = {
  exportCanvasAvFilm?: (request: CanvasLocalMediaIdentity & { nodeId: string }) => Promise<{ cancelled: boolean }>
  listCanvasAvFilms?: (request: { workflowId: string; nodeId: string }) => Promise<readonly CanvasAvFilm[]>
  getCanvasSequenceOutput?: (request: { workflowId: string; nodeId: string }) => Promise<CanvasSequenceOutputReceipt | undefined>
  getCanvasSequencePlayback?: (request: CanvasSequencePlaybackRequest) => Promise<CanvasSequencePlayback>
  saveCanvasLocalMediaOriginal?: (request: CanvasLocalMediaIdentity & { role: 'image' | 'audio' | 'video' }) => Promise<{ assetId: string }>
  getCanvasSequenceSource?: (request: Readonly<{ workflowId: string; nodeId: string; sequenceNodeId: string; expectedGraphRevision: number }>) => Promise<EditSequenceSource>
  startCanvasLocalMedia: (request: CanvasLocalMediaRequest) => Promise<CanvasLocalMediaReceipt>
  getCanvasLocalMedia: (request: CanvasLocalMediaIdentity) => Promise<CanvasLocalMediaReceipt | undefined>
  cancelCanvasLocalMedia: (request: CanvasLocalMediaIdentity) => Promise<void>
}
