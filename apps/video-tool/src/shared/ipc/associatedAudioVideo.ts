/** These identities select a companion of one persisted audio result, never a path or URL. */
export type AssociatedAudioVideoTarget = Readonly<{
  workflowId: string
  nodeId: string
  runId: string
  parentArtifactId: string
  associatedArtifactId: string
}>
export type AssociatedAudioVideoLibraryRequest = AssociatedAudioVideoTarget & Readonly<{
  operationId: string
  title: string
  folderId?: string | null
}>
export type AssociatedAudioVideoApi = Readonly<{
  exportAssociatedAudioVideo(request: AssociatedAudioVideoTarget): Promise<{ cancelled: boolean }>
  revealAssociatedAudioVideo(request: AssociatedAudioVideoTarget): Promise<void>
  saveAssociatedAudioVideoToLibrary(request: AssociatedAudioVideoLibraryRequest): Promise<{ entryId: string }>
}>
export const ASSOCIATED_AUDIO_VIDEO_IPC = {
  exportAssociatedAudioVideo: 'video-tool:audio-associated-video:export',
  revealAssociatedAudioVideo: 'video-tool:audio-associated-video:reveal',
  saveAssociatedAudioVideoToLibrary: 'video-tool:audio-associated-video:save-to-library',
} as const
export type AssociatedAudioVideoReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: { code: string } }>
