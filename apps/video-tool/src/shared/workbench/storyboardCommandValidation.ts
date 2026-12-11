import type { StoryboardCommandEnvelope, StoryboardOperation, StoryboardWriteGuard } from './storyboardContracts'
import { parseStoryboardColumn, parseStoryboardDefaults, parseStoryboardDraft, parseStoryboardValue, storyboardArray, storyboardBoolean, storyboardIdentity, storyboardInteger, storyboardRecord, storyboardText, StoryboardInputError } from './storyboardValidation'

export function parseStoryboardGuard(value: unknown): StoryboardWriteGuard {
  const r = storyboardRecord(value, ['bookRevision', 'structureRevision', 'defaultsRevision', 'cells', 'rows'])
  const cells = r.cells === undefined ? undefined : storyboardArray(r.cells, item => {
    const c = storyboardRecord(item, ['cellId', 'expectedValueRevision', 'expectedDraftRevision'])
    return { cellId: storyboardIdentity(c.cellId), ...(c.expectedValueRevision === undefined ? {} : { expectedValueRevision: storyboardInteger(c.expectedValueRevision) }), ...(c.expectedDraftRevision === undefined ? {} : { expectedDraftRevision: storyboardInteger(c.expectedDraftRevision) }) }
  })
  const rows = r.rows === undefined ? undefined : storyboardArray(r.rows, item => { const c = storyboardRecord(item, ['rowId', 'expectedRevision']); return { rowId: storyboardIdentity(c.rowId), expectedRevision: storyboardInteger(c.expectedRevision) } })
  if (cells && new Set(cells.map(cell => cell.cellId)).size !== cells.length || rows && new Set(rows.map(row => row.rowId)).size !== rows.length) throw new StoryboardInputError('storyboard_input_invalid', 'Duplicate revision guards.')
  return { ...(r.bookRevision === undefined ? {} : { bookRevision: storyboardInteger(r.bookRevision) }), ...(r.structureRevision === undefined ? {} : { structureRevision: storyboardInteger(r.structureRevision) }), ...(r.defaultsRevision === undefined ? {} : { defaultsRevision: storyboardInteger(r.defaultsRevision) }), ...(cells ? { cells } : {}), ...(rows ? { rows } : {}) }
}
export function parseStoryboardOperation(value: unknown): StoryboardOperation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new StoryboardInputError('storyboard_input_invalid', 'A document command is required.')
  const kind = (value as Record<string, unknown>).kind
  switch (kind) {
    case 'setCellValue': { const r = storyboardRecord(value, ['kind', 'cellId', 'value']); return { kind, cellId: storyboardIdentity(r.cellId), value: parseStoryboardValue(r.value) } }
    case 'setCameraMotionText': { const r = storyboardRecord(value, ['kind', 'cellId', 'text']); return { kind, cellId: storyboardIdentity(r.cellId), text: storyboardText(r.text) } }
    case 'saveCellDraft': { const r = storyboardRecord(value, ['kind', 'cellId', 'draft']); return { kind, cellId: storyboardIdentity(r.cellId), draft: parseStoryboardDraft(r.draft) } }
    case 'batchSetValues': { const r = storyboardRecord(value, ['kind', 'values']); const values = storyboardArray(r.values, item => { const c = storyboardRecord(item, ['cellId', 'value']); return { cellId: storyboardIdentity(c.cellId), value: parseStoryboardValue(c.value) } }); if (new Set(values.map(item => item.cellId)).size !== values.length) throw new StoryboardInputError('storyboard_input_invalid', 'A batch cannot target the same cell twice.'); return { kind, values } }
    case 'insertRows': { const r = storyboardRecord(value, ['kind', 'count', 'afterRowId']); const count = storyboardInteger(r.count, 1000); if (!count) throw new StoryboardInputError('storyboard_input_invalid', 'At least one row is required.'); return { kind, count, ...(r.afterRowId === undefined ? {} : { afterRowId: storyboardIdentity(r.afterRowId) }) } }
    case 'copyRows': case 'moveRows': case 'deleteRows': case 'restoreRows': { const r = storyboardRecord(value, ['kind', 'rowIds']); const rowIds = storyboardArray(r.rowIds, storyboardIdentity, 10000); if (new Set(rowIds).size !== rowIds.length) throw new StoryboardInputError('storyboard_input_invalid', 'Rows must be unique.'); return { kind, rowIds } }
    case 'renameRow': { const r = storyboardRecord(value, ['kind', 'rowId', 'title', 'shotNumber']); return { kind, rowId: storyboardIdentity(r.rowId), title: storyboardText(r.title, 256), shotNumber: storyboardText(r.shotNumber, 64) } }
    case 'insertColumn': { const r = storyboardRecord(value, ['kind', 'column']); return { kind, column: parseStoryboardColumn(r.column) } }
    case 'updateColumn': { const r = storyboardRecord(value, ['kind', 'columnId', 'column', 'preserveIncompatible']); return { kind, columnId: storyboardIdentity(r.columnId), column: parseStoryboardColumn(r.column), preserveIncompatible: storyboardBoolean(r.preserveIncompatible) } }
    case 'deleteColumn': case 'restoreColumn': { const r = storyboardRecord(value, ['kind', 'columnId']); return { kind, columnId: storyboardIdentity(r.columnId) } }
    case 'setColumnGenerationDefaults': { const r = storyboardRecord(value, ['kind', 'columnId', 'draft']); const draft = parseStoryboardDraft(r.draft); if (draft.contextSelections.length || draft.mediaSelections.length || draft.references?.length) throw new StoryboardInputError('storyboard_input_invalid', 'Column defaults cannot bind another row’s cell or media slot.'); return { kind, columnId: storyboardIdentity(r.columnId), draft } }
    case 'setDefaults': { const r = storyboardRecord(value, ['kind', 'defaults', 'globalContext']); return { kind, defaults: parseStoryboardDefaults(r.defaults), globalContext: storyboardText(r.globalContext) } }
    case 'renameBook': { const r = storyboardRecord(value, ['kind', 'title']); return { kind, title: storyboardText(r.title, 256) } }
    case 'adoptCellVersion': { const r = storyboardRecord(value, ['kind', 'cellId', 'versionId', 'slotId']); return { kind, cellId: storyboardIdentity(r.cellId), versionId: storyboardIdentity(r.versionId), ...(r.slotId === undefined ? {} : { slotId: storyboardIdentity(r.slotId) }) } }
    default: throw new StoryboardInputError('storyboard_input_invalid', 'Unsupported document command.')
  }
}
export function parseStoryboardCommand(value: unknown): StoryboardCommandEnvelope {
  const r = storyboardRecord(value, ['commandId', 'clientId', 'bookId', 'guard', 'operation'])
  const operation = parseStoryboardOperation(r.operation), guard = parseStoryboardGuard(r.guard)
  const targets = operation.kind === 'batchSetValues' ? operation.values.map(item => item.cellId) : operation.kind === 'setCellValue' || operation.kind === 'setCameraMotionText' || operation.kind === 'adoptCellVersion' || operation.kind === 'saveCellDraft' ? [operation.cellId] : []
  for (const cellId of targets) {
    const c = guard.cells?.find(item => item.cellId === cellId)
    if (operation.kind === 'saveCellDraft' ? c?.expectedDraftRevision === undefined : c?.expectedValueRevision === undefined) throw new StoryboardInputError('storyboard_revision_conflict', 'Every edited cell requires its expected revision.')
  }
  if (['insertRows', 'copyRows', 'moveRows', 'deleteRows', 'restoreRows', 'insertColumn', 'updateColumn', 'deleteColumn', 'restoreColumn'].includes(operation.kind) && guard.structureRevision === undefined) throw new StoryboardInputError('storyboard_revision_conflict', 'Structural changes require the expected structure revision.')
  if (operation.kind === 'renameBook' && guard.bookRevision === undefined) throw new StoryboardInputError('storyboard_revision_conflict', 'Title changes require the expected document revision.')
  if ((operation.kind === 'setDefaults' || operation.kind === 'setColumnGenerationDefaults') && guard.defaultsRevision === undefined) throw new StoryboardInputError('storyboard_revision_conflict', 'Default changes require the expected defaults revision.')
  if (operation.kind === 'renameRow' && !guard.rows?.some(row => row.rowId === operation.rowId)) throw new StoryboardInputError('storyboard_revision_conflict', 'Row changes require the expected row revision.')
  return { commandId: storyboardIdentity(r.commandId), clientId: storyboardIdentity(r.clientId), bookId: storyboardIdentity(r.bookId), guard, operation }
}
