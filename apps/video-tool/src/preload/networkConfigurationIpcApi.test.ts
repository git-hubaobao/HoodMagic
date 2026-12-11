import type { NetworkConfiguration } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import { NETWORK_CONFIGURATION_IPC_CHANNELS, networkConfigurationPublicDto } from '../shared/ipc/networkConfiguration'
import { createNetworkConfigurationIpcApi } from './networkConfigurationIpcApi'

describe('network configuration preload API', () => {
  it('projects only allowlisted public fields even if storage contains extra credential fields', () => {
    const configuration: NetworkConfiguration = {
      version: 1,
      mode: 'manual',
      revision: 1,
      proxyCredentialId: 'main-owned-secret-reference',
      manualProxy: {
        protocol: 'http',
        host: 'proxy.fixture',
        port: 8080,
        authEnabled: true,
        ...{ password: 'fixture-password', credentialId: 'nested-secret-reference' },
      },
    }
    const dto = networkConfigurationPublicDto(configuration, true)
    expect(Object.keys(dto).sort()).toEqual(['manualProxy', 'mode', 'revision', 'version'])
    expect(Object.keys(dto.manualProxy ?? {}).sort()).toEqual([
      'authEnabled',
      'hasSavedPassword',
      'host',
      'port',
      'protocol',
    ])
    expect(JSON.stringify(dto)).not.toMatch(/fixture-password|secret-reference/u)
  })
  it('uses only the dedicated channels and forwards the redacted configuration contract', async () => {
    const invoke = vi.fn(async () => ({
      version: 1,
      mode: 'manual',
      revision: 3,
      manualProxy: {
        protocol: 'https',
        host: '127.0.0.1',
        port: 8443,
        authEnabled: true,
        hasSavedPassword: true,
        username: 'proxy-user',
      },
    }))
    const api = createNetworkConfigurationIpcApi({ invoke })

    const result = await api.getNetworkConfiguration()

    expect(invoke).toHaveBeenCalledExactlyOnceWith(NETWORK_CONFIGURATION_IPC_CHANNELS.get)
    expect(result.manualProxy).not.toHaveProperty('password')
    expect(result.manualProxy).not.toHaveProperty('proxyCredentialId')
  })

  it('sends an explicit password action only to Main and never exposes the value in a result', async () => {
    const invoke = vi.fn(async () => ({
      version: 1,
      mode: 'manual',
      revision: 4,
      manualProxy: {
        protocol: 'http',
        host: 'localhost',
        port: 8080,
        authEnabled: true,
        hasSavedPassword: true,
        username: 'user',
      },
    }))
    const api = createNetworkConfigurationIpcApi({ invoke })
    const request = {
      mode: 'manual' as const,
      expectedRevision: 3,
      manualProxy: {
        protocol: 'http' as const,
        host: 'localhost',
        port: 8080,
        authEnabled: true,
        username: 'user',
        passwordAction: 'replace' as const,
        password: 'fixture-secret',
      },
    }

    const result = await api.saveNetworkConfiguration(request)

    expect(invoke).toHaveBeenCalledExactlyOnceWith(NETWORK_CONFIGURATION_IPC_CHANNELS.save, request)
    expect(result).not.toHaveProperty('password')
    expect(result).not.toHaveProperty('proxyCredentialId')
  })

  it('keeps testing and cancellation as separate operations', async () => {
    const invoke = vi.fn(async (channel: string) =>
      channel === NETWORK_CONFIGURATION_IPC_CHANNELS.test
        ? {
            testId: 'test-1',
            draftRevision: 7,
            status: 'failed',
            reasonCode: 'network_cancelled',
            route: 'system',
            durationMs: 1,
          }
        : undefined,
    )
    const api = createNetworkConfigurationIpcApi({ invoke })
    const request = {
      testId: 'test-1',
      draftVersion: 7,
      draft: { mode: 'system' as const, expectedRevision: 2 },
      useSavedProviderCredential: false,
    }

    await api.testNetworkConfiguration(request)
    await api.cancelNetworkConfigurationTest('test-1')

    expect(invoke).toHaveBeenNthCalledWith(1, NETWORK_CONFIGURATION_IPC_CHANNELS.test, request)
    expect(invoke).toHaveBeenNthCalledWith(2, NETWORK_CONFIGURATION_IPC_CHANNELS.cancelTest, 'test-1')
  })
})
