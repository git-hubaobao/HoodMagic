import { isProviderModelDiscoveryRemoved, type VideoToolData } from '@hoodmagic/storage'
import { toProviderInstallationPublicId } from './installations/ProviderInstallationProjection'

/** Exact, Main-only binding identity. Shared connections never imply shared model ownership. */
export type RemovedProviderModelBinding = Readonly<{
  modelConfigId: string
  providerConnectionId: string
  providerProfileId: string
  adapterId: string
  upstreamModel: string
  removedAt: string
}>

export type ProviderModelTaskBinding = Readonly<{
  modelConfigId?: unknown
  providerConnectionId?: unknown
  providerProfileId?: unknown
  adapterId?: unknown
  upstreamModel?: unknown
}>

export const matchesRemovedProviderModel = (removed: RemovedProviderModelBinding, binding: ProviderModelTaskBinding): boolean =>
  binding.modelConfigId === removed.modelConfigId &&
  (binding.providerConnectionId === undefined || binding.providerConnectionId === removed.providerConnectionId) &&
  (binding.providerProfileId === undefined || binding.providerProfileId === removed.providerProfileId) &&
  (binding.adapterId === undefined || binding.adapterId === removed.adapterId) &&
  (binding.upstreamModel === undefined || binding.upstreamModel === removed.upstreamModel)

export const removedProviderModelBindings = (data: VideoToolData): readonly RemovedProviderModelBinding[] => {
  const catalog = data.providerConfigurationV5, discovery = data.providerModelDiscoveryV1
  if (!catalog || !discovery) return []
  return catalog.mediaModelConfigs.flatMap(model => {
    const connection = catalog.providerConnections.find(item => item.id === model.providerConnectionId)
    if (!connection) return []
    const identity = { providerInstallationId: toProviderInstallationPublicId(connection.providerProfileId),
      providerConnectionId: connection.id, adapterId: model.adapterId, contractVersion: model.contractVersion, upstreamModel: model.upstreamModel }
    if (!isProviderModelDiscoveryRemoved(discovery, identity)) return []
    const removedAt = discovery.removedModels?.find(item => isProviderModelDiscoveryRemoved({ ...discovery, removedModels: [item] }, identity))?.removedAt ?? new Date(0).toISOString()
    return [{ modelConfigId: model.id, providerConnectionId: connection.id, providerProfileId: connection.providerProfileId,
      adapterId: model.adapterId, upstreamModel: model.upstreamModel, removedAt }]
  })
}

export const isProviderModelTaskRemoved = (data: VideoToolData, binding: ProviderModelTaskBinding): boolean =>
  removedProviderModelBindings(data).some(removed => matchesRemovedProviderModel(removed, binding))

/** Legacy stores share the catalog transaction, closing the crash window there. */
export const stopRemovedModelLegacyTasks = (data: VideoToolData): VideoToolData => {
  const bindings = removedProviderModelBindings(data), now = new Date().toISOString()
  const stopped = (binding: ProviderModelTaskBinding) => bindings.some(removed => matchesRemovedProviderModel(removed, binding))
  return { ...data,
    imageTasks: data.imageTasks.map(task => ['queued', 'running', 'submission_unknown'].includes(task.status) &&
      stopped({ ...task.request, ...task.request.runtimeBinding })
      ? { ...task, status: 'failed' as const, error: { code: 'model_removed', message: 'Model removed; local tracking stopped. Remote cancellation was not confirmed.' }, updatedAt: now, finishedAt: now } : task),
    tasks: data.tasks.map(task => !['succeeded', 'failed', 'cancelled', 'expired'].includes(task.status) && stopped(task)
      ? { ...task, status: 'failed' as const, error: { code: 'model_removed', message: 'Model removed; local tracking stopped. Remote cancellation was not confirmed.' }, updatedAt: now, completedAt: now } : task),
  }
}
