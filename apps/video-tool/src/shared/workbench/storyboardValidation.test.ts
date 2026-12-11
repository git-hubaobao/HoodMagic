import { describe, expect, it } from 'vitest'
import { parseStoryboardColumn, parseStoryboardValue, validateStoryboardValue, parseStoryboardDraft, parseStoryboardDefaults } from './storyboardValidation'
import { parseStoryboardCommand } from './storyboardCommandValidation'
import { storyboardBaseColumns } from './storyboardDefaults'

describe('storyboard trust boundary', () => {
  it('validates every base column without requiring a model', () => {
    for (const column of storyboardBaseColumns()) expect(parseStoryboardColumn(column)).toEqual(column)
  })
  it('rejects supplier fields and Main paths from renderer values', () => {
    expect(() => parseStoryboardValue({ kind: 'text', text: 'hello', path: 'C:/private' })).toThrow()
    expect(() => parseStoryboardValue({ kind: 'media', slots: [{ slotId: 's', role: 'reference_image', order: 0, includedInVideoInput: true, contentHash: 'forged' }] })).toThrow()
  })
  it('preserves false and zero without truthy inheritance', () => {
    expect(parseStoryboardValue({ kind: 'scalar', value: false })).toEqual({ kind: 'scalar', value: false })
    expect(parseStoryboardValue({ kind: 'inherited', value: { mode: 'value', value: 0 } })).toEqual({ kind: 'inherited', value: { mode: 'value', value: 0 } })
  })
  it('keeps draft instructions separate and rejects arbitrary parameters', () => {
    expect(parseStoryboardDraft({ prompt: 'Rewrite this', parameters: {}, contextSelections: [], mediaSelections: [] }).prompt).toBe('Rewrite this')
    expect(() => parseStoryboardDraft({ prompt: '', parameters: { endpoint: 'https://other' }, contextSelections: [], mediaSelections: [] })).toThrow()
  })
  it('preserves the reviewed ASMR toggle and rejects non-boolean draft values', () => {
    const draft = { prompt: 'Paper bird sound.', parameters: {}, contextSelections: [], mediaSelections: [] }
    for (const asmrMode of [true, false]) {
      expect(parseStoryboardDraft({ ...draft, parameters: { asmrMode } }).parameters.asmrMode).toBe(asmrMode)
      const command = parseStoryboardCommand({ commandId: 'asmr', clientId: 'test', bookId: 'book', guard: { cells: [{ cellId: 'audio', expectedDraftRevision: 0 }] }, operation: { kind: 'saveCellDraft', cellId: 'audio', draft: { ...draft, parameters: { asmrMode } } } })
      expect(command.operation).toMatchObject({ kind: 'saveCellDraft', draft: { parameters: { asmrMode } } })
    }
    for (const asmrMode of ['true', 'false', 1, 0, null, undefined, {}, []])
      expect(() => parseStoryboardDraft({ ...draft, parameters: { asmrMode } })).toThrow()
    expect(parseStoryboardDraft(draft).parameters).not.toHaveProperty('asmrMode')
    expect(() => parseStoryboardDraft({ ...draft, parameters: { asmr_mode: true } })).toThrow()
  })
  it('rejects invalid type-purpose combinations and readonly edits', () => {
    expect(() => parseStoryboardColumn({ title: 'x', kind: 'audio', binding: { kind: 'reference', role: 'first_frame', semanticOrder: 1 }, options: [] })).toThrow()
    expect(() => validateStoryboardValue({ title: 'x', kind: 'linked_outputs', binding: { kind: 'linked_outputs' }, options: [] }, { kind: 'empty' })).toThrow()
  })
  it('requires per-target revisions for atomic batches', () => {
    const base = { commandId: 'command', clientId: 'client', bookId: 'book', guard: { cells: [{ cellId: 'a', expectedValueRevision: 2 }] }, operation: { kind: 'batchSetValues', values: [{ cellId: 'a', value: { kind: 'text', text: 'A' } }, { cellId: 'b', value: { kind: 'text', text: 'B' } }] } }
    expect(() => parseStoryboardCommand(base)).toThrow()
    expect(parseStoryboardCommand({ ...base, guard: { cells: [...base.guard.cells, { cellId: 'b', expectedValueRevision: 0 }] } }).operation.kind).toBe('batchSetValues')
  })
  it('rejects duplicate targets and missing structural guards', () => {
    expect(() => parseStoryboardCommand({ commandId: 'c', clientId: 'i', bookId: 'b', guard: {}, operation: { kind: 'insertRows', count: 1 } })).toThrow()
    expect(() => parseStoryboardCommand({ commandId: 'c', clientId: 'i', bookId: 'b', guard: { structureRevision: 1 }, operation: { kind: 'moveRows', rowIds: ['r', 'r'] } })).toThrow()
  })
  it('preserves explicit automatic duration for Main validation', () => {
    expect(parseStoryboardDefaults({ configuration: { durationSeconds: -1 } }).configuration.durationSeconds).toBe(-1)
    for (const durationSeconds of [0, -2, 4.5, Infinity]) expect(() => parseStoryboardDefaults({ configuration: { durationSeconds } })).toThrow()
  })
  it('never interprets text as a URL or converts media implicitly', () => {
    const image = storyboardBaseColumns().find(column => column.kind === 'image')!
    expect(() => validateStoryboardValue(image, { kind: 'text', text: 'https://image.example/a.png' })).toThrow()
  })
})
