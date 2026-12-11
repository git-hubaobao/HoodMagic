import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { CHAT_RESULT_CANVAS_TRANSFER_CHANNELS as channels } from '../../../shared/ipc/chatResultCanvasTransfer'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ChatResultCanvasTransferService } from './ChatResultCanvasTransferService'
import { registerChatResultCanvasTransferIpc, type TransferIpcRegistrar } from './registerChatResultCanvasTransferIpc'

type Handler = Parameters<TransferIpcRegistrar['handle']>[1]
const fixture = () => {
  const handlers = new Map<string, Handler>()
  const service = {
    targets: vi.fn(async () => []),
    add: vi.fn(async (_input: unknown) => undefined),
    receipt: vi.fn(async () => undefined),
    legacySource: vi.fn(async () => undefined),
    convert: vi.fn(async () => undefined),
  }
  const frame = { url: 'file:///fixture/index.html', parent: null }
  const sender = { id: 1, mainFrame: frame, isDestroyed: () => false, send: vi.fn() }
  const event = { sender, senderFrame: frame }
  const registration = registerChatResultCanvasTransferIpc(
    {
      handle: (channel, handler) => {
        handlers.set(channel, handler)
      },
      removeHandler: (channel) => {
        handlers.delete(channel)
      },
    },
    service as unknown as ChatResultCanvasTransferService,
    (candidate) => candidate.sender === sender && candidate.senderFrame === frame && frame.parent === null,
  )
  return { handlers, service, event, sender, registration }
}

describe('trusted Main Chat result transfer IPC', () => {
  it('registers only the bounded operation and provenance channels', async () => {
    const f = fixture()
    expect([...f.handlers.keys()].sort()).toEqual(
      Object.values(channels)
        .filter((channel) => channel !== channels.transferred)
        .sort(),
    )
    expect(await f.handlers.get(channels.targets)!(f.event, null)).toEqual({ ok: true, value: [] })
    const request = {
      operationId: 'A',
      source: { kind: 'video_task', workspaceItemId: 'chat-A', taskId: 'task-A' },
      target: { kind: 'new', title: 'Canvas' },
    }
    await f.handlers.get(channels.add)!(f.event, request)
    expect(f.service.add).toHaveBeenCalledExactlyOnceWith(request)
    f.registration.dispose()
    expect(f.handlers.size).toBe(0)
  })

  it('rejects detached frames, child windows, subframes and extra arguments before work', async () => {
    const f = fixture(),
      invoke = f.handlers.get(channels.add)!
    await expect(invoke({ ...f.event, senderFrame: null }, {})).rejects.toThrow('Untrusted')
    await expect(invoke({ ...f.event, sender: { ...f.sender, id: 2 } }, {})).rejects.toThrow('Untrusted')
    await expect(invoke({ ...f.event, senderFrame: { url: f.event.senderFrame.url, parent: {} } }, {})).rejects.toThrow(
      'Untrusted',
    )
    expect(await invoke(f.event, {}, 'extra')).toEqual({
      ok: false,
      error: { code: 'transfer_request_invalid', retryable: false },
    })
    expect(f.service.add).not.toHaveBeenCalled()
  })

  it('maps source errors to safe business codes and never serializes diagnostics', async () => {
    const f = fixture(),
      invoke = f.handlers.get(channels.add)!
    f.service.add.mockRejectedValueOnce(
      new WorkbenchInputError('chat_result_original_mismatch', 'C:/private/secret-key'),
    )
    const source = await invoke(f.event, {})
    expect(source).toEqual({ ok: false, error: { code: 'transfer_original_changed', retryable: true } })
    f.service.add.mockRejectedValueOnce(new Error('vendor response: private-credential'))
    expect(await invoke(f.event, {})).toEqual({
      ok: false,
      error: { code: 'transfer_operation_unknown', retryable: true },
    })
    expect(JSON.stringify(source)).not.toMatch(/private|secret|filePath|vendor/)
  })

  it('publishes only to admitted Main senders and clears them on dispose', async () => {
    const f = fixture()
    await f.handlers.get(channels.targets)!(f.event, null)
    const workflow = createCanvasPrimaryWorkflow('canvas-A')
    const event = {
      receipt: {
        operationId: 'A',
        state: 'published' as const,
        targetWorkspaceItemId: 'canvas-A',
        targetTitle: 'Canvas',
        workflowId: workflow.id,
        nodeId: 'node-A',
        runId: 'run-A',
        artifactId: 'artifact-A',
        graphRevision: 1,
      },
      workflow,
      beforeWorkflow: workflow,
    }
    f.registration.publish(event)
    expect(f.sender.send).toHaveBeenCalledExactlyOnceWith(channels.transferred, event)
    f.registration.dispose()
    f.registration.publish(event)
    expect(f.sender.send).toHaveBeenCalledOnce()
  })
})
