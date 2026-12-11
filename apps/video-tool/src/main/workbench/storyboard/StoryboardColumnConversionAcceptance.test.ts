import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { dispatchWorkbench } from '../SqliteWorkbenchDispatcher'
import type { WorkbenchStoreCalls, WorkbenchStoreMethod } from '../WorkbenchStoreContracts'
import type { StoryboardColumnDefinition, StoryboardCommandEnvelope } from '../../../shared/workbench/storyboardContracts'

const databases: DatabaseSync[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })
function fixture() {
  const db = new DatabaseSync(':memory:'); databases.push(db); db.exec('PRAGMA foreign_keys=ON')
  migrateGenerationDatabaseLifecycle(db, createGenerationDatabaseMigrationPlan({
    applicationId: GENERATION_DATABASE_APPLICATION_ID, initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
    initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL, version: 19,
  }), '2026-10-16T00:00:00Z')
  const call = <K extends WorkbenchStoreMethod>(type: K, input: WorkbenchStoreCalls[K]['input']): WorkbenchStoreCalls[K]['result'] => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = dispatchWorkbench(db, () => '2026-10-16T00:00:00Z', { type, input } as never)
      db.exec('COMMIT'); return value as WorkbenchStoreCalls[K]['result']
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const initial = call('createStoryboardBook', { commandId: 'create', title: 'Conversion fixture' })
  const bookId = initial.book.bookId, column = initial.columns.find((c) => c.kind === 'text')!
  const cell = initial.cells.find((c) => c.columnId === column.columnId)!
  const address = { bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
  const current = () => call('getStoryboardBook', { bookId })
  const apply = (commandId: string, operation: StoryboardCommandEnvelope['operation'], guard: StoryboardCommandEnvelope['guard']) =>
    call('applyStoryboardCommand', { commandId, clientId: 'conversion-acceptance', bookId, operation, guard })
  apply('adopt-text', { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'https://not-an-image.example/保留正文' } }, { cells: [{ cellId: cell.cellId, expectedValueRevision: 0 }] })
  return { db, call, bookId, column, cell, address, current, apply }
}
describe('SB04/SB06 column semantics and recoverable content', () => {
  it('rejects incompatible conversion atomically until preservation is explicitly selected', () => {
    const f = fixture(), before = f.current()
    const image: StoryboardColumnDefinition = { title: 'Image', kind: 'image', binding: { kind: 'reference', role: 'reference_image', semanticOrder: 0 }, options: [] }
    expect(() => f.apply('blocked-conversion', { kind: 'updateColumn', columnId: f.column.columnId, column: image, preserveIncompatible: false }, { structureRevision: before.book.structureRevision }))
      .toThrowError(expect.objectContaining({ code: 'storyboard_conversion_required' }))
    expect(f.current()).toEqual(before)
    const oldVersions = f.call('listStoryboardCellVersions', f.address)
    const receipt = f.apply('convert', { kind: 'updateColumn', columnId: f.column.columnId, column: image, preserveIncompatible: true }, { structureRevision: before.book.structureRevision })
    expect(receipt.event).toMatchObject({ structureChanged: true, effectiveInputsMayHaveChanged: true })
    expect(receipt.event.changedColumnIds).toContain(f.column.columnId)
    expect(receipt.event.changedRowIds).toContain(f.cell.rowId)
    expect(f.call('getStoryboardCell', { target: f.address }).value).toEqual({ kind: 'empty' })
    const versions = f.call('listStoryboardCellVersions', f.address)
    for (const version of oldVersions) expect(versions).toContainEqual(version)
    expect(versions.some((version) => version.value?.kind === 'text' && version.value.text.includes('保留正文'))).toBe(true)
    expect(f.current().columns.find((c) => c.columnId === f.column.columnId)?.kind).toBe('image')
    f.call('undoStoryboardCommand', { commandId: 'undo-convert', bookId: f.bookId, targetCommandId: 'convert' })
    expect(f.current().columns.find((c) => c.columnId === f.column.columnId)?.kind).toBe('text')
    expect(f.call('getStoryboardCell', { target: f.address }).value).toEqual({ kind: 'text', text: 'https://not-an-image.example/保留正文' })
    expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })
  it('renames without rebinding and delete/restore preserves cell identity, value and immutable history', () => {
    const f = fixture()
    f.apply('rename', { kind: 'updateColumn', columnId: f.column.columnId,
      column: { title: 'Renamed', kind: f.column.kind, binding: f.column.binding, options: f.column.options }, preserveIncompatible: false },
      { structureRevision: f.current().book.structureRevision })
    expect(f.current().columns.find((c) => c.columnId === f.column.columnId)).toMatchObject({ title: 'Renamed', binding: f.column.binding })
    const cellBefore = f.call('getStoryboardCell', { target: f.address }), historyBefore = f.call('listStoryboardCellVersions', f.address)
    const deleted = f.apply('delete', { kind: 'deleteColumn', columnId: f.column.columnId }, { structureRevision: f.current().book.structureRevision })
    expect(deleted.event).toMatchObject({ structureChanged: true, effectiveInputsMayHaveChanged: true })
    expect(deleted.event.changedColumnIds).toContain(f.column.columnId)
    expect(deleted.event.changedRowIds).toEqual([])
    expect(deleted.event.changedCellIds).toEqual([])
    expect(f.current().columns.some((c) => c.columnId === f.column.columnId)).toBe(false)
    expect(f.current().cells.some((c) => c.columnId === f.column.columnId)).toBe(false)
    expect(f.call('getStoryboardBook', { bookId: f.bookId, includeDeleted: true }).columns.find((c) => c.columnId === f.column.columnId)?.deletedAt).toBeTruthy()
    f.apply('restore', { kind: 'restoreColumn', columnId: f.column.columnId }, { structureRevision: f.current().book.structureRevision })
    expect(f.current().columns.find((c) => c.columnId === f.column.columnId)?.deletedAt).toBeUndefined()
    expect(f.call('getStoryboardCell', { target: f.address })).toEqual(cellBefore)
    expect(f.call('listStoryboardCellVersions', f.address)).toEqual(historyBefore)
  })
})
