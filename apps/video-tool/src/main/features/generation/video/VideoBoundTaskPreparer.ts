import { parseVideoOperationParameters, VIDEO_OPERATION_PARAMETER_KEYS } from '@hoodmagic/video-core'
import type { GenerationRun, ProviderBinding, ProviderTaskRoutingSnapshotRepository } from '@hoodmagic/generation-core'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import type { VideoProviderGatewayBinding } from './VideoProviderGateway'
import {
  decodeVideoProviderTaskRoutingSnapshot,
  type VideoProviderTaskRoutingSnapshot,
  VideoProviderTaskRoutingSnapshotError,
} from './VideoProviderTaskRoutingSnapshot'
import { legacyVideoTaskRoutingSnapshotReason } from './legacy/retired/legacyVideoTaskRoutingSnapshot'
import { resolveVideoV5GatewayBinding, VideoV5RuntimeBindingError } from './VideoV5RuntimeBinding'

const MAX_IDENTIFIER_LENGTH = 512

export type VideoBoundTaskPreparerDependencies = Readonly<{
  /** Main-private route sidecar reader. It is intentionally not a renderer query surface. */
  routingSnapshots: Pick<ProviderTaskRoutingSnapshotRepository, 'getProviderTaskRoutingSnapshot'>
  /** Revalidates the V5 model/connection/credential route in Main before each provider operation. */
  resolveRuntimeBinding(modelConfigId: string, mediaKind: 'video'): Promise<MainOnlyResolvedProviderRuntimeBinding>
}>

export type PreparedVideoBoundTask = Readonly<{
  /** Fresh credential plus closed historic route. Never persist this object. */
  binding: VideoProviderGatewayBinding
  providerTaskId: string
  model: string
}>

export type VideoBoundTaskPreparerErrorCode =
  | 'video_bound_task_binding_invalid'
  | 'model_protocol_retired'
  | 'legacy_video_task_read_only'
  | 'video_bound_task_credential_invalid'
  | 'video_bound_task_credential_unavailable'
  | 'video_bound_task_route_invalid'
  | 'video_bound_task_route_unavailable'
  | 'video_bound_task_routing_snapshot_invalid'
  | 'video_bound_task_routing_snapshot_missing'
  | 'video_bound_task_routing_snapshot_unavailable'
  | 'video_bound_task_run_invalid'

/** URL-free failure surface for reconcile/cancel/materialize state transitions. */
export class VideoBoundTaskPreparerError extends Error {
  constructor(readonly code: VideoBoundTaskPreparerErrorCode) {
    super(code)
    this.name = 'VideoBoundTaskPreparerError'
  }

  get retryable(): boolean {
    return this.code === 'video_bound_task_routing_snapshot_unavailable'
  }
}

const fail = (code: VideoBoundTaskPreparerErrorCode): never => {
  throw new VideoBoundTaskPreparerError(code)
}

const nonBlank = (value: unknown, maximumLength: number = MAX_IDENTIFIER_LENGTH): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= maximumLength &&
  value.trim() === value &&
  !value.includes('\u0000')

const isVideoProviderBinding = (value: ProviderBinding | undefined): value is ProviderBinding =>
  (value?.provider === 'hoodmagic' || value?.provider === 'volcengine' || value?.provider === 'minimax' || value?.provider === 'bailian' || value?.provider === 'kling' || value?.provider === 'google' || value?.provider === 'moyu') &&
  nonBlank(value.accountScope) &&
  nonBlank(value.providerTaskId)

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    return false
  }
}

const hasExactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value)
  return (
    Reflect.ownKeys(value).length === actual.length &&
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}

const runConfigurationMatches = (run: GenerationRun, snapshot: VideoProviderTaskRoutingSnapshot): boolean => {
  const value = run.configurationSnapshot
  return (
    isPlainRecord(value) &&
    (value.seed === undefined ||
      (Number.isInteger(value.seed) && (value.seed as number) >= -1 && (value.seed as number) <= 2147483647)) &&
    (value.providerFinalizationSourceRunId === undefined || (snapshot.provider === 'moyu' && snapshot.adapterId === 'moyu.video' && nonBlank(value.providerFinalizationSourceRunId))) &&
    (value.providerRegenerationSourceRunId===undefined && value.providerRegenerationMethod===undefined ||
      snapshot.provider==='minimax' && snapshot.adapterId==='minimax.h3' && snapshot.contract==='minimax.h3.v1' && snapshot.upstreamModel==='MiniMax-H3' && value.resolution==='2k' && nonBlank(value.providerRegenerationSourceRunId) && ['source_task','base_video'].includes(String(value.providerRegenerationMethod))) &&
    Boolean(parseVideoOperationParameters(value)) &&
    hasExactKeys(Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'seed' && key !== 'providerFinalizationSourceRunId' && key !== 'providerRegenerationSourceRunId' && key !== 'providerRegenerationMethod' && !(VIDEO_OPERATION_PARAMETER_KEYS as readonly string[]).includes(key))), [
      'providerId',
      'modelId',
      'modelConfigId',
      'resolution',
      'ratio',
      'duration',
      'generateAudio',
      'enableWebSearch',
      'watermark',
      'returnLastFrame',
      'generationMode',
    ]) &&
    value.providerId === snapshot.providerProfileId &&
    value.modelId === snapshot.upstreamModel &&
    value.modelConfigId === snapshot.modelConfigId
  )
}

