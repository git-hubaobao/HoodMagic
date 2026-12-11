import { describe, expect, it, vi } from 'vitest'
import { ARK_PORTRAIT_CHANNEL } from '../../../shared/ipc/arkPortraits'
import { createArkPortraitApi } from '../../../preload/arkPortraitApi'
import { ArkPortraitError } from './ArkPortraitTransport'
const handlers = vi.hoisted(() => new Map<string, (event: unknown, input: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => handlers.set(channel, handler), removeHandler: (channel: string) => handlers.delete(channel) } }))
import { registerArkPortraitIpc } from './registerArkPortraitIpc'

describe('official portrait trusted Main / preload boundary', () => {
  it('round trips safe state and blocks foreign renderers before calling the service', async () => {
    const snapshot = { connections: [], groups: [], registrations: [], models: [] }
    const operate = vi.fn(async () => ({ snapshot }))
    const registration = registerArkPortraitIpc({ operate }, event => (event as unknown as { trusted: boolean }).trusted)
    const api = createArkPortraitApi({ invoke: async (channel, request) => handlers.get(channel)!({ trusted: true }, request) })
    expect(await api.arkPortraitOperation({ operation: 'list' })).toEqual({ snapshot })
    expect(await handlers.get(ARK_PORTRAIT_CHANNEL)!({ trusted: false }, { operation: 'upload' })).toEqual({ ok: false, code: 'ark_portrait_untrusted_renderer' })
    expect(operate).toHaveBeenCalledOnce()
    registration.dispose(); expect(handlers.size).toBe(0)
  })
  it('preserves a safe typed error code and never crosses raw provider or filesystem errors', async () => {
    const operate = vi.fn().mockRejectedValue(new ArkPortraitError('ark_portrait_permission_denied'))
    const registration = registerArkPortraitIpc({ operate }, () => true)
    const api = createArkPortraitApi({ invoke: async (channel, request) => handlers.get(channel)!({}, request) })
    await expect(api.arkPortraitOperation({ operation: 'list' })).rejects.toEqual({ code: 'ark_portrait_permission_denied' })
    operate.mockRejectedValue(new Error('secret AK path raw response'))
    await expect(api.arkPortraitOperation({ operation: 'list' })).rejects.toEqual({ code: 'ark_portrait_operation_failed' })
    registration.dispose()
  })
})
