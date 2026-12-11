import { describe, expect, it, vi } from 'vitest'
import { ProviderTransportError } from '@hoodmagic/video-core'
import {
  createBuiltinProviderModelDiscoveryAdapter,
  createHybridProviderModelDiscoveryAdapter,
  createRemoteProviderModelDiscoveryAdapter,
  ProviderModelDiscoveryAdapterRegistry,
  sanitizeDiscoveryFailure,
} from './ProviderModelDiscoveryAdapterRegistry'

const request = {
  providerInstallationId: 'installation-1',
  providerProfile: {
    id: 'profile-1',
    providerDefinitionId: 'provider-1',
    name: 'Provider 1',
    enabled: true,
  },
  providerConnection: {
    id: 'connection-1',
    providerProfileId: 'profile-1',
    slotId: 'image-generation',
    endpointSchemaId: 'endpoint-1',
    endpointConfig: {},
    credentialSchemaId: 'credential-1',
    credentialBindingId: 'binding-1',
    enabled: true,
  },
} as const

describe('ProviderModelDiscoveryAdapterRegistry', () => {
  it.each([
    'network_proxy_unreachable',
    'network_proxy_authentication',
    'network_connection',
    'network_dns',
    'network_fake_ip',
    'network_tls',
    'network_timeout',
    'network_cancelled',
    'network_target_invalid',
    'network_target_forbidden',
    'provider_transport_target_invalid',
    'provider_transport_target_forbidden',
    'network_unsupported_proxy',
    'network_capacity',
  ] as const)('sanitizes transport reason %s without leaking details', (messageKey) => {
    const error = new ProviderTransportError({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey,
      retryable: false,
      correlationId: 'private-correlation',
      details: { secret: 'private-secret' },
    })
    const sanitized = sanitizeDiscoveryFailure(new Error('wrapper', { cause: error }))
    expect(sanitized.reasonCode).toBe(messageKey)
    expect(sanitized.message).toBe(messageKey)
    expect(JSON.stringify(sanitized)).not.toContain('private')
  })

  it('keeps a third-party empty remote directory empty and does not substitute builtin claims after failure', async () => {
    const remote = { id:'remote.empty', discover: vi.fn(async () => ({strategy:'remote' as const, models:[], remoteDirectoryComplete:true as const})) }
    const hybrid = createHybridProviderModelDiscoveryAdapter('hybrid.third-party', remote,
      createBuiltinProviderModelDiscoveryAdapter('builtin.candidate', [{upstreamModel:'gemini-3-pro-image-preview', displayLabel:'Gemini'}]))
    const thirdPartyRequest = {...request, providerProfile:{...request.providerProfile, providerDefinitionId:'third-party-compatible', connectionKind:'custom' as const}}
    expect(await hybrid.discover(thirdPartyRequest)).toEqual({strategy:'remote', models:[],remoteDirectoryComplete:true})
    remote.discover.mockRejectedValueOnce(new Error('upstream unavailable'))
    await expect(hybrid.discover(thirdPartyRequest)).rejects.toThrow('upstream unavailable')
  })

  it('retains builtin models and reports a partial failure without asserting remote completeness', async () => {
    const hybrid = createHybridProviderModelDiscoveryAdapter('hybrid.partial', {
      id: 'remote.fail', async discover() { throw new Error('private upstream details') },
    }, createBuiltinProviderModelDiscoveryAdapter('builtin.ok', [{ upstreamModel: 'reviewed', displayLabel: 'Reviewed' }]))
    const registry = new ProviderModelDiscoveryAdapterRegistry([hybrid])
    expect(await registry.get(hybrid.id)!.discover(request)).toEqual({
      strategy: 'hybrid', models: [{ upstreamModel: 'reviewed', displayLabel: 'Reviewed' }],
      warnings: ['provider_model_discovery_service_unavailable'],
    })
  })
  it('normalizes and de-duplicates every registered adapter response by stable upstream ID', async () => {
    const registry = new ProviderModelDiscoveryAdapterRegistry([
      {
        id: 'remote.provider-1',
        async discover() {
          return {
            strategy: 'remote',
            models: [
              { upstreamModel: ' model-2 ', displayLabel: ' Model Two ' },
              { upstreamModel: 'model-1', displayLabel: 'Model One' },
              { upstreamModel: 'model-1', displayLabel: 'Renamed Model One' },
            ],
          }
        },
      },
    ])

    await expect(registry.get('remote.provider-1')?.discover(request)).resolves.toEqual({
      strategy: 'remote',
      models: [
        { upstreamModel: 'model-1', displayLabel: 'Model One' },
        { upstreamModel: 'model-2', displayLabel: 'Model Two' },
      ],
    })
  })

  it('fails closed on malformed candidates instead of turning them into a successful absence', async () => {
    const registry = new ProviderModelDiscoveryAdapterRegistry([
      {
        id: 'remote.malformed',
        async discover() {
          return {
            strategy: 'remote',
            models: [{ upstreamModel: '', displayLabel: 'Invalid' }],
          }
        },
      },
    ])

    await expect(registry.get('remote.malformed')?.discover(request)).rejects.toThrowError(
      'provider_model_discovery_response_invalid',
    )
  })

  it('paginates a remote contract without exposing cursors in the result', async () => {
    const loadPage = vi.fn(async ({ cursor }: { cursor?: string | undefined }) =>
      cursor === undefined
        ? {
            models: [{ upstreamModel: 'model-2', displayLabel: 'Model Two' }],
            nextCursor: 'page-2',
          }
        : {
            models: [{ upstreamModel: 'model-1', displayLabel: 'Model One' }],
          },
    )
    const adapter = createRemoteProviderModelDiscoveryAdapter('remote.provider-1', loadPage)

    await expect(adapter.discover(request)).resolves.toEqual({
      strategy: 'remote',
      remoteDirectoryComplete: true,
      models: [
        { upstreamModel: 'model-1', displayLabel: 'Model One' },
        { upstreamModel: 'model-2', displayLabel: 'Model Two' },
      ],
    })
    expect(loadPage).toHaveBeenNthCalledWith(1, expect.objectContaining({ cursor: undefined }))
    expect(loadPage).toHaveBeenNthCalledWith(2, expect.objectContaining({ cursor: 'page-2' }))
  })

  it('rejects pagination loops and over-sized remote results', async () => {
    const loop = createRemoteProviderModelDiscoveryAdapter('remote.loop', async () => ({
      models: [{ upstreamModel: 'model-1', displayLabel: 'Model One' }],
      nextCursor: 'same-page',
    }))
    await expect(loop.discover(request)).rejects.toThrowError('provider_model_discovery_pagination_loop')

    const overSized = createRemoteProviderModelDiscoveryAdapter(
      'remote.large',
      async () => ({
        models: [
          { upstreamModel: 'model-1', displayLabel: 'Model One' },
          { upstreamModel: 'model-2', displayLabel: 'Model Two' },
        ],
      }),
      { maxModels: 1 },
    )
    await expect(overSized.discover(request)).rejects.toThrowError('provider_model_discovery_response_too_large')
  })

  it('keeps builtin results deterministic when duplicate labels differ', async () => {
    const adapter = createBuiltinProviderModelDiscoveryAdapter('builtin.provider-1', [
      { upstreamModel: 'model-1', displayLabel: 'Zulu' },
      { upstreamModel: 'model-1', displayLabel: 'Alpha' },
    ])

    await expect(adapter.discover(request)).resolves.toEqual({
      strategy: 'builtin',
      models: [{ upstreamModel: 'model-1', displayLabel: 'Alpha' }],
    })
  })

  it('keeps every remote hybrid candidate, including locally unadapted candidates', async () => {
    const remote = createRemoteProviderModelDiscoveryAdapter('remote.provider-1', async () => ({
      models: [
        { upstreamModel: 'remote-reviewed', displayLabel: 'Remote reviewed' },
        { upstreamModel: 'remote-unadapted', displayLabel: 'Remote unadapted' },
      ],
    }))
    const builtin = createBuiltinProviderModelDiscoveryAdapter('builtin.provider-1', [
      { upstreamModel: 'remote-reviewed', displayLabel: 'Builtin reviewed' },
      { upstreamModel: 'builtin-only', displayLabel: 'Builtin only' },
    ])
    const hybrid = createHybridProviderModelDiscoveryAdapter('hybrid.provider-1', remote, builtin)

    await expect(hybrid.discover(request)).resolves.toEqual({
      strategy: 'hybrid',
      remoteDirectoryComplete: true,
      models: [
        { upstreamModel: 'builtin-only', displayLabel: 'Builtin only' },
        { upstreamModel: 'remote-reviewed', displayLabel: 'Remote reviewed' },
        { upstreamModel: 'remote-unadapted', displayLabel: 'Remote unadapted' },
      ],
    })
  })
})
