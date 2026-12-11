import { createDefaultProviderConfigurationV5, createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import { createMainCoreProviderRuntimeServices } from './MainCoreProviderRuntimeServices'

describe('configuration startup policy', () => {
  it('does no remote discovery or implicit import when a saved configuration has no discovery rows', async () => {
    const data = {
      providerConfigurationV5: createDefaultProviderConfigurationV5(),
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }
    const before = structuredClone(data)
    const providerFetch = vi.fn(async () => {
      throw new Error('Startup must not fetch providers')
    })
    const getService = vi.fn(() => {
      throw new Error('Startup must not resolve remote connections')
    })
    const dataStore = {
      read: async () => data,
      transact: async (mutator: (value: typeof data) => Promise<typeof data>) => {
        Object.assign(data, await mutator(data))
      },
    }
    const services = createMainCoreProviderRuntimeServices({
      createDefaultCatalog: createDefaultProviderConfigurationV5,
      getDataStore: () =>
        dataStore as unknown as ReturnType<Parameters<typeof createMainCoreProviderRuntimeServices>[0]['getDataStore']>,
      getMediaConfigurationV5Service: getService,
      getWorkflowRepository: () => {
        throw new Error('No workflow access needed')
      },
      providerFetch,
    })
    await services.synchronizeExistingProviderModels()
    expect(providerFetch).not.toHaveBeenCalled()
    expect(getService).not.toHaveBeenCalled()
    expect(data).toEqual(before)
  })
})
