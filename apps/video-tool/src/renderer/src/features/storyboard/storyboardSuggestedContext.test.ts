import { describe, expect, it } from 'vitest'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import type { StoryboardCell, StoryboardColumn, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../../shared/workbench/storyboardDefaults'
import { initialStoryboardContextDraft, suggestedStoryboardContext } from './storyboardSuggestedContext'

function fixture() {
  const columns: StoryboardColumn[] = [
    ...(['style', 'visual', 'action', 'composition', 'camera', 'dialogue', 'sound'] as const).map((role, index) => ({
      bookId: 'book', columnId: role, title: role, kind: role === 'camera' ? 'motion' as const : 'text' as const,
      binding: { kind: 'prompt' as const, role, semanticOrder: index * 10 }, revision: 0, options: [], generationDefaults: emptyStoryboardDraft(),
    })),
    ...(['subject', 'scene', 'image'] as const).map((columnId, index) => ({
      bookId: 'book', columnId, title: columnId, kind: 'image' as const,
      binding: { kind: 'reference' as const, role: columnId === 'image' ? 'reference_image' as const : columnId, semanticOrder: 100 + index * 10 },
      revision: 0, options: [], generationDefaults: emptyStoryboardDraft(),
    })),
    { bookId: 'book', columnId: 'audio', title: 'Audio', kind: 'audio', binding: { kind: 'postproduction' }, revision: 0, options: [], generationDefaults: emptyStoryboardDraft() },
    { bookId: 'book', columnId: 'private-note', title: 'Private note', kind: 'text', binding: { kind: 'record_only' }, revision: 0, options: [], generationDefaults: emptyStoryboardDraft() },
  ]
  const cells: StoryboardCell[] = columns.map(column => ({
    bookId: 'book', rowId: 'shot', columnId: column.columnId, cellId: 'cell-' + column.columnId,
    valueRevision: 1, draftRevision: 0, revision: 1, draft: emptyStoryboardDraft(),
    value: column.binding.kind === 'reference' ? {
      kind: 'media', slots: [{ slotId: 'slot-' + column.columnId, selectedVersionId: 'version-' + column.columnId, role: column.binding.role, order: 0, includedInVideoInput: true }],
    } : column.kind === 'audio' ? { kind: 'empty' } : column.kind === 'motion' ? { kind: 'motion', text: 'Adopted camera', slots: [] } : { kind: 'text', text: 'Adopted ' + column.columnId },
  }))
  const document: StoryboardDocument = {
    book: { bookId: 'book', title: 'Book', schemaVersion: 1, revision: 0, structureRevision: 0, defaultsRevision: 0, defaults: { configuration: {} }, globalContext: '', createdAt: 'now', updatedAt: 'now' },
    rows: [{ bookId: 'book', rowId: 'shot', orderKey: 0, shotNumber: '1', title: 'Shot', revision: 0 }, { bookId: 'book', rowId: 'other-shot', orderKey: 1, shotNumber: '2', title: 'Other', revision: 0 }],
    columns, cells: [...cells, { ...cells[0] as StoryboardCell, cellId: 'other-style', rowId: 'other-shot' }],
  }
  const target = (columnId: string): StoryboardCell => {
    const cell = cells.find(item => item.columnId === columnId)
    if (!cell) throw new Error('Missing test target.')
    return cell
  }
  const imageModel = { modelConfigId: 'model', mediaKind: 'image', capabilities: { referenceImage: true } } as RendererGenerationRuntimeModelDto
  const audioModel = (audioIntent: 'speech' | 'text_to_sound' | 'music') =>
    ({ modelConfigId: 'audio-model', mediaKind: 'audio', capabilities: { audioIntent } }) as RendererGenerationRuntimeModelDto
  return { document, target, imageModel, audioModel }
}

describe('Storyboard purpose-specific default context', () => {
  it('selects adopted semantic sources and stable subject/scene slots, independent of display ordering', () => {
    const f = fixture()
    const expected = { contextSelections: ['cell-style', 'cell-visual', 'cell-action', 'cell-composition', 'cell-camera'], mediaSelections: ['slot-subject', 'slot-scene'] }
    expect(suggestedStoryboardContext(f.target('image'), f.document, f.imageModel)).toEqual(expected)
    expect(suggestedStoryboardContext(f.target('image'), { ...f.document, columns: [...f.document.columns].reverse(), rows: [...f.document.rows].reverse(), cells: [...f.document.cells].reverse() }, f.imageModel)).toEqual(expected)
  })
  it('never turns every cell in the shot into context or assumes an unknown model accepts images', () => {
    const f = fixture()
    expect(suggestedStoryboardContext(f.target('visual'), f.document)).toEqual({
      contextSelections: ['cell-style', 'cell-action', 'cell-composition'], mediaSelections: [],
    })
    expect(suggestedStoryboardContext(f.target('camera'), f.document)).toEqual({
      contextSelections: ['cell-visual', 'cell-action', 'cell-composition'], mediaSelections: [],
    })
  })
  it('keeps dialogue, sound descriptions and music inputs separate using the reviewed audio intent', () => {
    const f = fixture()
    expect(suggestedStoryboardContext(f.target('audio'), f.document, f.audioModel('speech')).contextSelections).toEqual(['cell-dialogue'])
    expect(suggestedStoryboardContext(f.target('audio'), f.document, f.audioModel('text_to_sound')).contextSelections).toEqual(['cell-sound'])
    expect(suggestedStoryboardContext(f.target('audio'), f.document, f.audioModel('music')).contextSelections).toEqual([])
  })
  it('ignores unavailable columns, unadopted drafts, empty values and other shots', () => {
    const f = fixture()
    const document = {
      ...f.document,
      columns: f.document.columns.map(column => column.columnId === 'style' ? { ...column, deletedAt: 'now' } : column),
      cells: f.document.cells.map(cell => cell.columnId === 'action' ? { ...cell, value: { kind: 'text' as const, text: '' }, draft: { ...cell.draft, prompt: 'UNADOPTED ACTION' } } : cell),
    }
    expect(suggestedStoryboardContext(f.target('visual'), document).contextSelections).toEqual(['cell-composition'])
  })
  it('initializes only a pristine draft and preserves explicitly cleared or previously edited references', () => {
    const f = fixture(), cell = f.target('image')
    expect(initialStoryboardContextDraft(cell, f.document, f.imageModel)?.contextSelections).toContain('cell-visual')
    expect(initialStoryboardContextDraft({ ...cell, draftRevision: 1 }, f.document, f.imageModel)).toBeUndefined()
    expect(initialStoryboardContextDraft({ ...cell, draft: { ...cell.draft, prompt: 'My existing draft' } }, f.document, f.imageModel)).toBeUndefined()
    expect(initialStoryboardContextDraft({ ...cell, draft: { ...cell.draft, contextSelections: ['other-style'] } }, f.document, f.imageModel)).toBeUndefined()
  })
})
