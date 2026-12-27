import { describe, expect, it } from 'vitest'
import type { StoryboardColumn, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { storyboardColumnDefinition } from '../../../../shared/workbench/storyboardColumnCategories'
import { storyboardPaste, storyboardScalarInput } from './storyboardUi'
const column = (kind: StoryboardColumn['kind'], id = kind): StoryboardColumn => ({
  bookId: 'book',
  columnId: id,
  title: id,
  kind,
  binding: { kind: 'record_only' },
  revision: 1,
  options: ['A', 'B'],
  generationDefaults: { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] },
})
function document(): StoryboardDocument {
  const columns = [column('text'), column('number'), column('boolean')]
  return {
    book: {
      bookId: 'book',
      title: 'Test',
      revision: 1,
      structureRevision: 1,
      defaultsRevision: 1,
      schemaVersion: 1,
      defaults: { configuration: {} },
      globalContext: '',
      createdAt: 'now',
      updatedAt: 'now',
    },
    columns,
    rows: [0, 1].map((i) => ({
      rowId: 'r' + i,
      bookId: 'book',
      orderKey: i,
      title: '',
      shotNumber: String(i),
      revision: 1,
    })),
    cells: [0, 1].flatMap((i) =>
      columns.map((c) => ({
        cellId: 'r' + i + c.columnId,
        rowId: 'r' + i,
        bookId: 'book',
        columnId: c.columnId,
        value: { kind: 'empty' as const },
        valueRevision: 1,
        draftRevision: 1,
        revision: 1,
        draft: c.generationDefaults,
      })),
    ),
  }
}
describe('Storyboard rectangle validation', () => {
  it('checks the complete rectangle including generated fields, shot size and fixed parameter ranges', () => {
    const doc = document()
    const columns = doc.columns.map((c,i) => ({ ...c, ...storyboardColumnDefinition((['shot_size', 'duration', 'storyboard_video_prompt'] as const)[i]!) }))
    const paste = (data: string) => storyboardPaste({...doc, columns}, ['r0','r1'], ['text','number','boolean'], 'r0text', data)
    expect(paste('全景\t4\n近景\t30')).toMatchObject({ kind:'batchSetValues', values: [{value:{value:'全景'}},{value:{value:4}},{value:{value:'近景'}},{value:{value:30}}] })
    expect(() => paste('全景\t4\n近景\t3')).toThrow('duration_invalid')
    expect(() => paste('全景\t4\n近景\t4.5')).toThrow('duration_invalid')
    expect(() => paste('景色')).toThrow('option_invalid')
    expect(() => paste('全景\t4\t直接写入')).toThrow('readonly')
    const resolution = {...column('parameter'), ...storyboardColumnDefinition('resolution')}
    expect(() => storyboardScalarInput(resolution, '1080P')).toThrow('option_invalid')
    expect(storyboardScalarInput(resolution, '2K')).toEqual({ kind:'scalar', value:'2k' })
  })
  it('builds a single atomic batch preserving typed false and zero', () => {
    const op = storyboardPaste(
      document(),
      ['r0', 'r1'],
      ['text', 'number', 'boolean'],
      'r0text',
      'First\t0\tfalse\nSecond\t2\ttrue',
    )
    expect(op.kind).toBe('batchSetValues')
    if (op.kind !== 'batchSetValues') return
    expect(op.values.map((v) => v.value)).toEqual([
      { kind: 'text', text: 'First' },
      { kind: 'scalar', value: 0 },
      { kind: 'scalar', value: false },
      { kind: 'text', text: 'Second' },
      { kind: 'scalar', value: 2 },
      { kind: 'scalar', value: true },
    ])
  })
  it('rejects the entire rectangle when any late field is invalid', () => {
    expect(() =>
      storyboardPaste(
        document(),
        ['r0', 'r1'],
        ['text', 'number', 'boolean'],
        'r0text',
        'First\t0\tfalse\nSecond\tNaN\ttrue',
      ),
    ).toThrow('number_invalid')
  })
  it('uses stable row and column identities after display reordering', () => {
    const op = storyboardPaste(document(), ['r1', 'r0'], ['text', 'number', 'boolean'], 'r1text', 'Second first')
    expect(op).toEqual({
      kind: 'batchSetValues',
      values: [{ cellId: 'r1text', value: { kind: 'text', text: 'Second first' } }],
    })
  })
  it('rejects out of range instead of adding implicit rows or columns', () => {
    expect(() => storyboardPaste(document(), ['r0'], ['text'], 'r0text', 'one\ttwo')).toThrow('range_invalid')
  })
  it.each(['image', 'audio', 'video', 'linked_outputs'] as const)(
    'does not paste text into %s or create fake media identities',
    (kind) => {
      expect(() => storyboardScalarInput(column(kind), 'https://example.com/media.png')).toThrow('readonly')
    },
  )
  it('validates select values and keeps ordinary notes as text', () => {
    expect(() => storyboardScalarInput(column('select'), 'C')).toThrow('option_invalid')
    expect(storyboardScalarInput(column('text'), '0')).toEqual({ kind: 'text', text: '0' })
  })
  it('pastes camera text while preserving the original video slots', () => {
    const doc=document(),motion=column('motion','text')
    const slots=[{slotId:'camera-video',selectedVersionId:'version',role:'reference_video' as const,order:0,includedInVideoInput:true}]
    const next={...doc,columns:[motion],cells:doc.cells.filter(cell=>cell.columnId==='text').map(cell=>({...cell,value:{kind:'motion' as const,text:'before',slots}}))}
    expect(storyboardPaste(next,['r0','r1'],['text'],'r0text','镜头推进')).toEqual({kind:'batchSetValues',values:[{cellId:'r0text',value:{kind:'motion',text:'镜头推进',slots}}]})
  })
})
