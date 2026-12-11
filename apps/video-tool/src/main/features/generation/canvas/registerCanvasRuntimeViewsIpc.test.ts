import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import { CANVAS_RUNTIME_VIEWS_IPC_CHANNELS } from '../../../../shared/ipc/canvasRuntimeViews'
import { registerCanvasRuntimeViewsIpc } from './registerCanvasRuntimeViewsIpc'

type Handler = (event: unknown, request: unknown) => unknown

describe('registerCanvasRuntimeViewsIpc', () => {
  it('passes only validated Canvas identities to the Main runtime-view service', async () => {
    const handlers = new Map<string, Handler>()
    const response = { workflowId: 'workflow-1', textViews: [], imageViews: [], videoViews: [] }
    const getViews = vi.fn(async () => response)
    registerCanvasRuntimeViewsIpc({
      service: { getViews } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    await expect(
      handlers.get(CANVAS_RUNTIME_VIEWS_IPC_CHANNELS.getViews)?.(
        {},
        {
          workflowId: 'workflow-1',
          textNodeIds: ['text-1'],
          imageNodeIds: ['image-1'],
          videoNodeIds: ['video-1'],
        },
      ),
    ).resolves.toEqual(response)
    expect(getViews).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'workflow-1',
      textNodeIds: ['text-1'],
      imageNodeIds: ['image-1'],
      videoNodeIds: ['video-1'],
    })
  })

  it('rejects injected fields before the Main runtime-view service is called', () => {
    const handlers = new Map<string, Handler>()
    const getViews = vi.fn()
    registerCanvasRuntimeViewsIpc({
      service: { getViews } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    expect(() =>
      handlers.get(CANVAS_RUNTIME_VIEWS_IPC_CHANNELS.getViews)?.(
        {},
        {
          workflowId: 'workflow-1',
          textNodeIds: [],
          imageNodeIds: [],
          videoNodeIds: [],
          prompt: 'renderer injection',
        },
      ),
    ).toThrow('unsupported fields')
    expect(getViews).not.toHaveBeenCalled()
  })

  it('requires a trusted main-frame sender before returning runtime views', () => {
    const handlers = new Map<string, Handler>()
    const getViews = vi.fn()
    registerCanvasRuntimeViewsIpc({
      service: { getViews } as never,
      isTrustedRenderer: vi.fn(() => false),
      registrar: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) } as never,
    })

    expect(() =>
      handlers.get(CANVAS_RUNTIME_VIEWS_IPC_CHANNELS.getViews)?.(
        {},
        { workflowId: 'workflow-1', textNodeIds: [], imageNodeIds: [], videoNodeIds: [] },
      ),
    ).toThrow('not trusted')
    expect(getViews).not.toHaveBeenCalled()
  })
})
