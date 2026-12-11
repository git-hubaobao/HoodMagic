import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { installTrustedRendererIpcHandlers } from './RendererIpcTrust'

const invokeEvent = (senderId: string, frame: 'main' | 'subframe'): IpcMainInvokeEvent =>
  ({
    sender: { id: senderId === 'application-window' ? 1 : 2 },
    senderFrame: frame === 'main' ? { url: 'app://main' } : { url: 'app://subframe' },
  }) as IpcMainInvokeEvent

describe('installTrustedRendererIpcHandlers', () => {
  it('fails closed before calling a handler from an untrusted renderer or subframe', async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
    } as Pick<IpcMain, 'handle'>
    const handler = vi.fn(async (value: string) => `accepted:${value}`)

    installTrustedRendererIpcHandlers(
      ipcMain,
      (event) => event.sender.id === 1 && event.senderFrame?.url === 'app://main',
    )
    ipcMain.handle('video-tool:protected', (_event, value: string) => handler(value))

    const invoke = handlers.get('video-tool:protected')
    expect(invoke).toBeDefined()
    expect(() => invoke?.(invokeEvent('attacker', 'main'), 'payload')).toThrow(
      'IPC invocation was denied for an untrusted Renderer.',
    )
    expect(() => invoke?.(invokeEvent('application-window', 'subframe'), 'payload')).toThrow(
      'IPC invocation was denied for an untrusted Renderer.',
    )
    expect(handler).not.toHaveBeenCalled()
  })

  it('preserves the registered handler and payload for the trusted main frame', async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
    } as Pick<IpcMain, 'handle'>
    const handler = vi.fn(async (value: string) => `accepted:${value}`)

    installTrustedRendererIpcHandlers(
      ipcMain,
      (event) => event.sender.id === 1 && event.senderFrame?.url === 'app://main',
    )
    ipcMain.handle('video-tool:protected', (_event, value: string) => handler(value))

    await expect(
      handlers.get('video-tool:protected')?.(invokeEvent('application-window', 'main'), 'payload'),
    ).resolves.toBe('accepted:payload')
    expect(handler).toHaveBeenCalledWith('payload')
  })
})
