export type MediaKind = 'audio' | 'image' | 'text' | 'video'
export type SubmittedBy = 'recovery' | 'retry' | 'user'

export type GenerationRunStatus =
  | 'accepted'
  | 'preparing'
  | 'prepared'
  | 'submitting'
  | 'submission_unknown'
  | 'queued'
  | 'running'
  | 'finalizing'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'interrupted'

export type ProviderBinding = Readonly<{
  provider: string
  accountScope: string
  providerTaskId: string
  boundAt: string
}>
