import type { GenerationRun } from '@hoodmagic/generation-core'
import type {
  GenerationArtifactPromotionSource,
  PromoteGenerationArtifactRequest,
  PromoteGenerationArtifactResult,
  ResolveGenerationArtifactPromotionSourceRequest,
} from '../../shared/assetPromotion'

import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { type AssetPromotionMain, type AssetPromotionMainOptions, createAssetPromotionMain } from './assetPromotionMain'
import { type AssetPromotionIpcRegistrar, registerAssetPromotionIpc } from './registerAssetPromotionIpc'

export type AssetPromotionLifecycleOptions = Readonly<{
  enabled(): boolean
  privateProject?: boolean
  create(): Readonly<{ host: GenerationRuntimeHost; main: AssetPromotionMain }>
}>

export type AssetPromotionLifecycle = Readonly<{
  initialize(): void
  registerIpc(registrar: AssetPromotionIpcRegistrar): void
  scheduleSucceededImageRun(run: GenerationRun): void
  promote(request: PromoteGenerationArtifactRequest): Promise<PromoteGenerationArtifactResult>
  resolveSource(request: ResolveGenerationArtifactPromotionSourceRequest): Promise<GenerationArtifactPromotionSource>
}>

export type AssetPromotionAppLifecycleOptions = Omit<AssetPromotionMainOptions, 'host'> &
  Readonly<{
    enabled(): boolean
    privateProject?: boolean
    getHost(): GenerationRuntimeHost
  }>

export const createAssetPromotionLifecycle = (options: AssetPromotionLifecycleOptions): AssetPromotionLifecycle => {
  let composition: AssetPromotionMain | undefined
  let host: GenerationRuntimeHost | undefined
  const backgroundRuns = new Map<string, Promise<void>>()

  const scheduleSucceededImageRun = (run: GenerationRun): void => {
    if (options.privateProject || !options.enabled() || run.mediaKind !== 'image' || run.status !== 'succeeded') return
    const key = `${run.workflowId}\u0000${run.id}`
    if (backgroundRuns.has(key)) return
    let operation: Promise<void>
    operation = (async () => {
      const main = get()
      if (!(await main.canPromoteToPublicUrl())) return
      const artifacts = await host?.queries.getArtifacts(run.id)
      await Promise.allSettled(
        (artifacts ?? [])
          .filter(
            (artifact) =>
              artifact.workflowId === run.workflowId &&
              artifact.runId === run.id &&
              artifact.nodeId === run.nodeId &&
              artifact.mediaKind === 'image' &&
              artifact.availability === 'available' &&
              artifact.locator.kind === 'controlled_local' &&
              artifact.contentIdentity.trim().length > 0,
          )
          .map((artifact) =>
            main.promote({
              workflowId: artifact.workflowId,
              runId: artifact.runId,
              nodeId: artifact.nodeId,
              artifactId: artifact.id,
              mediaKind: 'image',
              contentIdentity: artifact.contentIdentity,
              targetLibrary: 'public_url',
              name: `Generated image ${artifact.id}`.slice(0, 255),
            }),
          ),
      )
    })()
      .catch(() => undefined)
      .finally(() => {
        if (backgroundRuns.get(key) === operation) backgroundRuns.delete(key)
      })
    backgroundRuns.set(key, operation)
  }

  const get = (): AssetPromotionMain => {
    if (!options.enabled()) throw new Error('asset_promotion_disabled')
    if (composition) return composition
    const created = options.create()
    host = created.host
    composition = created.main
    created.host.registerPreRecoveryHook(async () => {
      await composition?.service.recover()
    })
    created.host.registerRunUpdatedListener(scheduleSucceededImageRun)
    return composition
  }

  return Object.freeze({
    initialize: () => {
      if (options.enabled()) get()
    },
    registerIpc: (registrar) =>
      registerAssetPromotionIpc(registrar, {
        resolveSource: (request) => get().resolveSource(request),
        promote: (request) => get().promote(request),
      }),
    scheduleSucceededImageRun,
    // Only downstream transport uses this method. Explicit library publication
    // above still follows the ordinary promotion IPC and persists the asset.
    promote: (request) => options.privateProject ? get().promote(request, 'transport') : get().promote(request),
    resolveSource: (request) => get().resolveSource(request),
  })
}

export const createAssetPromotionAppLifecycle = (
  options: AssetPromotionAppLifecycleOptions,
): AssetPromotionLifecycle => {
  const { enabled, getHost, privateProject = false, ...compositionOptions } = options
  return createAssetPromotionLifecycle({
    enabled, privateProject,
    create: () => {
      const host = getHost()
      return {
        host,
        main: createAssetPromotionMain({ ...compositionOptions, host }),
      }
    },
  })
}

export type AssetPromotionWorkflowTransport = Readonly<{
  resolveLegacyVideoSource(
    request: Readonly<{
      workflowId: string
      runId: string
      nodeId: string
    }>,
  ): Promise<GenerationArtifactPromotionSource>
  promote(
    request: Readonly<{
      source: GenerationArtifactPromotionSource
      target: 'provider_asset' | 'public_url'
      name: string
    }>,
  ): Promise<string>
}>

export const createAssetPromotionWorkflowTransport = (
  lifecycle: AssetPromotionLifecycle,
): AssetPromotionWorkflowTransport =>
  Object.freeze({
    resolveLegacyVideoSource: (request) => lifecycle.resolveSource({ ...request, mediaKind: 'video' }),
    promote: async ({ source, target, name }) => {
      if (target === 'provider_asset') throw new Error('model_protocol_retired')
      const result = await lifecycle.promote({ ...source, targetLibrary: 'public_url', name })
      const locator = result.asset?.assetUrl
      if (!locator?.startsWith('https://')) throw new Error('asset_promotion_transport_unavailable')
      return locator
    },
  })
