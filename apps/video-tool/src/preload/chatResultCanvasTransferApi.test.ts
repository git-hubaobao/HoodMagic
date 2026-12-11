import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { CHAT_RESULT_CANVAS_TRANSFER_CHANNELS as channels } from '../shared/ipc/chatResultCanvasTransfer'
import { createChatResultCanvasTransferApi } from './chatResultCanvasTransferApi'

const request = {
  operationId: 'operation-A',
  source: { kind: 'image_artifact' as const, workspaceItemId: 'chat-A', taskId: 'task-A', artifactId: 'second-image' },
  target: { kind: 'existing' as const, workspaceItemId: 'canvas-A', expectedGraphRevision: 0 },
}
const fixture = (value: unknown = undefined) => {
  const ipc = {
    invoke: vi.fn(async (_channel: string, _value: unknown) => ({ ok: true, value })),
    on: vi.fn(),
    removeListener: vi.fn(),
  }
  return { ipc, api: createChatResultCanvasTransferApi(ipc) }
}

describe('identity-only Chat result transfer preload', () => {
  it('validates and forwards exact media identities with a null target-list read', async () => {
    const { ipc, api } = fixture()
    await api.listChatResultCanvasTargets()
    await api.addChatResultToCanvas(request)
    await api.addChatResultToCanvas({
      ...request,
      source: { kind: 'video_task', workspaceItemId: 'chat-A', taskId: 'exact-video' },
    })
    await api.addChatResultToCanvas({
      ...request,
      source: {
        kind: 'generation_artifact',
        workspaceItemId: 'chat-A',
        messageId: 'message-A',
        runId: 'old-run-A',
        artifactId: 'old-artifact-A',
      },
    })
    expect(ipc.invoke.mock.calls[0]).toEqual([channels.targets, null])
    expect(ipc.invoke.mock.calls[1]).toEqual([channels.add, request])
    expect(ipc.invoke.mock.calls[3]![1]).toMatchObject({ source: { runId: 'old-run-A', artifactId: 'old-artifact-A' } })
    expect(Object.isFrozen(api)).toBe(true)
  })

  it.each([
    { ...request, url: 'https://vendor.example/result' },
    { ...request, source: { ...request.source, path: 'C:/private/file.png' } },
    { ...request, target: { ...request.target, expectedGraphRevision: -1 } },
    { ...request, target: { kind: 'new', title: '  ' } },
    { ...request, operationId: '../arbitrary-path' },
  ])('rejects arbitrary payload and invalid identity before IPC', async (invalid) => {
    const { api, ipc } = fixture()
    await expect(async () => api.addChatResultToCanvas(invalid as never)).rejects.toThrow()
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    {},
    { ok: 'true' },
    { ok: false },
    { ok: false, error: { code: 'C:/private/provider-secret', retryable: true } },
    { ok: false, error: { code: 'transfer_target_changed' } },
  ])('rejects malformed failure envelopes without exposing content', async (reply) => {
    const ipc = { invoke: vi.fn(async () => reply), on: vi.fn(), removeListener: vi.fn() }
    await expect(
      createChatResultCanvasTransferApi(ipc).getChatResultCanvasTransferReceipt('operation-A'),
    ).rejects.toMatchObject({ code: 'transfer_reply_invalid', message: 'transfer_reply_invalid' })
  })

  it('preserves bounded business recovery identity', async () => {
    const ipc = {
      invoke: vi.fn(async () => ({ ok: false, error: { code: 'canvas_revision_conflict', retryable: true } })),
      on: vi.fn(),
      removeListener: vi.fn(),
    }
    await expect(createChatResultCanvasTransferApi(ipc).addChatResultToCanvas(request)).rejects.toMatchObject({
      code: 'canvas_revision_conflict',
      retryable: true,
    })
  })

  it('does not expose Electron events and removes listeners once', () => {
    const { ipc, api } = fixture(),
      callback = vi.fn()
    const unsubscribe = api.onChatResultCanvasTransferred(callback)
    const listener = ipc.on.mock.calls[0]![1] as (event: unknown, value: unknown) => void
    const workflow = createCanvasPrimaryWorkflow('canvas-A')
    const event = { receipt: { operationId: 'operation-A' }, workflow, beforeWorkflow: workflow }
    listener({ privateSender: true }, event)
    listener({}, {})
    expect(callback).toHaveBeenCalledExactlyOnceWith(event)
    unsubscribe()
    unsubscribe()
    listener({}, event)
    expect(callback).toHaveBeenCalledOnce()
    expect(ipc.removeListener).toHaveBeenCalledExactlyOnceWith(channels.transferred, listener)
  })
})
