import type { GenerationRunStatus } from '@hoodmagic/generation-core'

const terminal = new Set<GenerationRunStatus>(['cancelled', 'failed', 'interrupted', 'succeeded'])

/** Views are ordered newest first; a historical failure must not override a later success. */
export const audioRunControls = (statuses: readonly GenerationRunStatus[]) => {
  const unknown = statuses.includes('submission_unknown')
  const active = statuses.some((status) => !terminal.has(status) && status !== 'submission_unknown')
  return {
    active,
    unknown,
    retryable: !active && !unknown && (statuses[0] === 'failed' || statuses[0] === 'cancelled'),
  }
}
