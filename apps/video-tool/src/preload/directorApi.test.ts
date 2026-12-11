import { describe, expect, it, vi } from 'vitest'
import { DIRECTOR_IPC } from '../shared/ipc/director'
import { createDirectorApi } from './directorApi'

describe('Director body original preload contract', () => {
  it('passes only the frozen export identity through the named Main adapter', async () => {
    const ipc = { invoke: vi.fn(async () => ({ ok: true, value: { assetId: 'verified-asset' } })), on: vi.fn(), removeListener: vi.fn() }
    const api = createDirectorApi(ipc)
    expect(await api.prepareDirectorCanvasAsset('director-render:frozen')).toEqual({ assetId: 'verified-asset' })
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith(DIRECTOR_IPC.prepareDirectorCanvasAsset, 'director-render:frozen')
  })
  it('preserves a safe unavailable-original rejection instead of accepting a missing asset', async () => {
    const api = createDirectorApi({ invoke: async () => ({ ok: false, error: { code: 'director_output_unavailable', retryable: false } }), on: vi.fn(), removeListener: vi.fn() })
    await expect(api.prepareDirectorCanvasAsset('director-render:missing')).rejects.toMatchObject({ code: 'director_output_unavailable', retryable: false })
  })
})
