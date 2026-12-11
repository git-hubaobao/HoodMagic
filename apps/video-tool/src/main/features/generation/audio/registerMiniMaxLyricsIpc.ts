import { ipcMain } from 'electron'
import {
  MINIMAX_LYRICS_IPC_CHANNEL,
  type MiniMaxLyricsRequest,
  type MiniMaxLyricsResult,
} from '../../../../shared/ipc/minimaxLyrics'
import type { MiniMaxLyricsCommand } from './MiniMaxLyricsCommand'

/** The bridge accepts identities and operation intent only, never prompt,
 * lyrics, credentials, provider URLs, model IDs or raw provider responses. */
export const registerMiniMaxLyricsIpc = (command: Pick<MiniMaxLyricsCommand, 'execute'>): void => {
  ipcMain.handle(MINIMAX_LYRICS_IPC_CHANNEL, async (_event, raw: unknown): Promise<MiniMaxLyricsResult> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return { ok: false, code: 'unavailable' }
    const input = raw as Record<string, unknown>
    if (Object.keys(input).some(key =>
      !['workflowId', 'nodeId', 'expectedWorkflowRevision', 'mode'].includes(key)))
      return { ok: false, code: 'unavailable' }
    try {
      return await command.execute(input as MiniMaxLyricsRequest)
    } catch {
      return { ok: false, code: 'provider_failure' }
    }
  })
}
