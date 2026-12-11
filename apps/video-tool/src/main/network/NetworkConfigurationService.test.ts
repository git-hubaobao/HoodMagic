import { describe, expect, it } from 'vitest'
import type { NetworkConfiguration } from '@hoodmagic/storage'
import { NetworkConfigurationService } from './NetworkConfigurationService'

const createHarness = (network?: NetworkConfiguration) => {
  let data: { settings: { network?: NetworkConfiguration } } = {
    settings: network ? { network } : {},
  }
  const credentials = new Map<string, string>()
  return {
    service: new NetworkConfigurationService({
      dataStore: {
        read: async () => data,
        transact: async (mutator) => {
          data = mutator(data) as typeof data
        },
      },
      credentials: {
        get: async (id) => credentials.get(id),
        set: async (id, value) => void credentials.set(id, value),
        delete: async (id) => void credentials.delete(id),
      },
    }),
    credentials,
    read: () => data,
  }
}

describe('NetworkConfigurationService', () => {
  it('migrates missing configuration to system mode and exposes no password', async () => {
    const harness = createHarness()
    await expect(harness.service.publicDto()).resolves.toEqual({
      version: 1,
      mode: 'system',
      revision: 0,
    })
  })

  it('saves a manual proxy with a credential reference and keeps the secret out of the DTO', async () => {
    const harness = createHarness()
    const dto = await harness.service.save({
      mode: 'manual',
      expectedRevision: 0,
      manualProxy: {
        protocol: 'http',
        host: '127.0.0.1',
        port: 8899,
        authEnabled: true,
        username: 'proxy-user',
        passwordAction: 'replace',
        password: 'proxy-secret',
      },
    })
    expect(dto).toMatchObject({
      version: 1,
      mode: 'manual',
      revision: 1,
      manualProxy: {
        protocol: 'http',
        host: '127.0.0.1',
        port: 8899,
        authEnabled: true,
        hasSavedPassword: true,
      },
    })
    expect(JSON.stringify(dto)).not.toContain('proxy-secret')
    expect(JSON.stringify(harness.read())).not.toContain('proxy-secret')
    await expect(
      harness.service.save({ mode: 'direct', expectedRevision: 0 }),
    ).rejects.toThrow('network_configuration_conflict')
    const restored = await harness.service.save({ mode: 'direct', expectedRevision: 1 })
    expect(restored).toMatchObject({ mode: 'direct', revision: 2 })
    expect(harness.credentials.size).toBe(0)
  })

  it('does not change the active configuration when validation fails', async () => {
    const harness = createHarness()
    await expect(
      harness.service.save({
        mode: 'manual',
        expectedRevision: 0,
        manualProxy: { protocol: 'http', host: '', port: 0, authEnabled: false },
      }),
    ).rejects.toThrow('network_manual_proxy_invalid')
    await expect(harness.service.publicDto()).resolves.toMatchObject({ mode: 'system', revision: 0 })
  })
})
