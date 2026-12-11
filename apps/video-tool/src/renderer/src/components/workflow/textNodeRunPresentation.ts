const activeStatuses = new Set([
  'accepted',
  'preparing',
  'prepared',
  'submitting',
  'submitted',
  'queued',
  'running',
  'finalizing',
])

type TextRunFact = string | Readonly<{ status: string; execution?: Readonly<{ localActive: boolean; canCancel: boolean; canRecoverLocal: boolean; canQueryProvider: boolean }> }>

/** Historical uncertainty does not keep a local transport or prevent a new command. */
export function textNodeRunPresentation(runs: readonly TextRunFact[], fallbackRunning = false) {
  const statuses = runs.map(run => typeof run === 'string' ? run : run.status)
  const active = runs.length ? runs.some(run => typeof run === 'string'
    ? activeStatuses.has(run)
    : run.execution?.localActive ?? activeStatuses.has(run.status)) : fallbackRunning
  return {
    active,
    canCancel: runs.length ? runs.some(run => typeof run === 'string'
      ? activeStatuses.has(run)
      : run.execution?.canCancel ?? activeStatuses.has(run.status)) : fallbackRunning,
    submissionUnknown: statuses.includes('submission_unknown'),
    expired: statuses.includes('expired'),
  }
}

export const textSubmissionUnknownLabel = (language: 'zh' | 'en') =>
  language === 'zh' ? '提交结果待确认' : 'Submission awaiting confirmation'
