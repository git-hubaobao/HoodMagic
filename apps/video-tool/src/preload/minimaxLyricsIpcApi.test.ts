import { describe, expect, it, vi } from 'vitest'
import { MINIMAX_LYRICS_IPC_CHANNEL } from '../shared/ipc/minimaxLyrics'
import { createGenerationV2IpcApi } from './generationV2IpcApi'

describe('MiniMax lyrics preload bridge', () => {
  it('forwards a single identity-only explicit command over the dedicated channel', async () => {
    const invoke = vi.fn(async () => ({ ok: true, lyrics: '[Verse]\nA song',
      workflowId: 'workflow-1', nodeId: 'node-1', workflowRevision: 4, modelConfigId: 'model-1' }))
    const request = {
      workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 4,
      mode: 'write_full_song' as const,
    }
    expect(await createGenerationV2IpcApi({ invoke }).writeMiniMaxLyrics(request)).toMatchObject({
      ok: true, lyrics: '[Verse]\nA song',
    })
    expect(invoke).toHaveBeenCalledExactlyOnceWith(MINIMAX_LYRICS_IPC_CHANNEL, request)
  })
})
