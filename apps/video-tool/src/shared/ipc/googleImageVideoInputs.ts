export type GoogleImageVideoInput = Readonly<{
  receiptId: string
  kind: 'youtube' | 'file'
  label: string
  status: 'ready' | 'processing' | 'submission_unknown' | 'failed' | 'expired' | 'deleted' | 'deletion_unknown'
  expiresAt?: string
  sizeBytes?: number
  durationSeconds?: number
}>
export interface GoogleImageVideoApi {
  listGoogleImageVideoInputs(input: { modelConfigId: string }): Promise<readonly GoogleImageVideoInput[]>
  attachGoogleImageYoutube(input: {
    modelConfigId: string
    requestId: string
    url: string
    confirmed: true
  }): Promise<GoogleImageVideoInput>
  uploadGoogleImageVideo(input: {
    modelConfigId: string
    requestId: string
    bytes: ArrayBuffer
    name: string
    mimeType: string
    confirmed: true
  }): Promise<GoogleImageVideoInput>
  queryGoogleImageVideoInput(input: { modelConfigId: string; receiptId: string }): Promise<GoogleImageVideoInput>
  deleteGoogleImageVideoInput(input: { modelConfigId: string; receiptId: string; confirmed: true }): Promise<void>
  cancelGoogleImageVideoUpload(input: { requestId: string }): Promise<void>
}
export const googleImageVideoChannels = {
  list: 'video-tool:google-image-video:list',
  youtube: 'video-tool:google-image-video:youtube',
  upload: 'video-tool:google-image-video:upload',
  query: 'video-tool:google-image-video:query',
  delete: 'video-tool:google-image-video:delete',
  cancel: 'video-tool:google-image-video:cancel',
} as const
