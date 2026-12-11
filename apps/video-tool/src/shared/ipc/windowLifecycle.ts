export const WINDOW_LIFECYCLE_CHANNELS = {
  requestClose: 'video-tool:window:request-close',
  closeResult: 'video-tool:window:close-result',
  closeAborted: 'video-tool:window:close-aborted',
  decisionPending: 'video-tool:window:close-decision-pending',
} as const
export type WindowCloseRequest = Readonly<{ requestId: string }>
export type WindowCloseResult = WindowCloseRequest & Readonly<{ allowed: boolean }>
export type WindowLifecycleApi = Readonly<{
  onWindowCloseRequested(callback: (request: WindowCloseRequest) => void): () => void
  onWindowCloseAborted(callback: (request?: WindowCloseRequest) => void): () => void
  completeWindowClose(result: WindowCloseResult): void
  /** Pause only the matching close request while a real user decision is visible. */
  setWindowCloseDecisionPending?(request: WindowCloseRequest & { pending: boolean }): void
}>
