import { ipcMain } from 'electron'
import { MINIMAX_COVER_IPC_CHANNEL, type MiniMaxCoverRequest, type MiniMaxCoverResult } from '../../../../shared/ipc/minimaxCover'
import type { MiniMaxCoverCommand } from './MiniMaxCoverCommand'

export const registerMiniMaxCoverIpc = (command: Pick<MiniMaxCoverCommand, 'execute'>): void => {
  ipcMain.handle(MINIMAX_COVER_IPC_CHANNEL, async (_event, raw: unknown): Promise<MiniMaxCoverResult> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
        Object.keys(raw).some(key => !['workflowId', 'nodeId', 'expectedWorkflowRevision', 'action'].includes(key)))
      return { ok: false, code: 'unavailable' }
    try {
      return await command.execute(raw as MiniMaxCoverRequest)
    } catch {
      return { ok: false, code: 'provider_failure' }
    }
  })
}
