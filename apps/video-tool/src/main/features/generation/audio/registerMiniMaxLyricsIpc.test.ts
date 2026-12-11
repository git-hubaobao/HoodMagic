import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { MINIMAX_LYRICS_IPC_CHANNEL } from '../../../../shared/ipc/minimaxLyrics'
import { registerMiniMaxLyricsIpc } from './registerMiniMaxLyricsIpc'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

describe('MiniMax lyrics IPC identity-only boundary', () => {
  it('registers one explicit channel and forwards no provider material', async () => {
    const execute = vi.fn(async () => ({ ok: true as const, lyrics: '[Verse]\nNew',
      workflowId: 'workflow-1', nodeId: 'node-1', workflowRevision: 5, modelConfigId: 'model-1' }))
    registerMiniMaxLyricsIpc({ execute })
    expect(ipcMain.handle).toHaveBeenCalledWith(MINIMAX_LYRICS_IPC_CHANNEL, expect.any(Function))
    const handler = vi.mocked(ipcMain.handle).mock.calls.at(-1)?.[1]
    expect(handler).toBeDefined()
    expect(await handler?.({} as Electron.IpcMainInvokeEvent, {
      workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 5, mode: 'write_full_song',
    })).toMatchObject({ ok: true, lyrics: '[Verse]\nNew' })
    expect(execute).toHaveBeenCalledWith({
      workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 5, mode: 'write_full_song',
    })
  })

  it('rejects injected lyrics and does not reflect thrown details', async () => {
    const execute = vi.fn(async () => { throw new Error('SECRET PROVIDER RESPONSE') })
    registerMiniMaxLyricsIpc({ execute })
    const handler = vi.mocked(ipcMain.handle).mock.calls.at(-1)?.[1]
    expect(await handler?.({} as Electron.IpcMainInvokeEvent, {
      workflowId: 'workflow-1', nodeId: 'node-1', mode: 'edit', expectedWorkflowRevision: 5,
      lyrics: 'injected',
    })).toEqual({ ok: false, code: 'unavailable' })
    expect(execute).not.toHaveBeenCalled()
    expect(await handler?.({} as Electron.IpcMainInvokeEvent, {
      workflowId: 'workflow-1', nodeId: 'node-1', mode: 'edit', expectedWorkflowRevision: 5,
    })).toEqual({ ok: false, code: 'provider_failure' })
  })
})
