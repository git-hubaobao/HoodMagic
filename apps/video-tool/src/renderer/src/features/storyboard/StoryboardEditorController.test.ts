import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  StoryboardApi,
  StoryboardCommandEnvelope,
  StoryboardDocument,
} from '../../../../shared/workbench/storyboardContracts'
import {
  parseStoryboardTsv,
  serializeStoryboardTsv,
  storyboardCommandGuard,
  StoryboardEditorController,
} from './StoryboardEditorController'

function fixture() {
  let doc: StoryboardDocument = {
    book: {
      bookId: 'book',
      title: 'Shots',
      schemaVersion: 1,
      revision: 1,
      structureRevision: 1,
      defaultsRevision: 1,
      defaults: { configuration: {} },
      globalContext: '',
      createdAt: 'now',
      updatedAt: 'now',
    },
    columns: [],
    rows: [{ bookId: 'book', rowId: 'row', orderKey: 1, shotNumber: '1', title: '', revision: 1 }],
    cells: [
      {
        bookId: 'book',
        rowId: 'row',
        columnId: 'column',
        cellId: 'cell',
        value: { kind: 'text', text: '' },
        valueRevision: 1,
        draftRevision: 1,
        revision: 1,
        draft: { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] },
      },
    ],
  }
  const receipts = new Map<string, unknown>()
  const apply = vi.fn(async (command: StoryboardCommandEnvelope) => {
    if (!receipts.has(command.commandId)) {
      const op = command.operation
      if (op.kind === 'setCellValue')
        doc = {
          ...doc,
          book: { ...doc.book, revision: doc.book.revision + 1 },
          cells: doc.cells.map((cell) =>
            cell.cellId === op.cellId ? { ...cell, value: op.value, valueRevision: cell.valueRevision + 1 } : cell,
          ),
        }
      if (op.kind === 'saveCellDraft')
        doc = {
          ...doc,
          book: { ...doc.book, revision: doc.book.revision + 1 },
          cells: doc.cells.map((cell) =>
            cell.cellId === op.cellId ? { ...cell, draft: op.draft, draftRevision: cell.draftRevision + 1 } : cell,
          ),
        }
      receipts.set(command.commandId, { commandId: command.commandId, bookId: 'book', sequence: doc.book.revision })
    }
    return receipts.get(command.commandId)
  })
  const api = {
    getStoryboardBook: vi.fn(async () => structuredClone(doc)),
    applyStoryboardCommand: apply,
    undoStoryboardCommand: vi.fn(async () => ({})),
    redoStoryboardCommand: vi.fn(async () => ({})),
  } as unknown as StoryboardApi
  let id = 0
  const controller = new StoryboardEditorController(api, 'book', 'client', () => 'command-' + ++id)
  return {
    controller,
    api,
    apply,
    get document() {
      return doc
    },
    set document(value: StoryboardDocument) {
      doc = value
    },
  }
}
afterEach(() => vi.useRealTimers())
describe('Storyboard editor document ownership', () => {
  it('coalesces typing into one object-scoped command after 300ms', async () => {
    vi.useFakeTimers()
    const f = fixture()
    await f.controller.load()
    f.controller.editValue('cell', { kind: 'text', text: 'a' })
    f.controller.editValue('cell', { kind: 'text', text: 'ab' })
    await vi.advanceTimersByTimeAsync(299)
    expect(f.apply).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(f.apply).toHaveBeenCalledTimes(1)
    expect(f.apply.mock.calls[0]![0].guard).toEqual({ cells: [{ cellId: 'cell', expectedValueRevision: 1 }] })
    expect(f.controller.state.dirty).toBe(false)
    f.controller.dispose()
  })
  it('never flushes half-composed IME input; composition end resumes save', async () => {
    vi.useFakeTimers()
    const f = fixture()
    await f.controller.load()
    f.controller.setComposing('cell', true)
    f.controller.editValue('cell', { kind: 'text', text: '鹈' })
    await vi.advanceTimersByTimeAsync(800)
    expect(f.apply).not.toHaveBeenCalled()
    await expect(f.controller.flush()).rejects.toThrow('composition_pending')
    f.controller.setComposing('cell', false)
    await f.controller.flush()
    expect(f.apply).toHaveBeenCalledTimes(1)
    f.controller.dispose()
  })
  it('rechecks IME after an older in-flight write acknowledges and keeps the new partial edit local', async()=>{
    const f=fixture();await f.controller.load()
    const original=f.apply.getMockImplementation()!
    let release!:()=>void
    const accepted=new Promise<void>(resolve=>{release=resolve})
    f.apply.mockImplementationOnce(async command=>{await accepted;return original(command)})
    f.controller.editValue('cell',{kind:'text',text:'before'})
    const saving=f.controller.flush()
    f.controller.setComposing('cell',true)
    f.controller.editValue('cell',{kind:'text',text:'半'})
    release()
    await expect(saving).rejects.toThrow('composition_pending')
    expect(f.apply).toHaveBeenCalledTimes(1)
    expect(f.controller.getCell('cell')?.value).toEqual({kind:'text',text:'半'})
    f.controller.editValue('cell',{kind:'text',text:'完整'})
    f.controller.setComposing('cell',false)
    await f.controller.flush()
    expect(f.apply).toHaveBeenCalledTimes(2)
    expect(f.document.cells[0]!.value).toEqual({kind:'text',text:'完整'})
    f.controller.dispose()
  })
  it('keeps an uncertain accepted write frozen and reconciles with the same ID', async () => {
    const f = fixture()
    await f.controller.load()
    const original = f.apply.getMockImplementation()!
    f.apply.mockImplementationOnce(async (request) => {
      await original(request)
      throw new Error('response lost')
    })
    f.controller.editValue('cell', { kind: 'text', text: 'accepted' })
    await expect(f.controller.flush()).rejects.toThrow('response lost')
    expect(f.controller.state.uncertainCommandId).toBe('command-1')
    await expect(f.controller.flush()).rejects.toThrow('save_unconfirmed')
    await f.controller.reconcile()
    expect(f.apply.mock.calls.map((call) => call[0].commandId)).toEqual(['command-1', 'command-1'])
    expect(f.document.cells[0]!.valueRevision).toBe(2)
    expect(f.controller.state.dirty).toBe(false)
    f.controller.dispose()
  })
  it('also keeps identity when commit succeeds but the subsequent read fails', async () => {
    const f = fixture()
    await f.controller.load()
    vi.mocked(f.api.getStoryboardBook).mockRejectedValueOnce(new Error('read disconnected'))
    f.controller.editValue('cell', { kind: 'text', text: 'a' })
    await expect(f.controller.flush()).rejects.toThrow('read disconnected')
    await f.controller.reconcile()
    expect(f.document.cells[0]!.valueRevision).toBe(2)
    expect(f.apply.mock.calls.map((call) => call[0].commandId)).toEqual(['command-1', 'command-1'])
    f.controller.dispose()
  })
  it('preserves local draft/value overlay while events refresh other document fields', async () => {
    const f = fixture()
    await f.controller.load()
    f.controller.editValue('cell', { kind: 'text', text: 'local' })
    f.document = { ...f.document, book: { ...f.document.book, revision: 2, title: 'Remote name' } }
    await f.controller.load()
    expect(f.controller.getCell('cell')?.value).toEqual({ kind: 'text', text: 'local' })
    expect(f.controller.state.document?.book.title).toBe('Remote name')
    f.controller.dispose()
  })
  it('never changes adopted content when only the generation draft changes', async () => {
    const f = fixture()
    await f.controller.load()
    f.controller.editDraft('cell', { prompt: 'draft only', parameters: {}, contextSelections: [], mediaSelections: [] })
    await f.controller.flush()
    expect(f.document.cells[0]!.value).toEqual({ kind: 'text', text: '' })
    expect(f.apply.mock.calls[0]![0].guard).toEqual({ cells: [{ cellId: 'cell', expectedDraftRevision: 1 }] })
    f.controller.dispose()
  })
  it('captures unknown undo under a stable command rather than starting another undo', async () => {
    const f = fixture()
    await f.controller.load()
    f.controller.editValue('cell', { kind: 'text', text: 'a' })
    await f.controller.flush()
    vi.mocked(f.api.undoStoryboardCommand).mockRejectedValueOnce(new Error('lost undo response'))
    await expect(f.controller.history('undo')).rejects.toThrow()
    const first = vi.mocked(f.api.undoStoryboardCommand).mock.calls[0]![0]
    await f.controller.reconcile()
    expect(vi.mocked(f.api.undoStoryboardCommand).mock.calls[1]![0]).toEqual(first)
    expect(f.controller.state.canRedo).toBe(true)
    f.controller.dispose()
  })
  it('retains rejected local edits and rebases only after an explicit conflict decision', async () => {
    const f = fixture()
    await f.controller.load()
    f.apply.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'storyboard_revision_conflict' }))
    f.controller.editValue('cell', { kind: 'text', text: 'local' })
    await expect(f.controller.flush()).rejects.toThrow('conflict')
    f.document = {
      ...f.document,
      book: { ...f.document.book, revision: 2 },
      cells: f.document.cells.map((cell) => ({ ...cell, valueRevision: 2, value: { kind: 'text', text: 'remote' } })),
    }
    f.controller.editValue('cell', { kind: 'text', text: 'newer local' })
    await f.controller.resolveConflict(true)
    expect(f.apply).toHaveBeenCalledTimes(2)
    expect(f.apply.mock.calls[1]![0].guard).toEqual({ cells: [{ cellId: 'cell', expectedValueRevision: 2 }] })
    expect(f.document.cells[0]!.value).toEqual({ kind: 'text', text: 'newer local' })
    f.controller.dispose()
  })
  it('never permits rebasing an unknown outcome', async () => {
    const f = fixture()
    await f.controller.load()
    f.apply.mockRejectedValueOnce(new Error('timeout'))
    f.controller.editValue('cell', { kind: 'text', text: 'local' })
    await expect(f.controller.flush()).rejects.toThrow()
    await expect(f.controller.resolveConflict(true)).rejects.toThrow('resolution_unavailable')
    expect(f.apply).toHaveBeenCalledTimes(1)
    f.controller.dispose()
  })
  it('allows correcting a definitive validation rejection without claiming it was accepted', async () => {
    const f = fixture()
    await f.controller.load()
    f.apply.mockRejectedValueOnce(Object.assign(new Error('invalid'), { code: 'storyboard_input_invalid' }))
    f.controller.editValue('cell', { kind: 'text', text: 'bad' })
    await expect(f.controller.flush()).rejects.toThrow('invalid')
    expect(f.controller.state.uncertainCommandId).toBeUndefined()
    f.controller.editValue('cell', { kind: 'text', text: 'fixed' })
    await f.controller.flush()
    expect(f.document.cells[0]!.value).toEqual({ kind: 'text', text: 'fixed' })
    f.controller.dispose()
  })
  it('uses granular guards for values, title, defaults, structure and row names', () => {
    const d = fixture().document
    expect(storyboardCommandGuard(d, { kind: 'renameBook', title: 'x' })).toEqual({ bookRevision: 1 })
    expect(storyboardCommandGuard(d, { kind: 'insertRows', count: 1 })).toEqual({ structureRevision: 1 })
    expect(
      storyboardCommandGuard(d, { kind: 'setDefaults', defaults: { configuration: {} }, globalContext: '' }),
    ).toEqual({ defaultsRevision: 1 })
    expect(storyboardCommandGuard(d, { kind: 'renameRow', rowId: 'row', title: 'x', shotNumber: '2' })).toEqual({
      rows: [{ rowId: 'row', expectedRevision: 1 }],
    })
  })
})
describe('Storyboard clipboard', () => {
  it('round trips tabs, multiline content, quotes, false and zero', () => {
    const values = [
      ['One\ttwo', 'line1\nline2', '"quoted"'],
      ['false', '0', ''],
    ]
    expect(parseStoryboardTsv(serializeStoryboardTsv(values))).toEqual(values)
  })
  it('normalizes CRLF row boundaries, preserving quoted CRLF', () => {
    expect(parseStoryboardTsv('a\tb\r\n"c\r\nd"\te\r\n')).toEqual([
      ['a', 'b'],
      ['c\r\nd', 'e'],
    ])
  })
  it('rejects incomplete quoted paste before writing any command', () => {
    expect(() => parseStoryboardTsv('"unfinished')).toThrow('unclosed_quote')
  })
})
