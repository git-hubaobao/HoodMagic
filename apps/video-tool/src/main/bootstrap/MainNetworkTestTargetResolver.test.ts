import { describe, expect, it, vi } from 'vitest'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import { createMainNetworkTestTargetResolver, networkDirectoryProtocol } from './MainNetworkTestTargetResolver'

describe('Main network test target resolution', () => {
  it.each([
    ['openai-compatible', 'openai.chat-completions', 'openai'],
    ['third-party-compatible', 'volcengine.seedance', 'openai'],
    ['google', 'google.gemini-images', 'google'],
    ['google', 'google.gemini-interactions', 'google'],
    ['bailian', 'bailian.chat-completions', 'bailian'],
    ['bailian', 'bailian.wan', 'bailian'],
    ['deepseek', 'deepseek.chat-completions', 'openai'],
    ['minimax', 'minimax.chat-completions', 'openai'],
    ['volcengine', 'volcengine.ark-chat-completions', 'unavailable'],
    ['minimax', 'minimax.h3', 'unavailable'],
    ['minimax', 'minimax.speech', 'unavailable'],
  ])('keeps %s / %s on its reviewed directory contract', (provider, adapter, expected) => {
    expect(networkDirectoryProtocol(provider, adapter)).toBe(expected)
  })

  const fixture = () => {
    const profiles = [
      { id: 'incomplete', providerDefinitionId: 'third-party-compatible', enabled: true, name: 'Incomplete' },
      { id: 'ready', providerDefinitionId: 'third-party-compatible', enabled: true, name: 'Ready' },
    ]
    const connections = profiles.map((profile) => ({
      id: `connection-${profile.id}`,
      providerProfileId: profile.id,
      enabled: true,
      slotId: 'text-generation',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      endpointConfig: { baseUrl: 'https://relay.example/api' },
      credentialBindingId: `binding-${profile.id}`,
      credentialSchemaId: 'credential.openai-bearer.v1',
    }))
    const resolveTransport = vi.fn(async () => ({
      endpoint: 'https://relay.example/api',
      headers: { Authorization: 'Bearer fixture-only' },
    }))
    const listRuntimeCatalog = vi.fn(async () => ({
      providerConnections: connections.map((connection) => ({
        ...connection,
        endpoint: { status: 'configured' },
        credential: { complete: connection.providerProfileId === 'ready', usable: true },
      })),
    }))
    const read = vi.fn(async () => ({
      providerConfigurationV5: { providerProfiles: profiles, providerConnections: connections },
    }))
    const resolver = createMainNetworkTestTargetResolver({
      getDataStore: () => ({ read }),
      getMediaConfigurationService: () => ({
        listRuntimeCatalog,
        resolveProviderConnectionTransport: resolveTransport,
      }),
      registry: {
        providerDefinitions: {
          get: () => ({
            connectionSlots: [{ slotId: 'text-generation', allowedAdapterIds: ['openai.chat-completions'] }],
          }),
        },
      },
    } as unknown as Parameters<typeof createMainNetworkTestTargetResolver>[0])
    return { resolver, resolveTransport, read, listRuntimeCatalog }
  }

  it('selects a configured supplier and compiles the same third-party base route as discovery', async () => {
    const { resolver, resolveTransport, read, listRuntimeCatalog } = fixture()
    const result = await resolver()
    expect(result?.endpoint).toBe('https://relay.example/api/v1')
    expect(result?.directoryProtocol).toBe('openai')
    expect(result?.headers).toEqual({ Authorization: 'Bearer fixture-only' })
    expect(result?.connectionIdentity).toContain('connection-ready')
    expect(resolveTransport).toHaveBeenCalledExactlyOnceWith('ready', 'connection-ready', 'openai.chat-completions')
    expect(listRuntimeCatalog.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]!)
  })

  it('never silently changes an explicit incomplete or deleted supplier to another destination', async () => {
    const { resolver, resolveTransport } = fixture()
    expect(await resolver(toProviderInstallationPublicId('incomplete'))).toBeUndefined()
    expect(await resolver(toProviderInstallationPublicId('removed'))).toBeUndefined()
    expect(resolveTransport).not.toHaveBeenCalled()
  })
})
