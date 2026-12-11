/** Review is separate from authority. Automatic execution retains every Main
 * permission, CAS, human-decision and unknown-effect check. */
export type CreativeReviewPolicy = 'automatic' | 'manual'

/** A safe Main projection. Tool arguments, runtime payloads and credentials
 * are deliberately absent; approval applies only to this fixed invocation. */
export type CreativeToolApproval = Readonly<{
  id: string
  revision: number
  projectId: string
  sessionId: string
  workItemId?: string
  turnId?: string
  toolName: string
  summary: Readonly<{ zh: string; en: string }>
  status: 'pending' | 'approved' | 'rejected' | 'interrupted'
  createdAt: string
  updatedAt: string
  resolvedAt?: string
}>

export type CreativeToolApprovalResolution = Readonly<{
  operationId: string
  projectId: string
  sessionId: string
  approvalId: string
  expectedRevision: number
  decision: 'approve' | 'reject'
}>
