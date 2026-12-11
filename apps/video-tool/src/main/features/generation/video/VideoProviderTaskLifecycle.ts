import type { GenerationRun } from '@hoodmagic/generation-core'

import type { VideoProviderGatewayError } from './VideoProviderGateway'

/** Upper bound for a bound Seedance task, including queue and generation time. */
export const VIDEO_PROVIDER_TASK_LIFETIME_MS = 15 * 60_000

const transientReconcileErrorCodes = new Set<VideoProviderGatewayError['code']>([
  'video_provider_contract_invalid',
  'video_provider_output_missing',
  'video_provider_reconcile_failed',
])

const isDefinitiveClientFailure = (error: VideoProviderGatewayError): boolean =>
  error.status !== undefined &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 404 &&
  error.status !== 408 &&
  error.status !== 429

const providerLifecycleStartedAt = (run: GenerationRun, owner: GenerationRun): string | undefined =>
  run.submittedBy === 'recovery' ? run.acceptedAt : owner.providerBinding?.boundAt

export const isWithinProviderTaskLifetime = (
  run: GenerationRun,
  owner: GenerationRun,
  observedAt: string,
  lifetimeMs: number,
): boolean => {
  const startedAt = providerLifecycleStartedAt(run, owner)
  if (!startedAt) return false
  const boundTimestamp = Date.parse(startedAt)
  const observedTimestamp = Date.parse(observedAt)
  if (!Number.isFinite(boundTimestamp) || !Number.isFinite(observedTimestamp)) return false
  const bindingAgeMs = observedTimestamp - boundTimestamp
  return bindingAgeMs >= 0 && bindingAgeMs <= lifetimeMs
}

export const isTransientReconcileFailure = (error: VideoProviderGatewayError): boolean =>
  !isDefinitiveClientFailure(error) && (error.retryable || transientReconcileErrorCodes.has(error.code))
