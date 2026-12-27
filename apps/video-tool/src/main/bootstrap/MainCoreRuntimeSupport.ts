import { isProviderModelDiscoveryRemoved, type VideoToolData } from '@hoodmagic/storage'

export { imageCapabilityFingerprint } from '../features/generation/image/ImageGenerationRequestPreparerSnapshot'

import type { ProviderModelDiscoveryReadinessResolver } from '../media/mediaConfigurationV5Contracts'
import { discoveryConnectionEvidenceScope } from '../media/discovery/DiscoveryEvidenceScope'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import { app, join, mkdir } from './MainCorePlatformDependencies'

type ModelDiscoveryDataSource = Readonly<{
  read(): Promise<Pick<VideoToolData, 'providerModelDiscoveryV1' | 'providerConfigurationV5'>>
}>

type SnapshotCapableModelDiscoveryReadinessResolver = ProviderModelDiscoveryReadinessResolver & {
  captureSnapshot(): Promise<ProviderModelDiscoveryReadinessResolver>
}

/** Discovery observes remote availability; the active Main registry, connection
 * and model binding remain the authority for runtime admission. Manual models
 * and saved selections do not require a remote discovery record. */
export const createMainCoreModelDiscoveryReadinessResolver = (
  dataSource: ModelDiscoveryDataSource,
): SnapshotCapableModelDiscoveryReadinessResolver => {
  const fromSnapshot = (data: Awaited<ReturnType<ModelDiscoveryDataSource['read']>>): ProviderModelDiscoveryReadinessResolver => async model => {
    const connection = data.providerConfigurationV5?.providerConnections.find(item => item.id === model.providerConnectionId)
    if (connection && data.providerModelDiscoveryV1 && isProviderModelDiscoveryRemoved(data.providerModelDiscoveryV1, {
      providerInstallationId: toProviderInstallationPublicId(connection.providerProfileId),
      providerConnectionId: connection.id, adapterId: model.adapterId,
      contractVersion: model.contractVersion, upstreamModel: model.upstreamModel,
    })) return { state: 'unavailable', reasonCode: 'model_removed' }
    const scope = connection && discoveryConnectionEvidenceScope(toProviderInstallationPublicId(connection.providerProfileId), connection)
    return data.providerModelDiscoveryV1?.models.some(candidate => candidate.providerConnectionId === model.providerConnectionId &&
      candidate.upstreamModel === model.upstreamModel && candidate.reasonCode === 'model_support_evidence_conflict' &&
      scope !== undefined && candidate.remoteDirectoryScope === scope)
      ? { state: 'unavailable', reasonCode: 'model_support_evidence_conflict' }
      : { state: 'ready' }
  }
  const resolver = Object.assign<ProviderModelDiscoveryReadinessResolver, { captureSnapshot(): Promise<ProviderModelDiscoveryReadinessResolver> }>(
    async model => fromSnapshot(await dataSource.read())(model),
    { captureSnapshot: async () => fromSnapshot(await dataSource.read()) },
  )
  return resolver
}
export const createMainCoreTaskPolling = (pollTasks: () => Promise<void>) => {
  let pollTimer: NodeJS.Timeout | undefined
  let pollInFlight = false
  const pollActiveTasks = async (): Promise<void> => {
    if (pollInFlight) return
    pollInFlight = true
    try {
      await pollTasks()
    } finally {
      pollInFlight = false
    }
  }
  const startPolling = (): void => {
    pollTimer ??= setInterval(() => {
      void pollActiveTasks()
    }, 15_000)
  }
  const clearPolling = (): void => {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = undefined
  }
  return { clearPolling, startPolling }
}

export const createMainCoreRuntimePaths = () => {
  // Never open the former shared video-tool store through startup recovery.
  // Existing file domains keep their own storage and descriptor unchanged.
  const getVideoToolDataDir = (): string => join(app.getPath('userData'),
    app.commandLine?.hasSwitch('hoodmagic-project') ? 'video-tool' : 'creative-home')
  const getGeneratedResultsDir = (): string => join(getVideoToolDataDir(), 'generated-results')
  const getGeneratedImageResultsDir = (): string => join(getGeneratedResultsDir(), 'images')
  const getLegacyImageArtifactResultsDir = (): string => join(getVideoToolDataDir(), 'image-artifacts')
  const getLocalAssetResultsDir = (): string => join(getVideoToolDataDir(), 'local-assets')
  const getGeneratedVideoResultsDir = (): string => join(getGeneratedResultsDir(), 'videos')
  const getImageReferencesDir = (): string => join(getVideoToolDataDir(), 'image-references')
  const getImageCredentialsPath = (): string => join(getVideoToolDataDir(), 'image-credentials.json')
  const getVideoToolDataPath = (): string => join(getVideoToolDataDir(), 'data.json')
  const ensureDataDir = async (): Promise<void> => {
    await Promise.all([
      mkdir(getVideoToolDataDir(), { recursive: true }),
      mkdir(getGeneratedImageResultsDir(), { recursive: true }),
      mkdir(getGeneratedVideoResultsDir(), { recursive: true }),
      mkdir(getImageReferencesDir(), { recursive: true }),
    ])
  }
  return {
    ensureDataDir,
    getGeneratedImageResultsDir,
    getGeneratedVideoResultsDir,
    getImageCredentialsPath,
    getImageReferencesDir,
    getLegacyImageArtifactResultsDir,
    getLocalAssetResultsDir,
    getVideoToolDataDir,
    getVideoToolDataPath,
  }
}
