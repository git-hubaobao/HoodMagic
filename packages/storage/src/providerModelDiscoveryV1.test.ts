import { describe, expect, it } from 'vitest'
import {
  addProviderModelDiscoveryRemoval,
  createDefaultProviderModelDiscoveryV1,
  isProviderModelDiscoveryRemoved,
  MAX_MODEL_DISCOVERY_COUNT,
  type ModelDiscoveryState,
  mergeProviderModelDiscoveryV1,
  providerModelDiscoveryIdentity,
  providerModelDiscoveryRemovalIdentity,
  removeProviderModelDiscoveryRemoval,
  sanitizeProviderModelDiscoveryV1,
} from './providerModelDiscoveryV1'

const model = (overrides: Partial<ModelDiscoveryState> = {}): ModelDiscoveryState => ({
  providerInstallationId: 'installation-1',
  providerConnectionId: 'connection-1',
  adapterId: 'adapter-1',
  contractVersion: 1,
  upstreamModel: 'model-1',
  displayLabel: 'Model 1',
  strategy: 'builtin',
  remoteState: 'present',
  missingConfirmationCount: 0,
  supported: true,
  supportDescriptorId: 'support.model-1',
  contractEvidenceRevision: 'revision-1',
  modelConfigId: 'model-config-1',
  ...overrides,
})

const provider = (lastSyncState: 'succeeded' | 'partial' | 'failed' = 'succeeded') => ({
  providerInstallationId: 'installation-1',
  strategy: 'builtin' as const,
  lastSyncState,
  completedAt: '2026-09-04T00:00:00.000Z',
  reasonCodes: [],
})
const remoteScope = 'a'.repeat(64)

