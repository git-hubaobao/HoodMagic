import type { GenerationRun } from '@hoodmagic/generation-core'

export type GenerationRetentionPolicy = Readonly<{
  eventReplayDays: number | null
  terminalRunDays: number | null
  maxEventsPerPass: number
}>

export type UpdateGenerationRetentionPolicyInput = GenerationRetentionPolicy

export type PlanGenerationEventCompactionInput = Readonly<{
  plannedAt: string
  workflowId?: string
}>

export type ExecuteGenerationEventCompactionInput = Readonly<{
  executedAt: string
  workflowId?: string
}>

export type GenerationEventCompactionWorkflowPlan = Readonly<{
  workflowId: string
  replayFloor: number
  watermark: number
  cutoff: string | null
  compactThroughSequence: number | null
  selectedEventCount: number
  archiveEventCount: number
  discardedEventCount: number
  eventIds: readonly string[]
}>

export type GenerationEventCompactionPlan = Readonly<{
  format: 'hoodmagic-generation-event-compaction-plan-v1'
  plannedAt: string
  policy: GenerationRetentionPolicy
  selectedEventCount: number
  archiveEventCount: number
  discardedEventCount: number
  workflows: readonly GenerationEventCompactionWorkflowPlan[]
}>

export type GenerationEventCompactionWorkflowEvidence = Readonly<{
  workflowId: string
  previousReplayFloor: number
  replayFloor: number
  watermark: number
  deletedEventCount: number
  archiveEventCount: number
  discardedEventCount: number
  archivedEventIds: readonly string[]
}>

export type GenerationEventCompactionEvidence = Readonly<{
  format: 'hoodmagic-generation-event-compaction-evidence-v1'
  executedAt: string
  policy: GenerationRetentionPolicy
  selectedEventCount: number
  deletedEventCount: number
  archiveEventCount: number
  discardedEventCount: number
  workflows: readonly GenerationEventCompactionWorkflowEvidence[]
}>

export type PlanGenerationRunRetentionInput = Readonly<{
  plannedAt: string
  workflowId?: string
}>

export type GenerationRunRetentionProtectionReason =
  | 'active_lease'
  | 'artifacts'
  | 'command_claim'
  | 'incomplete_materialization'
  | 'provider_binding'
  | 'result_transfer'
  | 'selection'
  | 'succeeded'

export type GenerationRunRetentionEntry = Readonly<{
  workflowId: string
  runId: string
  status: GenerationRun['status']
  completedAt: string
  action: 'report_only'
  protectionReasons: readonly GenerationRunRetentionProtectionReason[]
}>

export type GenerationRunRetentionPlan = Readonly<{
  format: 'hoodmagic-generation-run-retention-plan-v1'
  plannedAt: string
  cutoff: string | null
  policy: GenerationRetentionPolicy
  candidateCount: number
  protectedRunCount: number
  wouldDeleteCount: 0
  runs: readonly GenerationRunRetentionEntry[]
}>
