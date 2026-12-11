import type { WorkflowImportedResultRef, WorkflowImportedSelection } from '@hoodmagic/video-core'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from './libraryValidation'

export type ImportedResultMedia = 'text' | 'image' | 'video' | 'audio'
export type ImportedResultContent = Readonly<
  | { kind: 'managed'; contentId: string; sha256: string; mimeType: string; sizeBytes: number; assetId?: string; width?: number; height?: number; durationMs?: number }
  | { kind: 'missing'; dependencyId: string; label: string }
>
export type ImportedResultOutput = Readonly<{ id: string; index: number; role: string; mediaKind: ImportedResultMedia; name: string; content: ImportedResultContent }>
export type ImportedResultSnapshot = Readonly<{
  id: string; workflowId: string; workspaceItemId: string; sourceNodeId: string
  mediaKind: ImportedResultMedia; name: string; outputs: readonly ImportedResultOutput[]
  selectedOutputId?: string
  /** A typed source edge into the portable scene closure, not a mutable active scene. */
  directorExportId?: string
  sourceSummary: Readonly<{ label: string; createdAt?: string; modelLabel?: string }>
  createdAt: string
}>
export type ImportedResultPreview = Readonly<{
  reference: WorkflowImportedResultRef; name: string; mediaKind: ImportedResultMedia
  availability: 'available' | 'missing'; sourceLabel: string; text?: string; mediaUrl?: string
  mimeType?: string; sizeBytes?: number; width?: number; height?: number; durationMs?: number
}>
export type ImportedResultSummary = Omit<ImportedResultSnapshot, 'outputs'> & Readonly<{ outputs: readonly Omit<ImportedResultOutput, 'content'>[] }>
export type ImportedResultsApi = Readonly<{
  listImportedCanvasResults(workflowId: string): Promise<readonly ImportedResultSummary[]>
  previewImportedCanvasResult(workflowId: string, reference: WorkflowImportedResultRef): Promise<ImportedResultPreview>
  exportImportedCanvasResult(workflowId: string, reference: WorkflowImportedResultRef): Promise<{ cancelled: boolean }>
  selectImportedCanvasResult(request: { operationId: string; workflowId: string; nodeId: string; expectedRevision: number; selection: WorkflowImportedSelection | null }): Promise<import('@hoodmagic/video-core').WorkflowDocument>
}>

const exact = (value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void => {
  if (!required.every((key) => Object.hasOwn(value, key)) || Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))) throw new WorkbenchInputError('invalid_imported_snapshot', 'An imported result contains missing or unsupported fields.')
}
const record = (value: unknown): Record<string, unknown> => { if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_imported_snapshot', 'An imported result must be a record.'); return value }
const media = (value: unknown): ImportedResultMedia => { if (!['text', 'image', 'video', 'audio'].includes(String(value))) throw new WorkbenchInputError('invalid_imported_media', 'The imported result has an unsupported media kind.'); return value as ImportedResultMedia }
const timestamp = (value: unknown): string => { if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) throw new WorkbenchInputError('invalid_imported_timestamp', 'The imported result timestamp is invalid.'); return value }
const positive = (value: unknown): number => { const result = libraryRevision(value); if (result < 1) throw new WorkbenchInputError('invalid_imported_metadata', 'The imported media dimension must be positive.'); return result }
export function parseImportedResultContent(value: unknown): ImportedResultContent {
  const input = record(value)
  if (input.kind === 'missing') { exact(input, ['kind', 'dependencyId', 'label']); return { kind: 'missing', dependencyId: libraryIdentity(input.dependencyId), label: libraryName(input.label) } }
  exact(input, ['kind', 'contentId', 'sha256', 'mimeType', 'sizeBytes'], ['assetId', 'width', 'height', 'durationMs'])
  if (input.kind !== 'managed' || typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(input.sha256) || typeof input.contentId !== 'string' || !new RegExp(`^${input.sha256}\\.[a-z0-9]{1,12}$`, 'u').test(input.contentId) || typeof input.mimeType !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu.test(input.mimeType)) throw new WorkbenchInputError('invalid_imported_content', 'The imported result content identity is invalid.')
  const sizeBytes = libraryRevision(input.sizeBytes)
  if (sizeBytes > 2 * 1024 ** 3) throw new WorkbenchInputError('imported_content_limit', 'An imported original exceeds the supported file-size limit.')
  return { kind: 'managed', contentId: input.contentId, sha256: input.sha256, mimeType: input.mimeType, sizeBytes,
    ...(input.assetId === undefined ? {} : { assetId: libraryIdentity(input.assetId) }),
    ...(input.width === undefined ? {} : { width: positive(input.width) }), ...(input.height === undefined ? {} : { height: positive(input.height) }),
    ...(input.durationMs === undefined ? {} : { durationMs: libraryRevision(input.durationMs) }),
  }
}
export function parseImportedResultSnapshot(value: unknown): ImportedResultSnapshot {
  const input = record(value)
  exact(input, ['id', 'workflowId', 'workspaceItemId', 'sourceNodeId', 'mediaKind', 'name', 'outputs', 'sourceSummary', 'createdAt'], ['selectedOutputId', 'directorExportId'])
  if (!Array.isArray(input.outputs) || input.outputs.length < 1 || input.outputs.length > 500) throw new WorkbenchInputError('invalid_imported_outputs', 'Choose between 1 and 500 outputs per imported snapshot.')
  const ids = new Set<string>(), positions = new Set<number>()
  const outputs = input.outputs.map((value): ImportedResultOutput => {
    const output = record(value); exact(output, ['id', 'index', 'role', 'mediaKind', 'name', 'content'])
    const id = libraryIdentity(output.id), index = libraryRevision(output.index)
    if (ids.has(id) || positions.has(index)) throw new WorkbenchInputError('duplicate_imported_output', 'The imported snapshot has a duplicate output identity or index.')
    ids.add(id); positions.add(index)
    return { id, index, role: libraryName(output.role), mediaKind: media(output.mediaKind), name: libraryName(output.name), content: parseImportedResultContent(output.content) }
  })
  const summary = record(input.sourceSummary); exact(summary, ['label'], ['createdAt', 'modelLabel'])
  const selectedOutputId = input.selectedOutputId === undefined ? undefined : libraryIdentity(input.selectedOutputId)
  if (selectedOutputId && !ids.has(selectedOutputId)) throw new WorkbenchInputError('imported_selection_missing', 'The selected imported output is missing from its snapshot.')
  return { id: libraryIdentity(input.id), workflowId: libraryIdentity(input.workflowId), workspaceItemId: libraryIdentity(input.workspaceItemId), sourceNodeId: libraryIdentity(input.sourceNodeId), mediaKind: media(input.mediaKind), name: libraryName(input.name), outputs,
    ...(selectedOutputId ? { selectedOutputId } : {}),
    ...(input.directorExportId === undefined ? {} : { directorExportId: libraryIdentity(input.directorExportId) }), sourceSummary: { label: libraryName(summary.label), ...(summary.createdAt === undefined ? {} : { createdAt: timestamp(summary.createdAt) }), ...(summary.modelLabel === undefined ? {} : { modelLabel: libraryName(summary.modelLabel) }) }, createdAt: timestamp(input.createdAt),
  }
}
