export const MINIMAX_COVER_IPC_CHANNEL = 'video-tool:generation:minimax-cover' as const

export type MiniMaxCoverRequest = Readonly<{
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
  action: 'preprocess' | 'confirm'
}>

export type MiniMaxCoverResult =
  | Readonly<{ ok: true; action: 'preprocess'; lyrics: string; workflowRevision: number }>
  | Readonly<{ ok: true; action: 'confirm'; workflowRevision: number }>
  | Readonly<{ ok: false; code: 'stale' | 'unavailable' | 'busy' | 'expired' | 'permission_denied' | 'provider_failure' }>

export type MiniMaxCoverIpcApi = Readonly<{
  miniMaxCover(request: MiniMaxCoverRequest): Promise<MiniMaxCoverResult>
}>
