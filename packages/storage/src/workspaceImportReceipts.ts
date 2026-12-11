import { createPrimaryWorkflow } from '@hoodmagic/video-core'

/** Committed with the visible workspace index. Retained even when that project is later deleted. */
export type WorkspaceImportReceipt = Readonly<{
  kind?: 'merge'; operationId: string; workspaceItemId: string; workflowId: string; publishedAt: string; workflowOwnerId?: string
}>
export class InvalidWorkspaceImportReceiptsError extends Error {
  constructor() { super('The workspace import receipts are damaged. Existing workspace data must not be replaced.'); this.name = 'InvalidWorkspaceImportReceiptsError' }
}
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f]/u.test(value)

/** Never drop a malformed receipt and accidentally make an old import eligible for republication. */
export function parseWorkspaceImportReceipts(value: unknown): WorkspaceImportReceipt[] {
  if (!Array.isArray(value) || value.length > 100_000) throw new InvalidWorkspaceImportReceiptsError()
  const operations = new Set<string>(), projects = new Set<string>()
  return value.map((raw): WorkspaceImportReceipt => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length < 4 || Object.keys(raw).length > 6) throw new InvalidWorkspaceImportReceiptsError()
    const record = raw as Record<string, unknown>
    if (Object.keys(record).some(key => !['operationId', 'workspaceItemId', 'workflowId', 'publishedAt', 'kind', 'workflowOwnerId'].includes(key)) || !identity(record.operationId) || !identity(record.workspaceItemId) || !identity(record.workflowId) || (record.workflowOwnerId !== undefined && (record.kind !== 'merge' || !identity(record.workflowOwnerId))) || record.workflowId !== createPrimaryWorkflow(typeof record.workflowOwnerId === 'string' ? record.workflowOwnerId : record.workspaceItemId).id || typeof record.publishedAt !== 'string' || !Number.isFinite(Date.parse(record.publishedAt)) || operations.has(record.operationId) || (record.kind !== undefined && record.kind !== 'merge') || (record.kind !== 'merge' && projects.has(record.workspaceItemId))) throw new InvalidWorkspaceImportReceiptsError()
    operations.add(record.operationId); if (record.kind !== 'merge') projects.add(record.workspaceItemId)
    return { ...(record.kind === 'merge' ? { kind: 'merge' as const } : {}), ...(typeof record.workflowOwnerId === 'string' ? { workflowOwnerId: record.workflowOwnerId } : {}), operationId: record.operationId, workspaceItemId: record.workspaceItemId, workflowId: record.workflowId, publishedAt: record.publishedAt }
  })
}
