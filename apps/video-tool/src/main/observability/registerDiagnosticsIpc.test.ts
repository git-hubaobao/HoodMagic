import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DIAGNOSTICS_IPC_CHANNELS } from '../../shared/ipc/diagnostics'
import {
  type DiagnosticsIpcEvent,
  type DiagnosticsIpcRegistrar,
  registerDiagnosticsIpc,
} from './registerDiagnosticsIpc'

type Handler = (event: DiagnosticsIpcEvent, ...args: unknown[]) => unknown

const createHarness = () => {
  const handlers = new Map<string, Handler>()
  const registrar: DiagnosticsIpcRegistrar = {
    handle: vi.fn((channel, handler) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel) => handlers.delete(channel)),
  }
  const service = {
    getSnapshot: vi.fn(async () => ({ capturedAt: '2026-07-30T00:00:00.000Z' })),
    exportBundle: vi.fn(async () => ({ cancelled: true as const })),
    reportRendererCrash: vi.fn(async () => undefined),
  }
  const invoke = (channel: string, event: DiagnosticsIpcEvent, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`Missing diagnostics handler: ${channel}`)
    return handler(event, ...args)
  }
  return { handlers, registrar, service, invoke }
}

const trustedEvent = { sender: { id: 7, mainFrame: {} }, senderFrame: {} }

describe('registerDiagnosticsIpc', () => {
  beforeEach(() => vi.clearAllMocks())

  it('registers all channels and forwards trusted exact requests', async () => {
    const harness = createHarness()
    const trust = vi.fn(() => true)
    registerDiagnosticsIpc(harness.registrar, harness.service as never, trust)

    await harness.invoke(DIAGNOSTICS_IPC_CHANNELS.getSnapshot, trustedEvent)
    await harness.invoke(DIAGNOSTICS_IPC_CHANNELS.exportBundle, trustedEvent)
    await harness.invoke(DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash, trustedEvent, {
      kind: 'unhandled_rejection',
      component: 'renderer-window',
      message: 'promise failed',
    })

    expect(harness.registrar.handle).toHaveBeenCalledTimes(3)
    expect(harness.service.getSnapshot).toHaveBeenCalledOnce()
    expect(harness.service.exportBundle).toHaveBeenCalledOnce()
    expect(harness.service.reportRendererCrash).toHaveBeenCalledExactlyOnceWith({
      kind: 'unhandled_rejection',
      component: 'renderer-window',
      message: 'promise failed',
    })
    expect(trust).toHaveBeenCalledTimes(3)
  })

  it.each(Object.values(DIAGNOSTICS_IPC_CHANNELS))('rejects untrusted senders on %s', async (channel) => {
    const harness = createHarness()
    registerDiagnosticsIpc(harness.registrar, harness.service as never, () => false)
    const args =
      channel === DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash
        ? [{ kind: 'window_error', component: 'renderer-window', message: 'failed' }]
        : []

    await expect(Promise.resolve().then(() => harness.invoke(channel, trustedEvent, ...args))).rejects.toThrow(
      'not trusted',
    )
    expect(harness.service.getSnapshot).not.toHaveBeenCalled()
    expect(harness.service.exportBundle).not.toHaveBeenCalled()
    expect(harness.service.reportRendererCrash).not.toHaveBeenCalled()
  })

  it('rejects extra arguments and malformed renderer reports before dispatch', async () => {
    const harness = createHarness()
    registerDiagnosticsIpc(harness.registrar, harness.service as never, () => true)

    await expect(
      Promise.resolve().then(() => harness.invoke(DIAGNOSTICS_IPC_CHANNELS.getSnapshot, trustedEvent, 'smuggled')),
    ).rejects.toThrow('does not accept arguments')
    await expect(
      Promise.resolve().then(() =>
        harness.invoke(DIAGNOSTICS_IPC_CHANNELS.reportRendererCrash, trustedEvent, {
          kind: 'window_error',
          component: 'renderer-window',
          message: 'failed',
          apiKey: 'must-not-cross-boundary',
        }),
      ),
    ).rejects.toThrow('unknown fields')
    expect(harness.service.getSnapshot).not.toHaveBeenCalled()
    expect(harness.service.reportRendererCrash).not.toHaveBeenCalled()
  })

  it('removes every registered handler on disposal', () => {
    const harness = createHarness()
    const registration = registerDiagnosticsIpc(harness.registrar, harness.service as never, () => true)

    registration.dispose()

    expect(harness.registrar.removeHandler).toHaveBeenCalledTimes(3)
    expect(harness.handlers.size).toBe(0)
  })
})
