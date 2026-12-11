import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { MINIMAX_COVER_IPC_CHANNEL } from '../../../../shared/ipc/minimaxCover'
import { registerMiniMaxCoverIpc } from './registerMiniMaxCoverIpc'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

describe('MiniMax cover IPC boundary', () => {
  it('accepts only identity and intent; never reflects provider errors or injected feature IDs', async () => {
    const execute = vi.fn(async () => ({ ok: true as const, action: 'confirm' as const,
      workflowRevision: 8 }))
    registerMiniMaxCoverIpc({ execute })
    const handler = vi.mocked(ipcMain.handle).mock.calls.at(-1)?.[1]
    expect(ipcMain.handle).toHaveBeenCalledWith(MINIMAX_COVER_IPC_CHANNEL, expect.any(Function))
    const request = { workflowId: 'workflow-1', nodeId: 'node-1',
      expectedWorkflowRevision: 8, action: 'confirm' }
    expect(await handler?.({} as Electron.IpcMainInvokeEvent, {
      ...request, coverFeatureId: 'attacker-controlled',
    })).toEqual({ ok: false, code: 'unavailable' })
    expect(execute).not.toHaveBeenCalled()
    expect(await handler?.({} as Electron.IpcMainInvokeEvent, request))
      .toEqual({ ok: true, action: 'confirm', workflowRevision: 8 })
    expect(execute).toHaveBeenCalledExactlyOnceWith(request)
  })
})
