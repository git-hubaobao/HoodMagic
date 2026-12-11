import { resolveVideoDurationPolicyForInput, type VideoModelInputRules } from '@hoodmagic/video-core'
import type { VideoDurationCapabilities } from './VideoDurationPicker'

export function videoInputSeconds(metadata: unknown): number | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined
  const facts = metadata as { durationSeconds?: unknown; durationMs?: unknown; mediaFactsState?: unknown }
  if (facts.mediaFactsState === 'failed' || facts.mediaFactsState === 'missing') return undefined
  const value = facts.durationSeconds ?? (typeof facts.durationMs === 'number' ? facts.durationMs / 1000 : undefined)
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Apply Main's safe per-operation policy to measured inputs, never to display names. */
export function projectVideoDurationCapabilities<T extends VideoDurationCapabilities & { inputRules?: VideoModelInputRules }>(
  capabilities: T, operation: string, inputDurations: readonly (number | undefined)[],
): T {
  const policy = operation === 'edit' || operation === 'extend'
    ? capabilities.inputRules?.operationDurationPolicy?.[operation]
    : operation === 'reference' && capabilities.durationMin !== undefined && capabilities.durationMax !== undefined
      ? { min: capabilities.durationMin, max: capabilities.durationMax, supportsAuto: capabilities.allowSmartDuration === true, ...(capabilities.inputRules?.inputOutputBudgetSeconds !== undefined ? { inputOutputBudgetSeconds: capabilities.inputRules.inputOutputBudgetSeconds } : {}) }
      : undefined
  if (!policy) return capabilities
  if (policy.inputOutputBudgetSeconds !== undefined && inputDurations.some(value => value === undefined || !Number.isFinite(value) || value <= 0))
    return { ...capabilities, inputFactsReady: false }
  const resolved = resolveVideoDurationPolicyForInput(policy, inputDurations.reduce<number>((sum, value) => sum + (value ?? 0), 0))
  return { ...capabilities, inputFactsReady: true, durationMin: resolved.min, durationMax: resolved.max, allowSmartDuration: resolved.supportsAuto }
}
