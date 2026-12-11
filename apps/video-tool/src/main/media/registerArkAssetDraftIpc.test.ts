import { beforeEach, describe, expect, it, vi } from 'vitest'
const handlers = vi.hoisted(() => new Map<string, (event: unknown, input: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({ ipcMain: {
  handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) => handlers.set(channel, handler),
  removeHandler: (channel: string) => handlers.delete(channel),
} }))
import { ARK_ASSET_DRAFT_CHANNEL } from '../../shared/ipc/arkAssetDrafts'
import { registerArkAssetDraftIpc } from './registerArkAssetDraftIpc'
const service = { operate: vi.fn() }
const trusted = vi.fn(() => true)
beforeEach(() => { handlers.clear(); vi.clearAllMocks(); trusted.mockReturnValue(true) })
describe('Ark local-only IPC', () => {
  it('rejects untrusted windows before resolving models or touching local files', async () => {
    registerArkAssetDraftIpc(service, trusted)
    trusted.mockReturnValue(false)
    await expect(handlers.get(ARK_ASSET_DRAFT_CHANNEL)!({}, { operation: 'availableModels' })).rejects.toThrow('untrusted_renderer')
    expect(service.operate).not.toHaveBeenCalled()
  })
  it.each([
    { operation: 'upload', modelConfigId: 'm' },
    { operation: 'verify', modelConfigId: 'm' },
    { operation: 'deleteRemote', modelConfigId: 'm', draftId: 'x' },
    { operation: 'list', modelConfigId: 'm', apiKey: 'do-not-forward' },
    { operation: 'selectLocal', modelConfigId: 'm', draftId: 'x', confirmed: true },
    { operation: 'addLocal', modelConfigId: 'm', label: 'note', assetUri: 'asset://id', mediaKind: 'image', executionEligible: true },
  ])('rejects remote or forged operation %#', async input => {
    registerArkAssetDraftIpc(service, trusted)
    await expect(handlers.get(ARK_ASSET_DRAFT_CHANNEL)!({}, input)).rejects.toThrow('operation_failed')
    expect(service.operate).not.toHaveBeenCalled()
  })
  it('exposes only sanitized failures and disposes its exact channel', async () => {
    const registration = registerArkAssetDraftIpc(service, trusted)
    service.operate.mockRejectedValueOnce(new Error('fixture-secret-internal-path'))
    await expect(handlers.get(ARK_ASSET_DRAFT_CHANNEL)!({}, { operation: 'list', modelConfigId: 'm' }))
      .rejects.toThrow(/^ark_asset_draft_operation_failed$/u)
    registration.dispose()
    expect(handlers.has(ARK_ASSET_DRAFT_CHANNEL)).toBe(false)
  })
})
