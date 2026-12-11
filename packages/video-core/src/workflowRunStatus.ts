import type { WorkflowNodeRunStatus } from './shared/types/workflow'

export const workflowNodeRunStatuses = new Set<WorkflowNodeRunStatus>([
  'preparing',
  'submitting',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
  'unknown',
])
