import { createDefaultVideoToolData, createDefaultProviderConfigurationV5, createDefaultProviderModelDiscoveryV1, addProviderModelDiscoveryRemoval } from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'
import { matchesRemovedProviderModel, removedProviderModelBindings, stopRemovedModelLegacyTasks } from './ProviderModelRemoval'
import { toProviderInstallationPublicId } from './installations/ProviderInstallationProjection'

const binding = { modelConfigId: 'target-model', providerConnectionId: 'shared-connection', providerProfileId: 'shared-provider', adapterId: 'openai.images' as const, upstreamModel: 'target-upstream', removedAt: '2026-10-21T00:00:00.000Z' }
const videoBinding = { ...binding, modelConfigId: 'target-video', adapterId: 'hoodmagic.seedance' as const, upstreamModel: 'target-video-upstream' }

const fixture = () => {
  const data = createDefaultVideoToolData()
  data.providerConfigurationV5 = { ...createDefaultProviderConfigurationV5(),
    providerProfiles: [{ id: binding.providerProfileId, name: 'Shared', providerDefinitionId: 'openai-compatible', enabled: true }],
    providerConnections: [{ id: binding.providerConnectionId, providerProfileId: binding.providerProfileId, slotId: 'image-generation', endpointSchemaId: 'endpoint.openai-compatible.v1', endpointConfig: {}, credentialSchemaId: 'credential.openai-bearer.v1', credentialBindingId: 'fixture-credential', enabled: true }],
    mediaModelConfigs: [{ id: binding.modelConfigId, providerConnectionId: binding.providerConnectionId, upstreamModel: binding.upstreamModel, adapterId: binding.adapterId, contractVersion: 1, label: 'Target', mediaKind: 'image', enabled: false, capabilitySchemaId: 'capability.openai.images.v1', capabilityValues: {} },
      { id: videoBinding.modelConfigId, providerConnectionId: videoBinding.providerConnectionId, upstreamModel: videoBinding.upstreamModel, adapterId: videoBinding.adapterId, contractVersion: 1, label: 'Target video', mediaKind: 'video', enabled: false, capabilitySchemaId: 'capability.hoodmagic.seedance.v1', capabilityValues: {} }],
  }
  data.providerModelDiscoveryV1 = addProviderModelDiscoveryRemoval(createDefaultProviderModelDiscoveryV1(), {
    providerInstallationId: toProviderInstallationPublicId(binding.providerProfileId), providerConnectionId: binding.providerConnectionId, adapterId: binding.adapterId, contractVersion: 1, upstreamModel: binding.upstreamModel,
  }, binding.removedAt)
  data.providerModelDiscoveryV1 = addProviderModelDiscoveryRemoval(data.providerModelDiscoveryV1, {
    providerInstallationId: toProviderInstallationPublicId(videoBinding.providerProfileId), providerConnectionId: videoBinding.providerConnectionId, adapterId: videoBinding.adapterId, contractVersion: 1, upstreamModel: videoBinding.upstreamModel,
  }, videoBinding.removedAt)
  return data
}

describe('exact model deletion identity and legacy lifecycle', () => {
  it('requires the model ID and honors every saved binding discriminator', () => {
    expect(matchesRemovedProviderModel(binding, { modelConfigId: binding.modelConfigId })).toBe(true)
    expect(matchesRemovedProviderModel(binding, binding)).toBe(true)
    for (const key of ['modelConfigId', 'providerConnectionId', 'providerProfileId', 'adapterId', 'upstreamModel'] as const)
      expect(matchesRemovedProviderModel(binding, { ...binding, [key]: 'other' }), key).toBe(false)
    expect(matchesRemovedProviderModel(binding, { providerConnectionId: binding.providerConnectionId, providerProfileId: binding.providerProfileId })).toBe(false)
    expect(removedProviderModelBindings(fixture())).toEqual([binding, videoBinding])
  })

  it('stops queued/running/unknown legacy images and videos while keeping completed outputs and unrelated/identity-less records', () => {
    const data = fixture()
    data.imageTasks = (['queued', 'running', 'submission_unknown', 'succeeded', 'failed'] as const).map(status => ({
      id: 'image-' + status, type: 'image_generation', status,
      request: { providerProfileId: binding.providerProfileId, modelConfigId: binding.modelConfigId, runtimeBinding: { ...binding, contractVersion: 1, capabilityFingerprint: 'fixture-capabilities' }, upstreamModelSnapshot: binding.upstreamModel, configurationFingerprint: 'fixture-configuration', prompt: 'Retained prompt', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, origin: { kind: 'chat', workspaceItemId: 'fixture-chat' } },
      result: { artifactIds: ['retained-image'] }, createdAt: binding.removedAt, updatedAt: binding.removedAt,
    }))
    data.tasks = (['queued', 'running', 'unknown', 'succeeded', 'failed'] as const).map(status => ({
      ...videoBinding, id: 'video-' + status, status, model: 'legacy', provider: 'hoodmagic', createdAt: binding.removedAt, updatedAt: binding.removedAt, localFilePath: 'retained.mp4',
    }))
    data.tasks.push({ ...data.tasks[0]!, id: 'same-connection-other-model', modelConfigId: 'different-model' },
      { ...data.tasks[0]!, id: 'wrong-binding', providerConnectionId: 'different-connection' },
      { id: 'identity-less', status: 'running', model: 'legacy', provider: 'hoodmagic', providerConnectionId: binding.providerConnectionId, createdAt: binding.removedAt, updatedAt: binding.removedAt })
    const next = stopRemovedModelLegacyTasks(data)
    expect(next.imageTasks.slice(0, 3).every(task => task.status === 'failed' && task.error?.code === 'model_removed')).toBe(true)
    expect(next.tasks.slice(0, 3).every(task => task.status === 'failed' && task.error?.code === 'model_removed')).toBe(true)
    expect(next.imageTasks.slice(3)).toEqual(data.imageTasks.slice(3)); expect(next.tasks.slice(3)).toEqual(data.tasks.slice(3))
    expect(next.tasks[0]?.localFilePath).toBe('retained.mp4'); expect(next.imageTasks[0]?.result?.artifactIds).toEqual(['retained-image'])
    expect(stopRemovedModelLegacyTasks(next)).toEqual(next)
  })
})
