import { describe, expect, it } from 'vitest'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'
const fixture = (): StoryboardDocument => ({
  book: { bookId: 'book', title: 'Book', schemaVersion: 1, revision: 1, structureRevision: 1, defaultsRevision: 1, defaults: { configuration: { modelConfigId: 'model', generateAudio: true, seed: 9 } }, globalContext: 'Style', createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  rows: [{ rowId: 'row', bookId: 'book', orderKey: 0, shotNumber: '1', title: 'Shot', revision: 1 }],
  columns: [{ columnId: 'visual', bookId: 'book', title: 'Picture', kind: 'text', binding: { kind: 'prompt', role: 'visual', semanticOrder: 100 }, revision: 1, options: [], generationDefaults: emptyStoryboardDraft() }, { columnId: 'notes', bookId: 'book', title: 'Notes', kind: 'text', binding: { kind: 'record_only' }, revision: 1, options: [], generationDefaults: emptyStoryboardDraft() }],
  cells: [{ cellId: 'cell', bookId: 'book', rowId: 'row', columnId: 'visual', value: { kind: 'text', text: 'A bird' }, valueRevision: 1, draft: emptyStoryboardDraft(), draftRevision: 1, revision: 1 }, { cellId: 'note', bookId: 'book', rowId: 'row', columnId: 'notes', value: { kind: 'text', text: 'SECRET NOTE' }, valueRevision: 1, draft: emptyStoryboardDraft(), draftRevision: 1, revision: 1 }],
})
const compiler = () => new StoryboardShotCompiler({ getVersion: async () => undefined, resolveOriginal: async () => undefined, validateModel: async () => ({ capabilityVersion: 'cap/1', diagnostics: [] }) })
describe('Main storyboard shot compiler', () => {
  it('maps motion text and its video slots, all business text and image/audio originals into one shot input',async()=>{
    const doc=fixture(),base=doc.columns[0]!,cell=doc.cells[0]!
    const entries=[{id:'camera',kind:'motion' as const,role:'camera' as const,text:'Slow camera move',media:'video' as const},{id:'sound',kind:'text' as const,role:'sound' as const,text:'Wind and waves',media:undefined},{id:'picture',kind:'image' as const,role:'visual' as const,text:'',media:'image' as const},{id:'audio',kind:'audio' as const,role:'sound' as const,text:'',media:'audio' as const}]
    const columns=entries.map((entry,index)=>({...base,columnId:entry.id,kind:entry.kind,binding:entry.kind==='motion'||entry.kind==='text'?{kind:'prompt' as const,role:entry.role,semanticOrder:200+index}:{kind:'reference' as const,role:entry.media==='audio'?'reference_audio' as const:'reference_image' as const,semanticOrder:200+index}}))
    const cells=entries.map(entry=>({...cell,cellId:entry.id+'-cell',columnId:entry.id,value:entry.kind==='text'?{kind:'text' as const,text:entry.text}:entry.kind==='motion'?{kind:'motion' as const,text:entry.text,slots:[{slotId:entry.id,role:'reference_video' as const,order:0,selectedVersionId:entry.id+'-version',includedInVideoInput:true}]}:{kind:'media' as const,slots:[{slotId:entry.id,role:entry.media==='audio'?'reference_audio' as const:'reference_image' as const,order:0,selectedVersionId:entry.id+'-version',includedInVideoInput:true}]}}))
    const compile=new StoryboardShotCompiler({getVersion:async versionId=>{const entry=entries.find(entry=>entry.id+'-version'===versionId)!;return {versionId,cellId:entry.id+'-cell',origin:'import',createdAt:'now',mediaSource:{contentId:entry.id,mediaKind:entry.media!,name:entry.id,availability:'available'}}},resolveOriginal:async contentId=>({contentId,mediaKind:entries.find(entry=>entry.id===contentId)!.media!,mimeType:'test',sizeBytes:1,sha256:'a'.repeat(64)}),validateModel:async()=>({capabilityVersion:'1',diagnostics:[]})})
    const result=await compile.compile({...doc,columns:[base,...columns],cells:[cell,...cells]},'row',{configuration:{modelConfigId:'target'}})
    expect(result.preview.prompt).toContain('A bird')
    expect(result.preview.prompt).toContain('Slow camera move')
    expect(result.preview.prompt).toContain('Wind and waves')
    expect(result.references.map(ref=>ref.original.mediaKind).sort()).toEqual(['audio','image','video'])
    expect(result.preview.configuration.mode).toBe('reference')
  })
  it('ignores retired book model/mode values and fixes live operations to reference', async()=>{
    const doc=fixture(), withoutTarget=await compiler().compile(doc,'row',{configuration:{mode:'text_only'}})
    expect(withoutTarget.preview.state).toBe('unconfigured')
    expect(withoutTarget.preview.configuration).toMatchObject({mode:'reference'})
    expect(withoutTarget.preview.configuration.modelConfigId).toBeUndefined()
    const chosen=await compiler().compile(doc,'row',{configuration:{modelConfigId:'target-model',mode:'first_frame'}})
    expect(chosen.preview.configuration).toMatchObject({modelConfigId:'target-model',mode:'reference'})
    expect(doc.book.defaults.configuration.modelConfigId).toBe('model')
  })
  it('uses explicit target overrides before shot parameters and target defaults',async()=>{
    const doc=fixture(), column={...doc.columns[0]!,columnId:'duration',kind:'parameter' as const,binding:{kind:'parameter' as const,parameterKey:'durationSeconds' as const}}
    const parameter={...doc.cells[0]!,cellId:'duration-cell',columnId:'duration',value:{kind:'scalar' as const,value:30}}
    const source={...doc,columns:[...doc.columns,column],cells:[...doc.cells,parameter]}
    const defaults={durationSeconds:5,resolution:'720p',aspectRatio:'16:9'}
    expect((await compiler().compile(source,'row',{configuration:{modelConfigId:'target'}},defaults)).preview.configuration.durationSeconds).toBe(30)
    expect((await compiler().compile(source,'row',{configuration:{modelConfigId:'target',durationSeconds:12}},defaults)).preview.configuration.durationSeconds).toBe(12)
    expect(parameter.value.value).toBe(30)
  })
  it('compiles only adopted semantic content in stable order', async () => {
    const result = await compiler().compile(fixture(), 'row', { configuration: { modelConfigId: 'model' } })
    expect(result.preview.prompt).toBe('Style\n\nA bird')
    expect(result.preview.state).toBe('ready')
    expect(result.preview.prompt).not.toContain('SECRET')
  })
  it('ignores display order, names and drafts for semantic staleness', async () => {
    const before = fixture()
    const after = { ...before, columns: [...before.columns].reverse().map(column => ({ ...column, title: 'Renamed' })), cells: before.cells.map(cell => ({ ...cell, draftRevision: 30, draft: { ...cell.draft, prompt: 'different' } })) }
    expect((await compiler().compile(before, 'row')).preview.semanticHash).toBe((await compiler().compile(after, 'row')).preview.semanticHash)
  })
  it('preserves false/zero node overrides without changing source', async () => {
    const document = fixture()
    const result = await compiler().compile(document, 'row', { configuration: { generateAudio: false, seed: 0 } })
    expect(result.preview.configuration).toMatchObject({ generateAudio: false, seed: 0 })
    expect(document.book.defaults.configuration.seed).toBe(9)
  })
  it('rejects deleted source and never fakes model readiness', async () => {
    const doc = fixture()
    await expect(compiler().compile({ ...doc, book: { ...doc.book, deletedAt: 'now' } }, 'row')).rejects.toThrow()
    const output = await compiler().compile({ ...doc, book: { ...doc.book, defaults: { configuration: {} } } }, 'row')
    expect(output.preview.state).toBe('unconfigured')
  })
  it('same effective content restores the same semantic hash after revision growth', async () => {
    const doc = fixture(), changed = { ...doc, book: { ...doc.book, revision: 99 }, cells: doc.cells.map(cell => ({ ...cell, valueRevision: 6 })) }
    const first = await compiler().compile(doc, 'row'), second = await compiler().compile(changed, 'row')
    expect(second.preview.semanticHash).toBe(first.preview.semanticHash)
    expect(second.preview.contextToken).not.toBe(first.preview.contextToken)
  })
})
