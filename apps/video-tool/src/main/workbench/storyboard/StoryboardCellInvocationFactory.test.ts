import { describe, expect, it, vi } from 'vitest'
import type { StoryboardDocument, StoryboardCellDraft } from '../../../shared/workbench/storyboardContracts'
import { storyboardColumnDefinition } from '../../../shared/workbench/storyboardColumnCategories'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { createMainImageExecutionConfiguration } from '../../features/generation/image/ImageGenerationRequestPreparerSnapshot'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
vi.mock('../../features/generation/GenerationCatalogCapabilityResolver', () => ({ resolveGenerationCatalogCapabilityForIdentity: vi.fn() }))
vi.mock('../../images/readBoundedRegularFile', () => ({ readBoundedRegularFile: vi.fn(async () => new Uint8Array([1])) }))
type Mutable<T> = { -readonly [P in keyof T]: Mutable<T[P]> }
function fixture(adapterId: 'kling.image-expand' | 'kling.subject-completion' | 'volcengine.ark-images', prompt = '', parameters = {}, patch: Partial<StoryboardCellDraft> = {}, upstreamModel = adapterId === 'volcengine.ark-images' ? 'doubao-seedream-5-0-pro-260628' : adapterId.slice(6)) {
  const model = { id: 'model', mediaKind: 'image', providerConnectionId: 'connection', upstreamModel }
  const target = { bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' }, hash = 'a'.repeat(64)
  const draft = { ...emptyStoryboardDraft(), prompt, parameters, modelConfigId: 'model', mediaSelections: ['slot'], ...patch }
  const document = { book: { bookId: 'book', defaults: { configuration: {} }, globalContext: '', structureRevision: 1, defaultsRevision: 1 }, rows: [{ rowId: 'row', revision: 0 }], columns: [{ columnId: 'column', kind: 'image', generationDefaults: emptyStoryboardDraft() }], cells: [{ ...target, value: { kind: 'media', slots: [{ slotId: 'slot', selectedVersionId: 'version' }] }, draft, valueRevision: 1, draftRevision: 0 }] } as unknown as StoryboardDocument
  const execution = createMainImageExecutionConfiguration({ providerProfileId: 'profile', modelConfigId: 'model', providerConnectionId: 'connection', adapterId, contractVersion: 1, upstreamModel: model.upstreamModel, capabilitySchemaId: 'image', capabilityValues: { referenceImage: true, textToImage: adapterId === 'volcengine.ark-images' } })
  vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({ providerId: 'profile', modelId: model.upstreamModel, outputMediaKind: 'image', acceptedInputMediaKinds: ['image'], executionConfiguration: execution, ...(adapterId === 'volcengine.ark-images' ? {imageSizing:{supportedSizes:['2048x2048'],defaultSize2k:'2048x2048'}} : {imagePromptRequirement:adapterId === 'kling.subject-completion' ? 'none' as const : 'optional' as const}) })
  const deps = { store: { workbench: vi.fn(async (call: { type: string }) => call.type === 'getStoryboardBook' ? document : { cellId: 'cell', versionId: 'version', mediaSource: { contentId: 'content', mediaKind: 'image', availability: 'available' } }) }, library: { initialize: vi.fn(async () => {}), managed: { resolve: vi.fn(async () => ({ filePath: 'isolated-fixture', content: { id: 'content', contentKind: 'image', sha256: hash, mimeType: 'image/png', originalName: 'image.png' } })) } }, catalog: vi.fn(async () => ({ mediaModelConfigs: [model], providerConnections: [{ id: 'connection', providerProfileId: 'profile' }] })), image: { persistInput: vi.fn(async () => ({ kind: 'managed_input', inputId: hash, contentIdentity: 'sha256:' + hash, contentHash: hash, mimeType: 'image/png', width: 1, height: 1, sizeBytes: 1 })) } } as unknown as StoryboardInvocationDependencies
  return { factory: new StoryboardCellInvocationFactory(deps), target, document: document as Mutable<StoryboardDocument>, deps }
}
describe('Storyboard native source-defined image compilation', () => {
  it.each([
    ['subject_reference', 'subject_prompt'], ['scene_reference', 'scene_prompt'],
    ['storyboard_visual_reference', 'storyboard_visual_prompt'],
  ] as const)('freezes the paired body and revision for %s until manually overridden', async (target, source) => {
    const f = fixture('volcengine.ark-images', '', {}, { mediaSelections: [] })
    const { columns, cells } = f.document
    Object.assign(columns[0]!, storyboardColumnDefinition(target))
    columns.push({ ...columns[0]!, ...storyboardColumnDefinition(source, 'Renamed'), columnId: 'paired', options: [] })
    const paired = { ...cells[0]!, columnId: 'paired', cellId: 'paired-cell', value: { kind: 'text' as const, text: 'Adopted prompt' }, valueRevision: 5, draft: { ...cells[0]!.draft, prompt: 'Unadopted' } }
    cells.push(paired)
    const first = await f.factory.prepare(f.target)
    expect(first.inputSnapshot.prompt).toEqual('Adopted prompt')
    expect(first.dependencyGuard.cells).toContainEqual({ cellId: 'paired-cell', expectedValueRevision: 5 })
    paired.value.text = 'Revised prompt'
    paired.valueRevision++
    const next = await f.factory.prepare(f.target)
    expect(next.inputSnapshot.prompt).toEqual('Revised prompt')
    expect(next.contextToken).not.toEqual(first.contextToken)
    cells[0]!.draft.prompt = 'My own draft'
    const edited = await f.factory.prepare(f.target)
    expect(edited.inputSnapshot.prompt).toEqual('My own draft')
    expect(edited.dependencyGuard.cells).toHaveLength(1)
    cells[0]!.draft.prompt = ''
    cells[0]!.draft.promptCleared = true
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_prompt_invalid' })
  })
  it('compiles original document and image references in visible order without flattening PDF visuals into old text', async () => {
    const f=fixture('kling.image-expand','Use both materials',{}, {mediaSelections:[],references:[
      {referenceId:'document',order:1,source:{kind:'document',contentId:'pdf-original',textContentId:'pdf-text',name:'Reference.pdf'}},
      {referenceId:'image',order:0,source:{kind:'managed',contentId:'image-original',mediaKind:'image',name:'Reference.png'}},
    ]})
    f.document.columns[0]!.kind='text'
    const catalog=await f.deps.catalog()
    Object.assign(f.deps,{catalog:async()=>({...catalog,mediaModelConfigs:catalog.mediaModelConfigs.map(model=>({...model,mediaKind:'text'}))})})
    vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({providerId:'profile',modelId:'gpt-6.1-sol',outputMediaKind:'text',acceptedInputMediaKinds:['image']})
    const importInput=vi.fn(async(input:{kind:string;name:string})=>({kind:input.kind,name:input.name})),prepareStandalone=vi.fn(async input=>({inputSnapshot:input,configurationSnapshot:{modelConfigId:'model'}}))
    Object.assign(f.deps,{text:{importInput,prepareStandalone},library:{initialize:async()=>{},managed:{resolve:async(id:string)=>({filePath:id,content:{id,contentKind:id==='image-original'?'image':id==='pdf-text'?'text':'file',mimeType:id==='image-original'?'image/png':'application/pdf',originalName:id==='image-original'?'Reference.png':'Reference.pdf'}})}}})
    const prepared=await f.factory.prepare(f.target)
    expect(importInput.mock.calls.map(([input])=>[input.kind,input.name])).toEqual([['image','Reference.png'],['document','Reference.pdf']])
    expect(prepareStandalone.mock.calls[0]![0]).toMatchObject({attachments:[{kind:'image',name:'Reference.png'},{kind:'document',name:'Reference.pdf'}],documentText:''})
    expect(prepared.contentIds).toEqual(['image-original','pdf-original','pdf-text'])
    expect(prepared.adoptionColumnSemantics).toHaveLength(1)
  })
  it.each(['kling.image-expand', 'kling.subject-completion'] as const)('preserves %s binding with no fabricated model or fixed-size intent', async adapter => {
    const f = fixture(adapter), result = await f.factory.prepare(f.target)
    expect(result.configurationSnapshot).toMatchObject({ adapterId: adapter, upstreamModel: adapter.slice(6), size: '1024x1024', count: 1 })
    expect(result.configurationSnapshot.aspectRatio).toBeUndefined()
    expect(result.configurationSnapshot.providerSize).toBeUndefined()
    expect(result.inputSnapshot.prompt).toBe('')
  })
  it('rejects prompt on promptless completion rather than silently dropping it', async () => {
    const f = fixture('kling.subject-completion', 'do not drop')
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_prompt_invalid' })
  })
  it('rejects invented geometry and output-count options', async () => {
    const geometry = fixture('kling.image-expand', '', { aspectRatio: '16:9' })
    await expect(geometry.factory.prepare(geometry.target)).rejects.toMatchObject({ code: 'storyboard_parameter_invalid' })
    const count = fixture('kling.subject-completion', '', { count: 2 })
    await expect(count.factory.prepare(count.target)).rejects.toMatchObject({ code: 'storyboard_parameter_invalid' })
  })
  it('freezes the same visible image advanced controls and independent references used by the shared composer', async () => {
    const f = fixture('kling.image-expand', '', {}, { mediaSelections: [], references: [{ referenceId: 'managed-reference', order: 0, source: { kind: 'managed', contentId: 'content', mediaKind: 'image', name: 'reference.png' } }], imageAdvancedOptions: { expansionLeft: 0.5, expansionRight: 1, watermark: false } })
    const result = await f.factory.prepare(f.target)
    expect(result.configurationSnapshot.advancedOptions).toEqual({ expansionLeft: 0.5, expansionRight: 1, watermark: false })
    expect(result.inputSnapshot.mode).toMatchObject({ type: 'image_to_image', input: { kind: 'managed_input' } })
    expect(result.contentIds).toEqual(['content'])
  })
  it.each([false, true])('preserves mixed managed/book/library material order, primary image and stable slots (legacy selections: %s)', async legacy => {
    const f = fixture('volcengine.ark-images', 'Use the visible reference order', {}, {
      mediaSelections: legacy ? ['legacy-e', 'legacy-d'] : [],
      references: [
        { referenceId: 'library-c', order: 2, source: { kind: 'library', contentId: 'content-c', mediaKind: 'image', name: 'C.png', entryId: 'entry-c', placementId: 'placement-c' } },
        { referenceId: 'book-b', order: 1, source: { kind: 'storyboard_media', cellId: 'cell', slotId: 'slot-b' } },
        { referenceId: 'managed-a', order: 0, source: { kind: 'managed', contentId: 'content-a', mediaKind: 'image', name: 'A.png' } },
      ],
    })
    f.document.cells[0]!.value = { kind: 'media', slots: [
      { slotId: 'legacy-d', selectedVersionId: 'version-d', role: 'reference_image', order: 0, includedInVideoInput: true },
      { slotId: 'slot-b', selectedVersionId: 'version-b', role: 'subject', order: 20, includedInVideoInput: true },
      { slotId: 'legacy-e', selectedVersionId: 'version-e', role: 'reference_image', order: 3, includedInVideoInput: true },
    ] }
    const adoptedBefore = structuredClone(f.document.cells[0]!.value)
    const workbench = vi.fn(async (call: { type: string; input: { versionId?: string } }) => call.type === 'getStoryboardBook' ? f.document : { versionId: call.input.versionId, cellId: 'cell', mediaSource: { contentId: call.input.versionId!.replace('version-', 'content-'), mediaKind: 'image', availability: 'available' } })
    const hashFor = (id: string) => id.slice(-1).repeat(64)
    const resolve = vi.fn(async (id: string) => ({ filePath: id, content: { id, contentKind: 'image', sha256: hashFor(id), mimeType: 'image/png', originalName: id + '.png' } }))
    const persistInput = vi.fn(async (input: { bytes: Uint8Array }) => {
      const hash = String.fromCharCode(input.bytes[0]!).repeat(64)
      return { kind: 'managed_input', inputId: hash, contentIdentity: 'sha256:' + hash, contentHash: hash, mimeType: 'image/png', width: 1, height: 1, sizeBytes: 1 }
    })
    Object.assign(f.deps, { store: { workbench }, library: { initialize: async () => {}, managed: { resolve } }, image: { persistInput } })
    vi.mocked(readBoundedRegularFile).mockImplementation(async path => Buffer.from(path.slice(-1)))
    try {
      const result = await f.factory.prepare(f.target), expected = ['content-a', 'content-b', 'content-c', ...(legacy ? ['content-e', 'content-d'] : [])]
      expect(result.contentIds).toEqual(expected)
      expect(resolve.mock.calls.map(([id]) => id)).toEqual(expected)
      expect(result.inputSnapshot.mode).toMatchObject({ type: 'image_to_image', input: { contentHash: hashFor(expected[0]!) }, additionalInputs: expected.slice(1).map(id => ({ contentHash: hashFor(id) })) })
      expect(workbench.mock.calls.filter(([call]) => call.type === 'getStoryboardVersion').map(([call]) => call.input)).toEqual(['version-b', ...(legacy ? ['version-e', 'version-d'] : [])].map(versionId => ({ versionId, cellId: 'cell' })))
      expect(result.dependencyGuard.cells).toContainEqual({ cellId: 'cell', expectedValueRevision: 1, expectedDraftRevision: 0 })
      expect(f.document.cells[0]!.value).toEqual(adoptedBefore)
      if (legacy) {
        f.document.cells[0]!.draft.references = []
        const oldDraft = await f.factory.prepare(f.target)
        expect(oldDraft.contentIds).toEqual(['content-e', 'content-d'])
        expect(oldDraft.inputSnapshot.mode).toMatchObject({ input: { contentHash: hashFor('content-e') }, additionalInputs: [{ contentHash: hashFor('content-d') }] })
        expect(f.document.cells[0]!.value).toEqual(adoptedBefore)
      }
    } finally { vi.mocked(readBoundedRegularFile).mockResolvedValue(Buffer.from([1])) }
  })
  it('rejects advanced controls unsupported by the chosen exact model instead of ignoring them', async () => {
    const f = fixture('kling.subject-completion', '', {}, { imageAdvancedOptions: { expansionLeft: 1 } })
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_parameter_invalid' })
  })
  it('does not execute hidden legacy book or column defaults after the one-time migration', async () => {
    const f = fixture('kling.image-expand')
    f.document.book.defaults.imageModelConfigId = 'model'
    f.document.columns[0]!.generationDefaults.modelConfigId = 'model'
    f.document.columns[0]!.generationDefaults.parameters.aspectRatio = '16:9'
    delete f.document.cells[0]!.draft.modelConfigId
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_model_required' })
    f.document.cells[0]!.draft.modelConfigId = 'model'
    await expect(f.factory.prepare(f.target)).resolves.toMatchObject({ configurationSnapshot: { size: '1024x1024' } })
  })
  it('derives image mode from current references without a hidden legacy mode blocking submission', async () => {
    const f = fixture('kling.image-expand', '', {}, { mode: 'text_to_image' })
    await expect(f.factory.prepare(f.target)).resolves.toMatchObject({ inputSnapshot: { mode: { type: 'image_to_image' } } })
  })
  it.each(['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'])('freezes promptless single-reference layer decomposition for the exact Canvas-supported %s contract', async upstreamModel => {
    const advancedOptions={layerDecomposition:true,layerResolution:'1.5K' as const,background:'transparent' as const}
    const f=fixture('volcengine.ark-images','',{}, {imageAdvancedOptions:advancedOptions},upstreamModel)
    const result=await f.factory.prepare(f.target)
    expect(result.inputSnapshot).toMatchObject({prompt:'',mode:{type:'image_to_image',input:{kind:'managed_input'}}})
    expect(result.configurationSnapshot).toMatchObject({adapterId:'volcengine.ark-images',upstreamModel,advancedOptions})
    expect(result.contentIds).toEqual(['content'])
    expect(f.document.cells[0]!.draft.imageAdvancedOptions).toEqual(advancedOptions)
  })
  it('keeps ordinary Seedream prompts required and refuses promptless decomposition without exactly one original', async () => {
    for(const patch of [{},{imageAdvancedOptions:{layerDecomposition:false}},{imageAdvancedOptions:{layerDecomposition:true},mediaSelections:[]}]){
      const f=fixture('volcengine.ark-images','',{},patch)
      await expect(f.factory.prepare(f.target)).rejects.toMatchObject({code:'storyboard_prompt_invalid'})
    }
    const older=fixture('volcengine.ark-images','',{}, {imageAdvancedOptions:{layerDecomposition:true}},'doubao-seedream-4-5-251128')
    await expect(older.factory.prepare(older.target)).rejects.toMatchObject({code:'storyboard_prompt_invalid'})
  })
  it('uses application default B over retained legacy A, requires a default when absent, and preserves an explicit migrated choice', async () => {
    const f = fixture('kling.image-expand')
    f.document.book.defaults.imageModelConfigId = 'legacy-a'
    f.document.columns[0]!.generationDefaults.modelConfigId = 'legacy-a'
    delete f.document.cells[0]!.draft.modelConfigId
    const catalog = await f.deps.catalog()
    vi.mocked(f.deps.catalog).mockResolvedValue({ ...catalog, defaults: { defaultImageModelId: 'model' } })
    await expect(f.factory.prepare(f.target)).resolves.toMatchObject({ configurationSnapshot: { modelConfigId: 'model' } })
    vi.mocked(f.deps.catalog).mockResolvedValue({ ...catalog, defaults: {} })
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_model_required' })
    f.document.cells[0]!.draft.modelConfigId = 'model'
    vi.mocked(f.deps.catalog).mockResolvedValue({ ...catalog, defaults: { defaultImageModelId: 'other-default' } })
    await expect(f.factory.prepare(f.target)).resolves.toMatchObject({ configurationSnapshot: { modelConfigId: 'model' } })
  })
  it('projects a legacy generic audio default only into its reviewed intent, matching the public catalog', async () => {
    const f = fixture('kling.image-expand', 'Speak', {}, { mediaSelections: [], mode: 'speech' })
    f.document.columns[0]!.kind = 'audio'
    delete f.document.cells[0]!.draft.modelConfigId
    const catalog = await f.deps.catalog()
    const audio = { ...catalog.mediaModelConfigs[0]!, id: 'legacy-speech', mediaKind: 'audio' as const, adapterId: 'minimax.speech', upstreamModel: 'speech-2.8-hd' }
    vi.mocked(f.deps.catalog).mockResolvedValue({ ...catalog, mediaModelConfigs: [audio], defaults: { defaultAudioModelId: audio.id } })
    const resolveAudio = vi.fn(async () => { throw new Error('selected-reviewed-legacy-speech') })
    Object.assign(f.deps, { resolveAudioBinding: resolveAudio })
    await expect(f.factory.prepare(f.target)).rejects.toThrow('selected-reviewed-legacy-speech')
    expect(resolveAudio).toHaveBeenCalledWith(audio.id)
    resolveAudio.mockClear()
    f.document.cells[0]!.draft.mode = 'music'
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_model_required' })
    expect(resolveAudio).not.toHaveBeenCalled()
  })
  it('freezes structured sound-effect controls, retains legacy parameters and rejects incompatible mode or references', async () => {
    const f = fixture('kling.image-expand', 'Rain on a metal roof', { duration: 4.5 }, {
      mediaSelections: [], mode: 'text_to_sound',
      audioContent: { lyrics: 'Dormant song draft', instrumental: false, musicInputMode: 'lyrics' },
      audioParameterState: { schemaId: 'kling_text_to_audio_v1', values: { format: 'wav', duration: 7.3 } },
    })
    f.document.columns[0]!.kind = 'audio'
    const binding = { modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection', adapterId: 'kling.text-to-audio', contractVersion: 1, mediaKind: 'audio', upstreamModel: 'kling-text-to-audio', endpointSchemaId: 'endpoint.kling.v1', endpointConfig: {}, credentials: { apiKey: 'synthetic-fixture' }, capabilitySchemaId: 'capability.kling.text-to-audio.v1', capabilityValues: { operation: 'audio_generation', maxInputChars: 200, maxOutputDurationSeconds: 10, maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false } }
    const catalog = await f.deps.catalog()
    vi.mocked(f.deps.catalog).mockResolvedValue({ ...catalog, mediaModelConfigs: [{ ...catalog.mediaModelConfigs[0]!, mediaKind: 'audio', upstreamModel: binding.upstreamModel, adapterId: binding.adapterId, contractVersion: 1, capabilitySchemaId: binding.capabilitySchemaId, capabilityValues: binding.capabilityValues }] })
    vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({ providerId: 'profile', modelId: binding.upstreamModel, outputMediaKind: 'audio', acceptedInputMediaKinds: [] })
    Object.assign(f.deps, { resolveAudioBinding: async () => binding })
    const frozen = await f.factory.prepare(f.target)
    expect(frozen.inputSnapshot).toMatchObject({ creation: { intent: 'text_to_sound' }, parameterState: { schemaId: 'kling_text_to_audio_v1', values: { format: 'wav', duration: 7.3 } }, references: [] })
    expect(frozen.inputSnapshot.creation).toEqual({ intent: 'text_to_sound' })
    expect(frozen.configurationSnapshot).toMatchObject({ parameterState: { values: { format: 'wav', duration: 7.3 } } })
    expect(f.document.cells[0]!.draft.audioContent?.lyrics).toBe('Dormant song draft')
    delete f.document.cells[0]!.draft.audioParameterState
    await expect(f.factory.prepare(f.target)).resolves.toMatchObject({ inputSnapshot: { parameterState: { values: { format: 'mp3', duration: 4.5 } } } })
    f.document.cells[0]!.draft.mode = 'music'
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_mode_unsupported' })
    f.document.cells[0]!.draft.mode = 'text_to_sound'
    f.document.cells[0]!.draft.references = [{ referenceId: 'unsupported-image', order: 0, source: { kind: 'managed', contentId: 'content', mediaKind: 'image', name: 'Image is not a sound-effect input.png' } }]
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_reference_unsupported' })
  })
})
