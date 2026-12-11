import type { VideoProviderConfig, VideoTask } from '@hoodmagic/video-core'
import {
  resolveVideoV5GatewayBinding,
  VideoV5RuntimeBindingError,
} from './features/generation/video/VideoV5RuntimeBinding'
import {
  type MainOnlyResolvedProviderRuntimeBinding,
  MediaConfigurationV5ServiceError,
} from './media/mediaConfigurationV5Service'
import type {
  ActiveResolvedVideoGenerationConfig,
  ResolvedVideoGenerationConfig,
} from './videoTaskCoordinatorContracts'

export type VideoGenerationConfigErrorCode =
  | 'model_protocol_retired'
  | 'model_runtime_binding_changed'
  | 'video_generation_runtime_binding_invalid'
  | 'video_generation_configuration_unavailable'

export class VideoGenerationConfigError extends Error {
  constructor(readonly code: VideoGenerationConfigErrorCode) {
    super(code)
    this.name = 'VideoGenerationConfigError'
  }
}

export type VideoGenerationConfigDependencies = Readonly<{
  /**
   * The only active direct-video configuration boundary. Endpoint and
   * credential material is returned only to this Main-process caller.
   */
  resolveRuntimeBinding?: (
    modelConfigId: string,
    expectedMediaKind: 'video',
  ) => Promise<MainOnlyResolvedProviderRuntimeBinding>
  /**
   * Retained solely to keep out-of-scope legacy workflow composition
   * structurally callable while it is migrated. It is never read.
   */
  readData?: () => Promise<unknown>
}>

export type DirectVideoGenerationConfigDependencies = VideoGenerationConfigDependencies &
  Readonly<{
    directTaskRuntime: true
    resolveRuntimeBinding: (
      modelConfigId: string,
      expectedMediaKind: 'video',
    ) => Promise<MainOnlyResolvedProviderRuntimeBinding>
  }>

const fail = (code: VideoGenerationConfigErrorCode): never => {
  throw new VideoGenerationConfigError(code)
}

const toResolvedConfig = (binding: MainOnlyResolvedProviderRuntimeBinding): ActiveResolvedVideoGenerationConfig => {
  try {
    const gatewayBinding = resolveVideoV5GatewayBinding(binding)
    if (
      !gatewayBinding.providerProfileId ||
      !gatewayBinding.accountScope ||
      !gatewayBinding.adapterId ||
      gatewayBinding.contractVersion !== 1
    ) {
      return fail('video_generation_runtime_binding_invalid')
    }
    return Object.freeze({
      providerProfileId: gatewayBinding.providerProfileId,
      providerConnectionId: gatewayBinding.accountScope,
      adapterId: gatewayBinding.adapterId,
      contractVersion: gatewayBinding.contractVersion,
      upstreamModel: binding.upstreamModel,
      legacyProvider: gatewayBinding.provider,
      config: gatewayBinding.config,
    })
  } catch (error) {
    if (error instanceof VideoV5RuntimeBindingError) {
      return fail(
        error.code === 'model_protocol_retired' ? 'model_protocol_retired' : 'video_generation_runtime_binding_invalid',
      )
    }
    return fail('video_generation_runtime_binding_invalid')
  }
}

const resolveBinding = async (
  modelConfigId: string,
  dependencies: VideoGenerationConfigDependencies,
): Promise<MainOnlyResolvedProviderRuntimeBinding> => {
  if (!dependencies.resolveRuntimeBinding) return fail('video_generation_configuration_unavailable')
  try {
    return await dependencies.resolveRuntimeBinding(modelConfigId, 'video')
  } catch (error) {
    if (error instanceof MediaConfigurationV5ServiceError) {
      if (error.code === 'model_protocol_retired') return fail('model_protocol_retired')
      if (error.code === 'media_model_not_found') return fail('video_generation_configuration_unavailable')
    }
    if (error instanceof VideoGenerationConfigError) throw error
    return fail('video_generation_configuration_unavailable')
  }
}

const resolveActiveVideoGenerationConfig = async (
  modelConfigId: string,
  dependencies: DirectVideoGenerationConfigDependencies,
): Promise<ActiveResolvedVideoGenerationConfig> => {
  if (typeof modelConfigId !== 'string' || !modelConfigId.trim())
    return fail('video_generation_configuration_unavailable')
  return toResolvedConfig(await resolveBinding(modelConfigId, dependencies))
}

/**
 * Main-process-only V5 direct-video resolution. The returned `config` is
 * in-memory HTTP material; callers must persist only the identity fields.
 */
