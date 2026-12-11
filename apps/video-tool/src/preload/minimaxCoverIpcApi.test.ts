import { describe, expect, it, vi } from 'vitest'
import { MINIMAX_COVER_IPC_CHANNEL } from '../shared/ipc/minimaxCover'
import { createGenerationV2IpcApi } from './generationV2IpcApi'

describe('MiniMax cover preload bridge', () => {
  it('forwards only the explicit identity-shaped operation', async () => {
    const invoke = vi.fn(async () => ({ ok: true, action: 'preprocess',
      lyrics: '[Verse]\nFirst line', workflowRevision: 8 }))
    const request = { workflowId: 'workflow-1', nodeId: 'node-1',
      expectedWorkflowRevision: 8, action: 'preprocess' as const }
    expect(await createGenerationV2IpcApi({ invoke }).miniMaxCover(request))
      .toMatchObject({ ok: true, action: 'preprocess' })
    expect(invoke).toHaveBeenCalledExactlyOnceWith(MINIMAX_COVER_IPC_CHANNEL, request)
  })
})