const runtimeBindingMatchesSnapshot = (
  binding: MainOnlyResolvedProviderRuntimeBinding,
  snapshot: VideoProviderTaskRoutingSnapshot,
): boolean =>
  binding.mediaKind === 'video' &&
  binding.modelConfigId === snapshot.modelConfigId &&
  binding.providerProfileId === snapshot.providerProfileId &&
  binding.providerConnectionId === snapshot.providerConnectionId &&
  binding.adapterId === snapshot.adapterId &&
  binding.contractVersion === snapshot.contractVersion &&
  binding.upstreamModel === snapshot.upstreamModel

/**
 * Rebuilds only the credential-bearing binding needed for an existing task.
 * It never rereads a mutable catalog and never resolves an input reference.
 */
export class VideoBoundTaskPreparer {
  constructor(private readonly dependencies: VideoBoundTaskPreparerDependencies) {}

  async prepare(run: GenerationRun, signal?: AbortSignal): Promise<PreparedVideoBoundTask> {
    if (run.providerBinding?.provider === 'moyu' || run.providerBinding?.provider === 'hoodmagic') return fail('model_protocol_retired')
    if (signal?.aborted) fail('video_bound_task_run_invalid')
    if (run.mediaKind !== 'video') fail('video_bound_task_run_invalid')
    const durableBinding = run.providerBinding
    if (!isVideoProviderBinding(durableBinding)) {
      fail('video_bound_task_binding_invalid')
    }
    // Keep the validated binding in a local non-optional value across awaits.
    // `run.providerBinding` is mutable from TypeScript's perspective, while this
    // preparation flow must continue to use the exact durable task identity it
    // validated at entry.
    const binding = durableBinding as ProviderBinding
    const rawSnapshot = await this.dependencies.routingSnapshots
      .getProviderTaskRoutingSnapshot(run.id)
      .catch(() => fail('video_bound_task_routing_snapshot_unavailable'))
    if (signal?.aborted) fail('video_bound_task_run_invalid')
    if (rawSnapshot === undefined) fail('video_bound_task_routing_snapshot_missing')
    const snapshot = (() => {
      try {
        return decodeVideoProviderTaskRoutingSnapshot(rawSnapshot)
      } catch (error) {
        if (error instanceof VideoProviderTaskRoutingSnapshotError) {
          return fail(legacyVideoTaskRoutingSnapshotReason(rawSnapshot))
        }
        return fail('video_bound_task_routing_snapshot_invalid')
      }
    })()
    if (
      snapshot.provider !== binding.provider ||
      snapshot.providerConnectionId !== binding.accountScope ||
      !runConfigurationMatches(run, snapshot)
    ) {
      fail('video_bound_task_binding_invalid')
    }
    let runtimeBinding: MainOnlyResolvedProviderRuntimeBinding
    try {
      runtimeBinding = await this.dependencies.resolveRuntimeBinding(snapshot.modelConfigId, 'video')
    } catch (error) {
      if ((error as { code?: unknown }).code === 'model_protocol_retired') return fail('model_protocol_retired')
      return fail('video_bound_task_routing_snapshot_unavailable')
    }
    if (signal?.aborted) fail('video_bound_task_run_invalid')
    if (!runtimeBindingMatchesSnapshot(runtimeBinding, snapshot)) fail('video_bound_task_binding_invalid')
    let gatewayBinding: VideoProviderGatewayBinding
    try {
      gatewayBinding = resolveVideoV5GatewayBinding(runtimeBinding)
    } catch (error) {
      if (error instanceof VideoV5RuntimeBindingError && error.code === 'model_protocol_retired') {
        return fail('model_protocol_retired')
      }
      return fail('video_bound_task_binding_invalid')
    }
    // The same adapter can serve both an official and a third-party route.
    // Never send a previously accepted task ID across that boundary.
    if (gatewayBinding.provider !== binding.provider || gatewayBinding.accountScope !== binding.accountScope ||
        gatewayBinding.contract !== snapshot.contract) {
      fail('video_bound_task_binding_invalid')
    }
    return Object.freeze({
      binding: gatewayBinding,
      providerTaskId: binding.providerTaskId,
      model: snapshot.upstreamModel,
    })
  }
}
