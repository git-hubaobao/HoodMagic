import type { CanvasNodeIdentityAssignment } from './canvasNodeIdentityAssignment'

export type AppliedCanvasCommandRecord = Readonly<{
  commandId: string
  payloadFingerprint?: string
  graphRevision: number
  changedNodeIds: string[]
  changedEdgeIds: string[]
  /** Absent only in pre-identity-assignment V1 journal entries. */
  nodeIdentityAssignments?: CanvasNodeIdentityAssignment[]
  appliedAt: string
}>