describe('providerModelDiscoveryV1', () => {
  it('sanitizes untrusted values and never retains sensitive transport fields', () => {
    const sanitized = sanitizeProviderModelDiscoveryV1({
      version: 1,
      providers: [{ ...provider(), endpoint: 'https://secret.example', authorization: 'Bearer secret' }],
      models: [{ ...model(), requestUrl: 'https://secret.example/models', apiKey: 'secret' }],
    })

    expect(sanitized).toEqual({
      version: 1,
      providers: [provider()],
      models: [model()],
    })
    expect(JSON.stringify(sanitized)).not.toContain('secret')
  })

  it('uses a stable identity independent of display labels and list ordering', () => {
    expect(providerModelDiscoveryIdentity(model())).toBe(
      providerModelDiscoveryIdentity(model({ displayLabel: 'Renamed' })),
    )
  })

  it('persists a sanitized user-removal tombstone independently from remote discovery state', () => {
    const initial = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model()],
    })
    const removed = addProviderModelDiscoveryRemoval(initial, model(), '2026-09-08T00:00:00.000Z')

    expect(isProviderModelDiscoveryRemoved(removed, model())).toBe(true)
    expect(removed.removedModels).toEqual([
      {
        identity: providerModelDiscoveryRemovalIdentity(model()),
        removedAt: '2026-09-08T00:00:00.000Z',
      },
    ])
    expect(removeProviderModelDiscoveryRemoval(removed, model()).removedModels).toBeUndefined()
  })

  it('preserves a removal tombstone across idempotent removal and a discovery merge', () => {
    const initial = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model()],
    })
    const removed = addProviderModelDiscoveryRemoval(initial, model(), '2026-09-08T00:00:00.000Z')
    const removedAgain = addProviderModelDiscoveryRemoval(removed, model(), '2026-09-08T00:01:00.000Z')
    const merged = mergeProviderModelDiscoveryV1(removedAgain, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model()],
    })

    expect(removedAgain).toEqual(removed)
    expect(isProviderModelDiscoveryRemoved(merged, model())).toBe(true)
    expect(merged.removedModels).toEqual(removed.removedModels)
  })

  it('honors a removal across adapter and contract rebinding without reviving the upstream model', () => {
    const initial = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model({ adapterId: 'discovery-adapter', contractVersion: 1 })],
    })
    const removed = addProviderModelDiscoveryRemoval(
      initial,
      model({ adapterId: 'discovery-adapter', contractVersion: 1 }),
      '2026-09-08T00:00:00.000Z',
    )
    const rebound = model({ adapterId: 'runtime-adapter', contractVersion: 2 })
    const merged = mergeProviderModelDiscoveryV1(removed, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [rebound],
    })
    const legacyPreciseRemoval = sanitizeProviderModelDiscoveryV1({
      version: 1,
      providers: [provider()],
      models: [],
      removedModels: [
        {
          identity: providerModelDiscoveryIdentity(model({ adapterId: 'discovery-adapter', contractVersion: 1 })),
          removedAt: '2026-09-08T00:00:00.000Z',
        },
      ],
    })

    expect(isProviderModelDiscoveryRemoved(removed, rebound)).toBe(true)
    expect(isProviderModelDiscoveryRemoved(merged, rebound)).toBe(true)
    expect(isProviderModelDiscoveryRemoved(legacyPreciseRemoval, rebound)).toBe(true)
    expect(removeProviderModelDiscoveryRemoval(merged, rebound).removedModels).toBeUndefined()
  })

  it('drops malformed removal records without retaining hidden transport-like fields', () => {
    const sanitized = sanitizeProviderModelDiscoveryV1({
      version: 1,
      providers: [provider()],
      models: [model()],
      removedModels: [
        {
          identity: providerModelDiscoveryIdentity(model()),
          removedAt: '2026-09-08T00:00:00.000Z',
          endpoint: 'https://secret.example',
          authorization: 'Bearer secret',
        },
        { identity: 'not-json', removedAt: '2026-09-08T00:00:00.000Z' },
      ],
    })

    expect(sanitized.removedModels).toEqual([
      {
        identity: providerModelDiscoveryIdentity(model()),
        removedAt: '2026-09-08T00:00:00.000Z',
      },
    ])
    expect(JSON.stringify(sanitized)).not.toContain('secret')
  })

  it('is idempotent, preserves discovered model config IDs, and records a pending miss before withdrawal', () => {
    const remotelyObserved = model({ strategy: 'remote', remoteDirectoryScope: remoteScope })
    const initial = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      completeRemoteConnectionScopes: [{ providerConnectionId: 'connection-1', scope: remoteScope }],
      discoveredModels: [remotelyObserved],
    })
    const repeated = mergeProviderModelDiscoveryV1(initial, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      completeRemoteConnectionScopes: [{ providerConnectionId: 'connection-1', scope: remoteScope }],
      discoveredModels: [remotelyObserved],
    })
    const pending = mergeProviderModelDiscoveryV1(repeated, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      completeRemoteConnectionScopes: [{ providerConnectionId: 'connection-1', scope: remoteScope }],
      discoveredModels: [],
    })
    const withdrawn = mergeProviderModelDiscoveryV1(pending, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      completeRemoteConnectionScopes: [{ providerConnectionId: 'connection-1', scope: remoteScope }],
      discoveredModels: [],
    })

    expect(repeated.models[0]).toMatchObject({
      modelConfigId: 'model-config-1',
      remoteDirectoryScope: remoteScope,
    })
    expect(pending.models[0]).toMatchObject({
      remoteState: 'remote_missing_pending',
      missingConfirmationCount: 1,
    })
    expect(withdrawn.models[0]).toMatchObject({ remoteState: 'withdrawn', missingConfirmationCount: 2 })
  })

  it('never treats builtin results or a changed remote scope as evidence that an existing model disappeared', () => {
    const initial = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      completeRemoteConnectionScopes: [{ providerConnectionId: 'connection-1', scope: remoteScope }],
      discoveredModels: [model({ strategy: 'remote', remoteDirectoryScope: remoteScope })],
    })
    const builtinEmpty = mergeProviderModelDiscoveryV1(initial, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [],
    })
    const changedScope = mergeProviderModelDiscoveryV1(builtinEmpty, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      completeRemoteConnectionScopes: [{ providerConnectionId: 'connection-1', scope: 'b'.repeat(64) }],
      discoveredModels: [],
    })

    expect(builtinEmpty.models[0]).toMatchObject({ remoteState: 'present', missingConfirmationCount: 0 })
    expect(changedScope.models[0]).toMatchObject({
      remoteState: 'present',
      missingConfirmationCount: 0,
      remoteDirectoryScope: remoteScope,
    })
  })

  it('retains existing connection catalog metadata when another connection fails', () => {
    const first = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model()],
    })
    const partial = mergeProviderModelDiscoveryV1(first, {
      provider: provider('partial'),
      successfulConnectionIds: [],
      discoveredModels: [],
    })

    expect(partial.models).toEqual(first.models)
    expect(partial.providers[0]?.lastSyncState).toBe('partial')
  })

  it('does not consume a missing confirmation for a failed connection observation', () => {
    const first = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model()],
    })
    const failed = mergeProviderModelDiscoveryV1(first, {
      provider: provider('failed'),
      successfulConnectionIds: [],
      discoveredModels: [],
    })

    expect(failed.models).toEqual(first.models)
    expect(failed.models[0]).toMatchObject({ remoteState: 'present', missingConfirmationCount: 0 })
  })

  it('retains old catalog discovery and removal intent across a failed sync and a restart read', () => {
    const initial = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model({ modelConfigId: 'stable-model-id' })],
    })
    const removed = addProviderModelDiscoveryRemoval(
      initial,
      model({ modelConfigId: 'stable-model-id' }),
      '2026-09-08T00:00:00.000Z',
    )
    const failed = mergeProviderModelDiscoveryV1(removed, {
      provider: provider('failed'),
      successfulConnectionIds: [],
      discoveredModels: [],
    })
    const restarted = sanitizeProviderModelDiscoveryV1(JSON.parse(JSON.stringify(failed)))

    expect(restarted.models).toEqual(initial.models)
    expect(restarted.providers).toEqual([expect.objectContaining({ lastSyncState: 'failed', reasonCodes: [] })])
    expect(isProviderModelDiscoveryRemoved(restarted, model({ modelConfigId: 'stable-model-id' }))).toBe(true)
    expect(restarted.removedModels).toEqual(removed.removedModels)
  })

  it('restores a pending model to present when the next completed observation finds it', () => {
    const present = mergeProviderModelDiscoveryV1(createDefaultProviderModelDiscoveryV1(), {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model()],
    })
    const pending = mergeProviderModelDiscoveryV1(present, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [],
    })
    const restored = mergeProviderModelDiscoveryV1(pending, {
      provider: provider(),
      successfulConnectionIds: ['connection-1'],
      discoveredModels: [model({ displayLabel: 'Restored' })],
    })

    expect(restored.models[0]).toMatchObject({
      displayLabel: 'Restored',
      remoteState: 'present',
      missingConfirmationCount: 0,
      modelConfigId: 'model-config-1',
    })
  })

  it('rejects capacity overflow instead of evicting existing discovery history', () => {
    const models = Array.from({ length: MAX_MODEL_DISCOVERY_COUNT }, (_, index) =>
      model({
        upstreamModel: `model-${index}`,
        displayLabel: `Model ${index}`,
        modelConfigId: `model-config-${index}`,
      }),
    )
    const current = sanitizeProviderModelDiscoveryV1({
      version: 1,
      providers: [provider()],
      models,
    })

    expect(() =>
      mergeProviderModelDiscoveryV1(current, {
        provider: provider(),
        successfulConnectionIds: ['connection-1'],
        discoveredModels: [
          model({
            upstreamModel: 'new-model',
            displayLabel: 'New Model',
            modelConfigId: 'new-model-config',
          }),
        ],
      }),
    ).toThrowError('provider_model_discovery_capacity_exceeded')
    expect(current.models).toHaveLength(MAX_MODEL_DISCOVERY_COUNT)
    expect(current.models.some((entry) => entry.upstreamModel === 'new-model')).toBe(false)
  })
})
