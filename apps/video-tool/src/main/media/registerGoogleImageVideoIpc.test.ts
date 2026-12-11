import { beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, input: unknown) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, input: unknown) => unknown) => handlers.set(name, handler),
  },
}))

import { googleImageVideoChannels as channels } from '../../shared/ipc/googleImageVideoInputs'
import type { GoogleImageVideoInputService } from './GoogleImageVideoInputService'
import { registerGoogleImageVideoIpc } from './registerGoogleImageVideoIpc'

const service = {
  list: vi.fn(),
  attach: vi.fn(),
  upload: vi.fn(),
  query: vi.fn(),
  delete: vi.fn(),
  cancel: vi.fn(),
  releaseOwner: vi.fn(),
}
const event = { sender: { id: 7, once: vi.fn() } }
beforeEach(() => {
  handlers.clear()
  vi.clearAllMocks()
  registerGoogleImageVideoIpc(service as unknown as GoogleImageVideoInputService)
})
describe('explicit native video resource IPC', () => {
  it('rejects injected provider IDs, paths, keys, URLs and missing consent before service calls', () => {
    const input = {
      modelConfigId: 'model',
      requestId: 'request',
      bytes: new ArrayBuffer(8),
      name: 'video.mp4',
      mimeType: 'video/mp4',
      confirmed: true,
    }
    for (const patch of [
      { path: 'C:/secret' },
      { apiKey: 'secret' },
      { fileId: 'files/arbitrary' },
      { url: 'https://evil.example' },
      { confirmed: false },
      { bytes: [] },
    ]) {
      expect(() => handlers.get(channels.upload)!(event, { ...input, ...patch })).toThrow()
    }
    expect(service.upload).not.toHaveBeenCalled()
  })
  it('binds cancellation and upload lifetime to the exact sending window', () => {
    const input = {
      modelConfigId: 'model',
      requestId: 'request',
      bytes: new ArrayBuffer(8),
      name: 'video.mp4',
      mimeType: 'video/mp4',
      confirmed: true,
    }
    handlers.get(channels.upload)!(event, input)
    expect(service.upload).toHaveBeenCalledWith(7, input)
    handlers.get(channels.cancel)!(event, { requestId: 'request' })
    expect(service.cancel).toHaveBeenCalledWith(7, 'request')
    const dispose = event.sender.once.mock.calls[0]![1] as () => void
    dispose()
    expect(service.releaseOwner).toHaveBeenCalledWith(7)
  })
  it('only allows opaque handles for explicit query and confirmed remote deletion', () => {
    expect(() =>
      handlers.get(channels.delete)!(event, { modelConfigId: 'model', receiptId: 'receipt', confirmed: false }),
    ).toThrow()
    expect(() =>
      handlers.get(channels.query)!(event, {
        modelConfigId: 'model',
        receiptId: 'receipt',
        uri: 'https://evil.example',
      }),
    ).toThrow()
    handlers.get(channels.delete)!(event, { modelConfigId: 'model', receiptId: 'receipt', confirmed: true })
    expect(service.delete).toHaveBeenCalledWith('model', 'receipt', true)
  })
})
