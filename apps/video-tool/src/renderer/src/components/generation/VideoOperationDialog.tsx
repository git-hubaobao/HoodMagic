/** Compatibility exports; advanced windows are opened explicitly by their host. */
export type { SharedOperationDraft, VideoOperationDraft } from './SharedOperationDraft'
export { VideoAdvancedEditor as VideoOperationDialog } from './VideoAdvancedEditor'
export function VideoOperationDialogHost() {
  return null
}
