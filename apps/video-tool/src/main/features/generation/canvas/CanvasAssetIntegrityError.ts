export type CanvasAssetIntegrityErrorCode =
  | 'asset_content_unreadable'
  | 'asset_identity_invalid'
  | 'asset_identity_unavailable'
  | 'asset_metadata_unavailable'

export class CanvasAssetIntegrityError extends Error {
  constructor(readonly code: CanvasAssetIntegrityErrorCode) {
    super(code)
    this.name = 'CanvasAssetIntegrityError'
  }
}
