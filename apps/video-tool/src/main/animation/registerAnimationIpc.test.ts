import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createCreativeApi } from '../../preload/creativeApi'
import { ANIMATION_CHANNEL, type AnimationApi } from '../../shared/animation/contracts'
import { registerAnimationIpc } from './registerAnimationIpc'

describe('restricted animation audio preload/Main bridge', () => {
  it('carries only document/revision/asset identity and retains the sender assertion', async () => {
    const input = { animationId: 'animation-native', expectedRevision: 3, assetId: 'sound' }
    const receipt = { animationId: input.animationId, revision: 3, assetId: input.assetId, contentId: 'managed.wav', mimeType: 'audio/wav', bytes: new Uint8Array([1, 2, 3]) }
    const readAudio = vi.fn(async () => receipt), assertSender = vi.fn()
    let handle!: (event: IpcMainInvokeEvent, action: string, args: unknown[]) => Promise<unknown>
    const dispose = registerAnimationIpc({ handle: vi.fn((_channel, handler) => { handle = handler as typeof handle }), removeHandler: vi.fn() }, { readAudio } as unknown as AnimationApi, assertSender)
    const event = {} as IpcMainInvokeEvent
    const ipc = { invoke: vi.fn(async (channel: string, ...args: unknown[]) => { expect(channel).toBe(ANIMATION_CHANNEL); return handle(event, args[0] as string, args[1] as unknown[]) }) }
    const api = createCreativeApi(ipc)
    expect(await api.animation.readAudio(input)).toEqual(receipt)
    expect(readAudio).toHaveBeenCalledWith(input); expect(assertSender).toHaveBeenCalledWith(event)
    assertSender.mockImplementationOnce(() => { throw new Error('untrusted sender') })
    await expect(api.animation.readAudio(input)).rejects.toThrow('untrusted sender')
    expect(readAudio).toHaveBeenCalledTimes(1)
    await expect(handle(event, 'readFile', ['C:/secret'])).rejects.toThrow('action is unavailable')
    dispose()
  })
  it('exposes lifecycle actions through the same sender gate and rejects extra paths or hidden purge arguments', async () => {
    const methods = ['listCatalog', 'rename', 'duplicate', 'trash', 'restoreTrashed', 'deletionImpact', 'purge', 'editorLease', 'setProjects'] as const
    const implementations = Object.fromEntries(methods.map(method => [method, vi.fn(async input => ({ action: method, input }))]))
    let handle!: (event: IpcMainInvokeEvent, action: string, args: unknown[]) => Promise<unknown>
    const sender = vi.fn(), event = {} as IpcMainInvokeEvent
    registerAnimationIpc({ handle: vi.fn((_channel, handler) => { handle = handler as typeof handle }), removeHandler: vi.fn() }, implementations as unknown as AnimationApi, sender)
    const bridge = createCreativeApi({ invoke: async (_channel, action, args) => handle(event, action as string, args as unknown[]) }).animation
    await bridge.listCatalog({ trash: true, limit: 20 }); await bridge.trash({ operationId: 'trash', animationId: 'animation', expectedRevision: 1 })
    await bridge.purge({ operationId: 'purge', animationId: 'animation', expectedRevision: 2, impactFingerprint: 'a'.repeat(64), confirmation: 'PERMANENTLY_DELETE_ANIMATION' })
    expect(implementations.trash).toHaveBeenCalledTimes(1); expect(implementations.purge).toHaveBeenCalledTimes(1)
    await expect(handle(event, 'purge', [{ animationId: 'animation', path: 'C:/user-data', force: true }])).rejects.toThrow('input is invalid')
    await expect(handle(event, 'trash', [])).rejects.toThrow('input is invalid')
    await expect(handle(event, 'deletionImpact', [{ animationId: 'animation' }])).rejects.toThrow('input is invalid')
    expect(implementations.purge).toHaveBeenCalledTimes(1)
    sender.mockImplementationOnce(() => { throw new Error('untrusted') }); await expect(bridge.deletionImpact('animation')).rejects.toThrow('untrusted'); expect(implementations.deletionImpact).not.toHaveBeenCalled()
  })
})
