import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StoryboardApi, StoryboardCommandEnvelope, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { storyboardColumnDefinition } from '../../../../shared/workbench/storyboardColumnCategories'
import type { VideoToolApi } from '../../../../shared/video'
import { WorkspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { StoryboardEditorController } from './StoryboardEditorController'
import { StoryboardSheet } from './StoryboardSheet'
import { storyboardError, storyboardPaste } from './storyboardUi'

const draft = () => ({ prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] })
function documentFixture(): StoryboardDocument {
  const columns = ['text', 'hidden', 'number'].map((columnId) => ({
    columnId, bookId: 'book', title: columnId === 'number' ? 'Duration' : columnId,
    kind: columnId === 'number' ? 'number' as const : 'text' as const,
    binding: { kind: 'record_only' as const }, revision: 1, options: [], generationDefaults: draft(),
  }))
  const rows = ['first', 'hidden-row', 'last'].map((rowId, orderKey) => ({
    rowId, bookId: 'book', orderKey, shotNumber: String(orderKey + 1), title: rowId, revision: 1,
  }))
  return {
    book: { bookId: 'book', title: 'Boundary fixture', schemaVersion: 1, revision: 1,
      structureRevision: 1, defaultsRevision: 1, defaults: { configuration: {} }, globalContext: '',
      createdAt: '2026-10-16T00:00:00Z', updatedAt: '2026-10-16T00:00:00Z' },
    columns, rows,
    cells: rows.flatMap((row) => columns.map((column) => ({
      bookId: 'book', rowId: row.rowId, columnId: column.columnId, cellId: row.rowId + ':' + column.columnId,
      value: { kind: 'empty' as const }, valueRevision: 1, draftRevision: 1, revision: 1, draft: draft(),
    }))),
  }
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
describe('Storyboard editor original-plan boundaries (no Electron window)', () => {
  it('SB09 maps visible rectangle only and never writes hidden rows or columns', () => {
    const doc = documentFixture(), before = structuredClone(doc)
    const operation = storyboardPaste(doc, ['last', 'first'], ['text', 'number'], 'last:text', 'Last\t0\nFirst\t5')
    expect(operation).toEqual({ kind: 'batchSetValues', values: [
      { cellId: 'last:text', value: { kind: 'text', text: 'Last' } },
      { cellId: 'last:number', value: { kind: 'scalar', value: 0 } },
      { cellId: 'first:text', value: { kind: 'text', text: 'First' } },
      { cellId: 'first:number', value: { kind: 'scalar', value: 5 } },
    ] })
    expect(doc).toEqual(before)
  })
  it('SB09 rejects a hidden anchor and out-of-visible rectangle before mutation', () => {
    const doc = documentFixture(), before = structuredClone(doc)
    expect(() => storyboardPaste(doc, ['first'], ['text'], 'first:hidden', 'text')).toThrow('range_invalid')
    expect(() => storyboardPaste(doc, ['first'], ['text'], 'first:text', 'one\ttwo')).toThrow('range_invalid')
    expect(doc).toEqual(before)
  })
  it('SB09 identifies the exact invalid target in a mixed visible rectangle', () => {
    const doc = documentFixture(), before = structuredClone(doc)
    let failure: unknown
    try { storyboardPaste(doc, ['last', 'first'], ['text', 'number'], 'last:text', 'Good\t0\nNext\tnot-a-number') }
    catch (error) { failure = error }
    expect(failure).toBeInstanceOf(Error)
    const evidence = JSON.stringify(failure, Object.getOwnPropertyNames(failure ?? {}))
    expect.soft(evidence).toContain('storyboard_clipboard_number_invalid')
    expect.soft(evidence).toContain('first')
    expect.soft(evidence).toContain('number')
    expect.soft(evidence).toContain('first:number')
    expect(doc).toEqual(before)
  })
  it('SB10 preserves the latest draft and blocks navigation/window close after a failed save', async () => {
    vi.useFakeTimers()
    const doc = documentFixture()
    const apply = vi.fn<(command: StoryboardCommandEnvelope) => Promise<never>>().mockRejectedValue(new Error('lost acknowledgment'))
    const api = { getStoryboardBook: vi.fn(async () => doc), applyStoryboardCommand: apply } as unknown as StoryboardApi
    const controller = new StoryboardEditorController(api, 'book', 'boundary', () => 'same-command')
    const barrier = new WorkspaceLeaveBarrier()
    const unregister = barrier.register({ id: 'storyboard:book', prepare: () => controller.flush() })
    await controller.load()
    controller.editValue('first:text', { kind: 'text', text: '末字符保留' })
    await expect(barrier.prepare('navigation')).rejects.toThrow('lost acknowledgment')
    controller.editValue('first:text', { kind: 'text', text: '末字符保留，继续编辑' })
    await expect(barrier.prepare('window-close')).rejects.toThrow('save_unconfirmed')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(controller.getCell('first:text')?.value).toEqual({ kind: 'text', text: '末字符保留，继续编辑' })
    expect(controller.state).toMatchObject({ dirty: true, uncertainCommandId: 'same-command' })
    const recovery = JSON.parse(controller.exportUnsavedEdits())
    expect(recovery.pending[0].value.text).toBe('末字符保留，继续编辑')
    expect(recovery.uncertain.commandId).toBe('same-command')
    unregister(); controller.dispose()
  })
  it('SB07 blocks leave during composition then flushes the final character without generation', async () => {
    vi.useFakeTimers()
    let doc = documentFixture()
    const apply = vi.fn(async (command: StoryboardCommandEnvelope) => {
      if (command.operation.kind === 'setCellValue') {
        const op = command.operation
        doc = { ...doc, book: { ...doc.book, revision: 2 },
          cells: doc.cells.map((cell) => cell.cellId === op.cellId ? { ...cell, value: op.value, valueRevision: 2 } : cell) }
      }
      return { commandId: command.commandId, bookId: 'book', sequence: 2 }
    })
    const api = { getStoryboardBook: vi.fn(async () => doc), applyStoryboardCommand: apply } as unknown as StoryboardApi
    const controller = new StoryboardEditorController(api, 'book', 'boundary')
    await controller.load(); controller.setComposing('first:text', true)
    controller.editValue('first:text', { kind: 'text', text: '中文末' })
    await expect(controller.flush()).rejects.toThrow('composition_pending')
    await vi.advanceTimersByTimeAsync(500); expect(apply).not.toHaveBeenCalled()
    controller.editValue('first:text', { kind: 'text', text: '中文末字' }); controller.setComposing('first:text', false)
    await controller.flush()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(controller.getCell('first:text')?.value).toEqual({ kind: 'text', text: '中文末字' })
    controller.dispose()
  })
  it('SB49 exposes grid column indices and a single keyboard entry instead of every editor', () => {
    const fixture = documentFixture()
    const roles = ['storyboard_visual_prompt', 'subject_prompt', 'scene_prompt'] as const
    const doc = { ...fixture, columns: fixture.columns.map((column, index) => ({...column, ...storyboardColumnDefinition(roles[index]!)})) }
    vi.spyOn(StoryboardEditorController.prototype, 'state', 'get').mockReturnValue({
      document: doc, saving: false, dirty: false, composing: false, canUndo: false, canRedo: false,
    })
    vi.spyOn(StoryboardEditorController.prototype, 'getCell').mockImplementation((id) => doc.cells.find((cell) => cell.cellId === id))
    vi.spyOn(StoryboardEditorController.prototype, 'getRow').mockImplementation((id) => doc.rows.find((row) => row.rowId === id))
    const html = renderToStaticMarkup(createElement(StoryboardSheet, {
      api: {} as VideoToolApi, bookId: 'book', language: 'en',
      catalog: { schemaVersion: 1, models: [], defaults: {}, retiredModels: [] }, onBack: async () => {},
    }))
    const grid = html.slice(html.indexOf('class="storyboard-grid"'))
    const cells = [...grid.matchAll(/<div[^>]*role="gridcell"[^>]*>/g)].map((match) => match[0])
    expect(cells.length).toBe(9)
    expect.soft(cells.every((cell) => /aria-colindex="[234]"/.test(cell))).toBe(true)
    const editors = [...grid.matchAll(/<(?:input|textarea|select|button)\b[^>]*>/g)].map((match) => match[0])
    const tabStops = editors.filter((element) => !/tabindex="-1"/.test(element) && !/disabled=""/.test(element))
    expect.soft(tabStops.length).toBeLessThanOrEqual(1)
  })
  it('distinguishes proven unaccepted preparation from unknown outcome without claiming retry safety', () => {
    const interrupted = storyboardError({ code: 'storyboard_preparation_interrupted' }, 'en')
    const unknown = storyboardError({ code: 'storyboard_submission_unknown' }, 'en')
    expect(interrupted).toContain('retained')
    expect(unknown).toContain('instead of submitting again')
    expect(interrupted).not.toEqual(unknown)
  })
})
