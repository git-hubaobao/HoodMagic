/** Explicit human action on the existing Creative bridge. Not an Agent tool. */
export type CreativeSessionDeletionRequest = Readonly<{
  operationId: string
  projectId: string
  sessionId: string
  expectedSessionRevision: number
  impactFingerprint: string
  confirmation: 'PERMANENTLY_DELETE_SESSION'
}>

export type CreativeSessionDeletionBlocker = Readonly<{ code: string; message: string }>
export type CreativeSessionDeletionCounts = Readonly<{
  messages: number
  drafts: number
  workItems: number
  operations: number
  queuedInputs: number
  events: number
  receipts: number
  documents: number
  leases: number
  continuations: number
  observations: number
  detachedTasks: number
  runtimeProfiles: number
}>
export type CreativeSessionDeletionImpact = Readonly<{
  projectId: string
  sessionId: string
  sessionTitle: string
  sessionRevision: number
  impactFingerprint: string
  canDelete: boolean
  counts: CreativeSessionDeletionCounts
  blockers: readonly CreativeSessionDeletionBlocker[]
  retainedObjects: readonly Readonly<{ kind: string; id: string }>[]
}>
/** Minimal replay tombstone; never includes transcript, draft, paths or task content. */
export type CreativeSessionDeletionReceipt = Readonly<{
  operationId: string
  projectId: string
  sessionId: string
  deleted: true
  deletedAt: string
  counts: CreativeSessionDeletionCounts
}>
