export const MINIMAX_LYRICS_IPC_CHANNEL = 'video-tool:generation:write-minimax-lyrics' as const

export type MiniMaxLyricsRequest = Readonly<{
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
  mode: 'write_full_song' | 'edit'
}>

export type MiniMaxLyricsResult =
  | Readonly<{
      ok: true
      lyrics: string
      workflowId: string
      nodeId: string
      workflowRevision: number
      modelConfigId: string
    }>
  | Readonly<{
      ok: false
      code: 'stale' | 'unavailable' | 'busy' | 'provider_failure' | 'permission_denied'
    }>

export type MiniMaxLyricsIpcApi = Readonly<{
  writeMiniMaxLyrics(request: MiniMaxLyricsRequest): Promise<MiniMaxLyricsResult>
}>
