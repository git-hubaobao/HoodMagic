import { describe, expect, it, vi } from 'vitest'

import { PROVIDER_INSTALLATION_IPC_CHANNELS } from '../shared/providerInstallationContracts'
import { MEDIA_IPC_CHANNELS } from '../shared/videoIpcChannels'
import { createProviderInstallationIpcApi } from './providerInstallationIpcApi'

describe('provider installation preload API', () => {
  it('forwards only the opaque manual-model request to the narrow channel', async () => {
    const invoke = vi.fn(async () => undefined)
    const api = createProviderInstallationIpcApi({ invoke } as never)
    const request = {
      registryFingerprint: 'a'.repeat(64),
      providerInstallationId: 'installation_00000000000000000000000000000000',
      upstreamModel: 'gpt-5.5',
    }

    await api.addManagedProviderModel(request)

    expect(invoke).toHaveBeenCalledExactlyOnceWith(PROVIDER_INSTALLATION_IPC_CHANNELS.addManagedProviderModel, request)
    expect(Object.keys(request).sort()).toEqual(['providerInstallationId', 'registryFingerprint', 'upstreamModel'])
  })

  it('forwards one opaque atomic batch-removal request to the dedicated channel', async () => {
    const invoke = vi.fn(async () => undefined)
    const api = createProviderInstallationIpcApi({ invoke } as never)
    const request = {
      registryFingerprint: 'a'.repeat(64),
      modelConfigIds: ['model-1', 'model-2'],
    } as const

    await api.removeManagedProviderModels(request)

    expect(invoke).toHaveBeenCalledExactlyOnceWith(MEDIA_IPC_CHANNELS.removeManagedProviderModels, request)
    expect(Object.keys(request).sort()).toEqual(['modelConfigIds', 'registryFingerprint'])
  })
})
