import type { AppliedCanvasCommandRecord } from './workflowCommandTypes'
import { sanitizeCanvasNodeIdentityAssignments } from './canvasNodeIdentityRemap'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isIdentifier = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

const exactKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const keys = Object.keys(value)
  return (
    keys.length >= expected.length &&
    keys.length <= expected.length + optional.length &&
    expected.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => expected.includes(key) || optional.includes(key))
  )
}

export const sanitizeAppliedCanvasCommands = (
  value: unknown,
  limits: Readonly<{ maxNodes: number; maxEdges: number }>,
): AppliedCanvasCommandRecord[] | undefined => {
  if (!Array.isArray(value) || value.length > 256) return undefined
  const commandIds = new Set<string>()
  const records: AppliedCanvasCommandRecord[] = []
  for (const candidate of value) {
    const nodeIdentityAssignments =
      isRecord(candidate) && Object.hasOwn(candidate, 'nodeIdentityAssignments')
        ? sanitizeCanvasNodeIdentityAssignments(candidate.nodeIdentityAssignments, limits.maxNodes)
        : undefined
    if (
      !isRecord(candidate) ||
      !exactKeys(
        candidate,
        ['commandId', 'graphRevision', 'changedNodeIds', 'changedEdgeIds', 'appliedAt'],
        ['nodeIdentityAssignments', 'payloadFingerprint'],
      ) ||
      (candidate.payloadFingerprint !== undefined &&
        (typeof candidate.payloadFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.payloadFingerprint))) ||
      !isIdentifier(candidate.commandId, 128) ||
      commandIds.has(candidate.commandId) ||
      !Number.isSafeInteger(candidate.graphRevision) ||
      (candidate.graphRevision as number) < 1 ||
      !Array.isArray(candidate.changedNodeIds) ||
      !Array.isArray(candidate.changedEdgeIds) ||
      candidate.changedNodeIds.length > limits.maxNodes ||
      candidate.changedEdgeIds.length > limits.maxEdges ||
      !candidate.changedNodeIds.every((id) => isIdentifier(id, 256)) ||
      !candidate.changedEdgeIds.every((id) => isIdentifier(id, 256)) ||
      (Object.hasOwn(candidate, 'nodeIdentityAssignments') && !nodeIdentityAssignments) ||
      !isIdentifier(candidate.appliedAt, 128)
    ) {
      return undefined
    }
    commandIds.add(candidate.commandId)
    records.push({
      commandId: candidate.commandId,
      ...(typeof candidate.payloadFingerprint === 'string' ? { payloadFingerprint: candidate.payloadFingerprint } : {}),
      graphRevision: candidate.graphRevision as number,
      changedNodeIds: [...candidate.changedNodeIds],
      changedEdgeIds: [...candidate.changedEdgeIds],
      ...(nodeIdentityAssignments ? { nodeIdentityAssignments } : {}),
      appliedAt: candidate.appliedAt,
    })
  }
  return records
}
