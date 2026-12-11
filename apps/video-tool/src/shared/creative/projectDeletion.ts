/** Explicit human action; this request is deliberately absent from Agent tools. */
export type CreativeProjectDeletionRequest = Readonly<{
  operationId: string
  projectId: string
  expectedProjectRevision: number
  impactFingerprint: string
  confirmation: 'PERMANENTLY_DELETE_PROJECT'
}>

export type CreativeProjectDeletionBlocker = Readonly<{
  code: string
  kind: string
  id: string
  detail: string
}>
export type CreativeProjectDeletionCounts = Readonly<{
  workspaces: number
  sessions: number
  documents: number
  workItems: number
  links: number
  operations: number
  leases: number
  settings: number
  events: number
  receipts: number
  revokedExtensionScopes: number
  continuations?: number
  observations?: number
}>
export type CreativeProjectDeletionImpact = Readonly<{
  projectId: string
  title: string
  projectRevision: number
  impactFingerprint: string
  canDelete: boolean
  counts: CreativeProjectDeletionCounts
  detachedTasks: readonly Readonly<{ taskId: string; workspaceItemId: string; kind: string; revision: number }>[]
  retainedObjects: readonly Readonly<{ kind: string; id: string; parentId?: string; relation: string }>[]
  blockers: readonly CreativeProjectDeletionBlocker[]
}>
/** Tombstone contains identities and counts, never deleted messages, paths or briefs. */
export type CreativeProjectDeletionReceipt = Readonly<{
  operationId: string
  projectId: string
  deleted: true
  deletedAt: string
  projectRevision: number
  impactFingerprint: string
  counts: CreativeProjectDeletionCounts
  detachedTaskIds: readonly string[]
  retainedObjectIds: readonly string[]
}>
