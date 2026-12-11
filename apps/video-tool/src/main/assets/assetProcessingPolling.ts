export type AssetProcessingStatus = 'processing' | 'active' | 'failed'

export type AssetProcessingPollingPolicy = {
  initialDelayMs: number
  maxDelayMs: number
  multiplier: number
  jitterRatio: number
  maxElapsedMs: number
}

export type AssetProcessingPollState = {
  startedAt: number
  attempts: number
  nextPollAt: number
  terminalStatus?: Exclude<AssetProcessingStatus, 'processing'>
}

export type AssetProcessingPollPlan =
  | {
      kind: 'poll'
      delayMs: number
      manual: boolean
    }
  | {
      kind: 'terminal'
      status: Exclude<AssetProcessingStatus, 'processing'>
    }
  | {
      kind: 'timed_out'
      elapsedMs: number
    }

export const DEFAULT_ASSET_PROCESSING_POLLING_POLICY: AssetProcessingPollingPolicy = {
  initialDelayMs: 1_000,
  maxDelayMs: 30_000,
  multiplier: 2,
  jitterRatio: 0.2,
  maxElapsedMs: 10 * 60_000,
}

const requireNonNegativeFinite = (value: number, field: string): number => {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${field} must be a non-negative finite number.`)
  }
  return value
}

const normalizePolicy = (policy: AssetProcessingPollingPolicy): AssetProcessingPollingPolicy => {
  const initialDelayMs = requireNonNegativeFinite(policy.initialDelayMs, 'Initial polling delay')
  const maxDelayMs = requireNonNegativeFinite(policy.maxDelayMs, 'Maximum polling delay')
  const maxElapsedMs = requireNonNegativeFinite(policy.maxElapsedMs, 'Maximum polling duration')
  if (maxDelayMs < initialDelayMs) {
    throw new TypeError('Maximum polling delay must not be less than the initial delay.')
  }
  if (maxElapsedMs <= 0) {
    throw new TypeError('Maximum polling duration must be greater than zero.')
  }
  if (!Number.isFinite(policy.multiplier) || policy.multiplier < 1) {
    throw new TypeError('Polling multiplier must be at least one.')
  }
  if (!Number.isFinite(policy.jitterRatio) || policy.jitterRatio < 0 || policy.jitterRatio > 1) {
    throw new TypeError('Polling jitter ratio must be between zero and one.')
  }
  return {
    initialDelayMs,
    maxDelayMs,
    multiplier: policy.multiplier,
    jitterRatio: policy.jitterRatio,
    maxElapsedMs,
  }
}

const validateState = (state: AssetProcessingPollState): void => {
  requireNonNegativeFinite(state.startedAt, 'Polling start time')
  requireNonNegativeFinite(state.nextPollAt, 'Next polling time')
  if (!Number.isSafeInteger(state.attempts) || state.attempts < 0) {
    throw new TypeError('Polling attempts must be a non-negative safe integer.')
  }
  if (state.nextPollAt < state.startedAt) {
    throw new TypeError('Next polling time must not precede the start time.')
  }
  if (state.terminalStatus !== undefined && state.terminalStatus !== 'active' && state.terminalStatus !== 'failed') {
    throw new TypeError('Polling terminal status must be active or failed.')
  }
}

export const createAssetProcessingPollState = (now: number): AssetProcessingPollState => ({
  startedAt: requireNonNegativeFinite(now, 'Polling start time'),
  attempts: 0,
  nextPollAt: now,
})

export const recordAssetProcessingPoll = (
  state: AssetProcessingPollState,
  status: AssetProcessingStatus,
  now: number,
  options: {
    policy?: AssetProcessingPollingPolicy
    random?: () => number
  } = {},
): AssetProcessingPollState => {
  const policy = normalizePolicy(options.policy ?? DEFAULT_ASSET_PROCESSING_POLLING_POLICY)
  validateState(state)
  const currentTime = requireNonNegativeFinite(now, 'Polling record time')
  if (currentTime < state.startedAt) {
    throw new TypeError('Polling record time must not precede the start time.')
  }
  if (state.terminalStatus) return state
  if (status !== 'processing') {
    return {
      ...state,
      terminalStatus: status,
      nextPollAt: currentTime,
    }
  }

  const baseDelay = Math.min(policy.maxDelayMs, policy.initialDelayMs * policy.multiplier ** state.attempts)
  const random = options.random?.() ?? Math.random()
  if (!Number.isFinite(random) || random < 0 || random > 1) {
    throw new TypeError('Polling random source must return a number between zero and one.')
  }
  const jitter = baseDelay * policy.jitterRatio * (random * 2 - 1)
  const delayMs = Math.min(policy.maxDelayMs, Math.max(0, Math.round(baseDelay + jitter)))
  return {
    startedAt: state.startedAt,
    attempts: state.attempts + 1,
    nextPollAt: currentTime + delayMs,
  }
}

export const planAssetProcessingPoll = (
  state: AssetProcessingPollState,
  now: number,
  options: {
    manualRefresh?: boolean
    policy?: AssetProcessingPollingPolicy
  } = {},
): AssetProcessingPollPlan => {
  const policy = normalizePolicy(options.policy ?? DEFAULT_ASSET_PROCESSING_POLLING_POLICY)
  validateState(state)
  const currentTime = requireNonNegativeFinite(now, 'Polling plan time')
  if (currentTime < state.startedAt) {
    throw new TypeError('Polling plan time must not precede the start time.')
  }
  if (state.terminalStatus) {
    return { kind: 'terminal', status: state.terminalStatus }
  }
  const elapsedMs = currentTime - state.startedAt
  if (elapsedMs >= policy.maxElapsedMs) {
    return { kind: 'timed_out', elapsedMs }
  }
  return {
    kind: 'poll',
    delayMs: options.manualRefresh
      ? 0
      : Math.min(Math.max(0, state.nextPollAt - currentTime), policy.maxElapsedMs - elapsedMs),
    manual: options.manualRefresh === true,
  }
}