export function resolveVideoGenerationConfig(
  modelConfigId: string,
  dependencies: DirectVideoGenerationConfigDependencies,
): Promise<ActiveResolvedVideoGenerationConfig>
/** @deprecated Out-of-scope V4 workflow callers fail closed during V5 migration. */
export function resolveVideoGenerationConfig(
  modelConfigId: string,
  dependencies: VideoGenerationConfigDependencies,
): Promise<ResolvedVideoGenerationConfig>
export async function resolveVideoGenerationConfig(
  modelConfigId: string,
  dependencies: VideoGenerationConfigDependencies,
): Promise<ActiveResolvedVideoGenerationConfig | ResolvedVideoGenerationConfig> {
  if (!('directTaskRuntime' in dependencies) || dependencies.directTaskRuntime !== true) {
    return fail('video_generation_configuration_unavailable')
  }
  return resolveActiveVideoGenerationConfig(modelConfigId, dependencies as DirectVideoGenerationConfigDependencies)
}

const hasExactTaskBinding = (task: VideoTask): boolean =>
  typeof task.modelConfigId === 'string' &&
  task.modelConfigId.trim() === task.modelConfigId &&
  task.modelConfigId.length > 0 &&
  typeof task.providerProfileId === 'string' &&
  task.providerProfileId.trim() === task.providerProfileId &&
  task.providerProfileId.length > 0 &&
  typeof task.providerConnectionId === 'string' &&
  task.providerConnectionId.trim() === task.providerConnectionId &&
  task.providerConnectionId.length > 0 &&
  (task.adapterId === 'volcengine.seedance' ||
    task.adapterId === 'minimax.h3' || task.adapterId === 'bailian.wan' || task.adapterId === 'kling.video' || task.adapterId === 'google.video') &&
  task.contractVersion === 1 &&
  typeof task.upstreamModel === 'string' &&
  task.upstreamModel.trim() === task.upstreamModel &&
  task.upstreamModel.length > 0 &&
  task.providerBaseUrl === undefined &&
  task.protocol === undefined

/**
 * Re-resolves a durable V5 task identity before a network action. Legacy
 * records are intentionally read-only; they never rebind through V4 catalog
 * fields, task provider values, or model names.
 */
export const resolveVideoTaskGenerationConfig = async (
  task: VideoTask,
  dependencies: DirectVideoGenerationConfigDependencies,
): Promise<ActiveResolvedVideoGenerationConfig> => {
  if (!hasExactTaskBinding(task)) return fail('model_protocol_retired')

  let resolved: ActiveResolvedVideoGenerationConfig
  try {
    resolved = await resolveActiveVideoGenerationConfig(task.modelConfigId as string, dependencies)
  } catch (error) {
    if (
      error instanceof VideoGenerationConfigError &&
      (error.code === 'model_protocol_retired' || error.code === 'video_generation_configuration_unavailable')
    ) {
      return fail('model_protocol_retired')
    }
    throw error
  }

  if (
    resolved.providerProfileId !== task.providerProfileId ||
    resolved.providerConnectionId !== task.providerConnectionId ||
    resolved.adapterId !== task.adapterId ||
    resolved.contractVersion !== task.contractVersion ||
    resolved.upstreamModel !== task.upstreamModel ||
    resolved.legacyProvider !== task.provider ||
    task.model !== task.upstreamModel
  ) {
    return fail('model_runtime_binding_changed')
  }
  return resolved
}

/**
 * Compatibility boundary for out-of-scope V4 workflow callers. It performs
 * no V4 profile, credential, endpoint, protocol, or model-name resolution.
 */
export const resolveHistoricalVideoTaskConfig = async (
  _data: unknown,
  _task: VideoTask,
  _credentials: unknown,
): Promise<VideoProviderConfig> => fail('model_protocol_retired')

/**
 * No default is available unless the caller supplies an already-selected V5
 * model ID and the Main-owned V5 resolver. V4 settings are never consulted.
 */
export const resolveDefaultVideoGenerationConfig = async (
  capability: 'text-to-video',
  dependencies: VideoGenerationConfigDependencies & Readonly<{ defaultVideoModelId?: string | undefined }>,
): Promise<Readonly<{ modelConfigId: string; config: ResolvedVideoGenerationConfig }> | undefined> => {
  if (capability !== 'text-to-video' || !dependencies.defaultVideoModelId?.trim()) return undefined
  return undefined
}
