import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AudioParameterControlProjection } from '../../../../shared/ipc/audioParameterSchema'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import type { StoryboardCell, StoryboardCellDraft, StoryboardColumn } from '../../../../shared/workbench/storyboardContracts'
import { StoryboardGenerationContent, StoryboardGenerationParameters, patchStoryboardAudioDraft, patchStoryboardImageDraft, storyboardAudioComposerValue, storyboardDraftReferenceMediaKinds, storyboardImageComposerValue } from './StoryboardGenerationParameters'
import { audioModeChangePatch } from '../../components/workflow/AudioGenerationContentControls'
import { audioModelOptionsFromCatalog } from '../../components/workflow/audioGenerationController'

const controls: readonly AudioParameterControlProjection[] = [
  {
    key: 'format',
    kind: 'select',
    label: 'audio.parameter.format',
    defaultValue: 'mp3',
    options: [
      { value: 'mp3', label: 'mp3' },
      { value: 'wav', label: 'wav' },
    ],
  },
  {
    key: 'voiceId',
    kind: 'select',
    label: 'audio.parameter.voiceId',
    defaultValue: 'male-qn-qingse',
    options: [
      { value: 'male-qn-qingse', label: '青涩青年音色', kind: 'system' },
      { value: 'custom-voice', label: '我的定制音色', kind: 'cloned' },
      { value: 'private-voice', label: 'Private narrator', kind: 'designed' },
    ],
  },
  {
    key: 'sampleRate',
    kind: 'select',
    label: 'audio.parameter.sampleRate',
    defaultValue: 24000,
    options: [
      { value: 24000, label: '24000' },
      { value: 48000, label: '48000' },
    ],
  },
  {
    key: 'pitch',
    kind: 'slider',
    label: 'audio.parameter.pitch',
    defaultValue: 1,
    min: -12,
    max: 12,
    step: 1,
  },
  {
    key: 'enableSubtitle',
    kind: 'toggle',
    label: 'audio.parameter.enableSubtitle',
    defaultValue: true,
  },
  {
    key: 'vendorMode',
    kind: 'select',
    label: 'Provider mode',
    defaultValue: 'untouched',
    options: [{ value: 'untouched', label: 'Custom mode label' }],
  },
]

const model: RendererGenerationRuntimeModelDto = {
  modelConfigId: 'audio-fixture',
  mediaKind: 'audio',
  display: { groupLabel: 'Fixture', modelLabel: 'Audio fixture' },
  readiness: 'ready',
  surfaces: { chat: 'ready', canvas: 'ready' },
  capabilities: {
    audioIntent: 'speech',
    maxInputChars: 4096,
    parameterSchema: {
      modelConfigId: 'audio-fixture',
      schemaId: 'audio-fixture-v1',
      controls,
      legacyDisplayBindings: [],
    },
  },
}

const draft: StoryboardCellDraft = {
  prompt: 'Keep this draft',
  parameters: { format: 'wav', voiceId: 'custom-voice', sampleRate: 48000, pitch: 0, enableSubtitle: false },
  contextSelections: [],
  mediaSelections: [],
}

describe('Storyboard controlled generation host adapters', () => {
  const catalog = { schemaVersion: 1 as const, models: [model], defaults: { audio: model.modelConfigId }, retiredModels: [] }
  it.each(['zh', 'en'] as const)('uses shared audio identity controls without mutating legacy draft values in %s', language => {
    const onChange = vi.fn(), before = structuredClone({ model, draft })
    const html = renderToStaticMarkup(<StoryboardGenerationContent catalog={catalog} model={model} draft={draft} language={language}
      disabled={false} contextKey="book:cell:audio" prompt={<textarea aria-label="Prompt" />} references={null} submit={<button>Generate</button>} onChange={onChange} />)
    expect(html).toContain('workflow-node-parameter-row--audio')
    expect(html).toContain('data-composer-variant="canvas"')
    expect(html).toContain('我的定制音色')
    expect(html).not.toContain('audio.parameter.')
    expect(html).not.toContain('Director')
    expect(html).not.toContain('Reference role')
    expect({ model, draft }).toEqual(before)
    expect(onChange).not.toHaveBeenCalled()
  })
  it('persists all visible structured audio fields and restores independent music drafts without Canvas references', () => {
    const options = audioModelOptionsFromCatalog(catalog)
    const current = { ...draft, modelConfigId: model.modelConfigId, mode: 'speech', audioParameterState: { schemaId: 'audio-fixture-v1', values: { voiceId: 'custom-voice', pitch: 0 } } }
    const musicPatch = audioModeChangePatch(storyboardAudioComposerValue(current, model.modelConfigId), options, 'music')
    const music = patchStoryboardAudioDraft(current, musicPatch)
    expect(music.mode).toBe('music')
    expect(music.modelConfigId).toBeUndefined()
    expect(music.audioModeDrafts?.speech).toMatchObject({ prompt: current.prompt, modelConfigId: model.modelConfigId, parameterState: current.audioParameterState })
    const edited = patchStoryboardAudioDraft(music, { audioContent: { musicInputMode: 'lyrics', lyrics: '完整歌词\n第二行', instrumental: false, modePrompts: { speech: 'Speech draft', music: 'Music draft' } } })
    const restored = patchStoryboardAudioDraft(edited, audioModeChangePatch(storyboardAudioComposerValue(edited), options, 'speech'))
    expect(restored.modelConfigId).toBe(model.modelConfigId)
    expect(restored.audioParameterState).toEqual(current.audioParameterState)
    expect(restored.audioContent?.lyrics).toBe('完整歌词\n第二行')
    expect(restored.audioContent?.musicInputMode).toBe('lyrics')
    expect(restored.audioModeDrafts?.speech?.audioReferenceAssets).toBeUndefined()
  })
  it('maps every shared image output control to the acknowledged draft while preserving stable references and text', () => {
    const source = { ...draft, references: [{ referenceId: 'ref-a', order: 0, source: { kind: 'managed' as const, contentId: 'original', mediaKind: 'image' as const, name: 'Reference' } }] }
    const next = patchStoryboardImageDraft(source, { modelConfigId: 'image-2', aspectRatio: '16:9', resolutionTier: '4k', quality: 'high', count: 2, outputFormat: 'webp', advancedOptions: { seed: 0, watermark: false } })
    expect(next.parameters).toMatchObject({ aspectRatio: '16:9', resolution: '4k', quality: 'high', count: 2, outputFormat: 'webp' })
    expect(next.imageAdvancedOptions).toEqual({ seed: 0, watermark: false })
    expect(next.references).toBe(source.references)
    expect(next.prompt).toBe(source.prompt)
    expect(source.parameters).not.toHaveProperty('aspectRatio')
  })
  it('derives the exact shared image size from the saved ratio and resolution rather than a stale hidden size', () => {
    const imageModel: Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'image' }> = {
      ...model, mediaKind: 'image', modelConfigId: 'image-fixture', capabilities: {
        textToImage: true, referenceImage: true, maskedEdit: false, maxReferenceImages: 4, supportedSizes: ['3840x2160'],
        supportedQualities: ['auto', 'high'], supportedFormats: ['png', 'webp'], maxOutputCount: 4,
        sizeSelections: [{ aspectRatio: '16:9', resolutionTier: '4k', size: '3840x2160', available: true, experimental: false }],
      },
    }
    const saved = patchStoryboardImageDraft(draft, { aspectRatio: '16:9', resolutionTier: '4k', size: '3840x2160' })
    expect(saved.parameters).toEqual({ ...draft.parameters, aspectRatio: '16:9', resolution: '4k' })
    expect(storyboardImageComposerValue(saved, imageModel)).toMatchObject({ aspectRatio: '16:9', resolutionTier: '4k', size: '3840x2160' })
  })
  it('resolves actual stable source kinds and ignores book text as an image input', () => {
    const columns: StoryboardColumn[] = (['image', 'audio', 'video'] as const).map(kind => ({
      bookId: 'book', columnId: kind, title: kind, kind, revision: 1, options: [], binding: { kind: 'record_only' }, generationDefaults: draft,
    }))
    const cells: StoryboardCell[] = columns.map(column => ({ bookId: 'book', rowId: 'row', columnId: column.columnId, cellId: column.columnId + '-source',
      revision: 1, valueRevision: 1, draftRevision: 1, draft,
      value: { kind: 'media', slots: [{ slotId: column.columnId + '-slot', selectedVersionId: column.columnId + '-version',
        role: column.kind === 'audio' ? 'reference_audio' : column.kind === 'video' ? 'reference_video' : 'reference_image', order: 0, includedInVideoInput: false }] },
    }))
    const document = { cells, columns }
    const textOnly: StoryboardCellDraft = { ...draft, references: [{ referenceId: 'context', order: 0, source: { kind: 'storyboard_context', cellId: 'text-cell' } }] }
    expect(storyboardDraftReferenceMediaKinds(textOnly, document)).toEqual([])
    const imageOnly = { ...textOnly, mediaSelections: ['image-slot'] }
    expect(storyboardDraftReferenceMediaKinds(imageOnly, document)).toEqual(['image'])
    const mixed: StoryboardCellDraft = { ...imageOnly, references: [...textOnly.references!,
      { referenceId: 'book-audio', order: 1, source: { kind: 'storyboard_media', cellId: 'audio-source', slotId: 'audio-slot' } },
      { referenceId: 'local-video', order: 2, source: { kind: 'managed', contentId: 'video-original', mediaKind: 'video', name: 'Video' } },
    ] }
    expect(new Set(storyboardDraftReferenceMediaKinds(mixed, document))).toEqual(new Set(['image', 'audio', 'video']))
    const wrongOwner: StoryboardCellDraft = { ...draft, references: [{ referenceId: 'wrong', order: 0, source: { kind: 'storyboard_media', cellId: 'image-source', slotId: 'audio-slot' } }] }
    expect(storyboardDraftReferenceMediaKinds(wrongOwner, document)).toEqual([])
  })
  it.each([
    ['reference_video', 'video'], ['reference_audio', 'audio'], ['first_frame', 'image'], ['last_frame', 'image'],
    ['reference_image', 'image'], ['subject', 'image'], ['scene', 'image'], ['style', 'image'],
  ] as const)('resolves a motion source by its stable %s slot role as %s', (role, mediaKind) => {
    const column: StoryboardColumn = { bookId: 'book', columnId: 'motion', title: '运镜', kind: 'motion', revision: 1,
      options: [], binding: { kind: 'record_only' }, generationDefaults: draft }
    const source: StoryboardCell = { bookId: 'book', rowId: 'row', columnId: column.columnId, cellId: 'motion-source',
      revision: 1, valueRevision: 1, draftRevision: 1, draft,
      value: { kind: 'motion', text: 'Camera motion', slots: [{ slotId: 'stable-slot', role, order: 0, includedInVideoInput: false }] } }
    const document = { columns: [column], cells: [source] }
    const current: StoryboardCellDraft = { ...draft, references: [{ referenceId: 'motion-reference', order: 0,
      source: { kind: 'storyboard_media', cellId: source.cellId, slotId: 'stable-slot' } }] }
    expect(storyboardDraftReferenceMediaKinds(current, document)).toEqual([mediaKind])
    expect(storyboardDraftReferenceMediaKinds({ ...draft, mediaSelections: ['stable-slot'] }, document)).toEqual([mediaKind])
  })
  it('matches the selected slot within mixed motion media and rejects a slot from another owner', () => {
    const column: StoryboardColumn = { bookId: 'book', columnId: 'motion', title: '运镜', kind: 'motion', revision: 1,
      options: [], binding: { kind: 'record_only' }, generationDefaults: draft }
    const source: StoryboardCell = { bookId: 'book', rowId: 'row', columnId: column.columnId, cellId: 'motion-source',
      revision: 1, valueRevision: 1, draftRevision: 1, draft,
      value: { kind: 'motion', text: '', slots: [
        { slotId: 'old-image', role: 'subject', order: 0, includedInVideoInput: false },
        { slotId: 'new-video', role: 'reference_video', order: 1, includedInVideoInput: false },
        { slotId: 'audio', role: 'reference_audio', order: 2, includedInVideoInput: false },
      ] } }
    const document = { columns: [column], cells: [source] }
    const current: StoryboardCellDraft = { ...draft, mediaSelections: ['old-image'], references: [
      { referenceId: 'video', order: 0, source: { kind: 'storyboard_media', cellId: source.cellId, slotId: 'new-video' } },
      { referenceId: 'wrong-owner', order: 1, source: { kind: 'storyboard_media', cellId: 'other-cell', slotId: 'audio' } },
    ] }
    expect(storyboardDraftReferenceMediaKinds(current, document)).toEqual(['video', 'image'])
  })
  it.each(['image', 'audio', 'video', 'motion'] as const)('retains the legacy column fallback for a %s postproduction slot', kind => {
    const column: StoryboardColumn = { bookId: 'book', columnId: kind, title: 'Legacy media', kind, revision: 1,
      options: [], binding: { kind: 'record_only' }, generationDefaults: draft }
    const source: StoryboardCell = { bookId: 'book', rowId: 'row', columnId: kind, cellId: 'legacy-source',
      revision: 1, valueRevision: 1, draftRevision: 1, draft,
      value: { kind: 'media', slots: [{ slotId: 'legacy-slot', role: 'postproduction', order: 0, includedInVideoInput: false }] } }
    expect(storyboardDraftReferenceMediaKinds({ ...draft, mediaSelections: ['legacy-slot'] }, { columns: [column], cells: [source] }))
      .toEqual([kind === 'motion' ? 'image' : kind])
  })
})

describe('Storyboard text settings remain focused on generation parameters', () => {
  it.each(['zh', 'en'] as const)('offers explicit audio processing in %s without changing saved media settings on open', language => {
    const textModel: RendererGenerationRuntimeModelDto = { modelConfigId: 'sol', mediaKind: 'text', readiness: 'ready',
      display: { modelLabel: 'gpt-6.1-sol', groupLabel: 'Provider label' }, surfaces: { chat: 'ready', canvas: 'ready' },
      capabilities: { supportsImageInput: true, maxInputChars: 4096 } }
    const retained: StoryboardCellDraft = { ...draft, modelConfigId: 'sol', parameters: { temperature: 0.7, maxTokens: 400,
      audioProcessing: 'transcription', videoProcessing: 'frame-analysis', videoStartSeconds: 2, videoEndSeconds: 9, videoMaxFrames: 3 },
      references: [{ referenceId: 'original-video', order: 0, source: { kind: 'managed', contentId: 'original', mediaKind: 'video', name: 'Retained original' } }] }
    const before = structuredClone(retained), change = vi.fn()
    const html = renderToStaticMarkup(<StoryboardGenerationParameters model={textModel} draft={retained} language={language}
      referenceMediaKinds={['audio', 'video']} onChange={change} />)
    expect(html).toContain('value="0.7"')
    expect(html).toContain('value="400"')
    expect(html).toContain('text-audio-processing-fields')
    expect(html).not.toMatch(/视频参考|抽帧|Video references|Sampling|video-processing/iu)
    expect(retained).toEqual(before)
    expect(change).not.toHaveBeenCalled()
  })
})

describe('Storyboard video cell parameter projection', () => {
  const videoModel: Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'video' }> = {
    modelConfigId: 'exact-video-model', mediaKind: 'video', readiness: 'ready', display: { groupLabel: 'Fixture', modelLabel: 'Exact video' },
    surfaces: { chat: 'ready', canvas: 'ready' }, capabilities: {
      supportedRatios: ['16:9', '9:16'], supportedResolutions: ['720p', '1080p'], durationMin: 4, durationMax: 15, allowSmartDuration: true,
      supportsAudio: true, supportsWebSearch: false, supportsLastFrame: false, supportsOmniReference: true, supportsFirstFrame: true,
      supportsFirstLastFrame: true, supportsSeed: true, operations: { text_only: 'ready', first_frame: 'ready', first_last_frame: 'ready', reference: 'ready', edit: 'ready' },
    },
  }
  it('renders video identity controls for an empty video cell and disables every video parameter while busy', () => {
    const change=vi.fn()
    const empty=renderToStaticMarkup(<StoryboardGenerationContent catalog={{schemaVersion:1,models:[videoModel],defaults:{},retiredModels:[]}} draft={draft} language="en" disabled={false} prompt={null} references={null} submit={null} contextKey="book:cell:video" onChange={change}/>)
    expect(empty).toContain('Choose video model')
    expect(empty).toContain('Video settings')
    expect(empty).not.toContain('Text settings')
    const busy=renderToStaticMarkup(<StoryboardGenerationParameters model={videoModel} draft={{...draft,mode:'reference'}} language="en" disabled onChange={change}/>)
    const controls=busy.match(/<(?:select|input)\b[^>]*>/gu)??[]
    expect(controls.length).toBeGreaterThan(4)
    expect(controls.every(control=>control.includes('disabled=""'))).toBe(true)
    expect(change).not.toHaveBeenCalled()
  })
  it('keeps explicit false/zero and book inheritance, while excluding unsupported advanced cell controls', () => {
    const videoDraft = { ...draft, prompt: 'Video instruction', parameters: { seed: 0, generateAudio: false } }
    const change = vi.fn(), before = structuredClone(videoDraft)
    const html = renderToStaticMarkup(<StoryboardGenerationParameters model={videoModel} draft={videoDraft} language="en" onChange={change}
      inheritedDraft={{ mode: 'text_only', parameters: { durationSeconds: 5, seed: -1, generateAudio: true } }}/>)
    expect(html).toContain('Generation mode')
    expect(html).toContain('value="reference"')
    expect(html).toContain('Legacy default is read-only')
    expect(html).not.toMatch(/value="(?:text_only|first_frame|last_frame|first_last_frame|extend)"/u)
    expect(html).not.toContain('value="edit"')
    expect(html).toContain('<option value="false" selected="">Off</option>')
    expect(html).toMatch(/aria-label="Seed"[^>]+value="0"/u)
    expect(videoDraft).toEqual(before)
    expect(change).not.toHaveBeenCalled()
  })
  it('retains an unavailable saved mode without offering it as an action', () => {
    const videoDraft = { ...draft, mode: 'edit', parameters: {} }
    const change = vi.fn()
    const html = renderToStaticMarkup(<StoryboardGenerationParameters model={videoModel} draft={videoDraft} language="en" onChange={change}/>)
    expect(html).toContain('<option value="edit" disabled="" selected="">')
    expect(html).toContain('Only Omni reference is available in this cell.')
    expect(videoDraft.mode).toBe('edit')
    expect(change).not.toHaveBeenCalled()
  })
  it('keeps a way to turn off inherited flags after selecting a model that does not support them', () => {
    const silentModel = { ...videoModel, capabilities: { ...videoModel.capabilities, supportsAudio: false, supportsWebSearch: false, supportsWatermark: false, supportsLastFrame: false } }
    const videoDraft = { ...draft, parameters: {} }, change = vi.fn()
    const html = renderToStaticMarkup(<StoryboardGenerationParameters model={silentModel} draft={videoDraft} language="en" onChange={change}
      inheritedDraft={{ mode: 'text_only', parameters: { generateAudio: true, enableWebSearch: true, watermark: true, returnLastFrame: true } }}/>)
    for (const label of ['Generate audio', 'Web search', 'Watermark', 'Return last frame']) {
      const select = html.match(new RegExp('<select aria-label="' + label + '"[^>]*>(.*?)</select>', 'u'))?.[1]
      expect(select).toContain('Inherit: On')
      expect(select).toContain('<option value="false">Off</option>')
      expect(select).not.toContain('<option value="true"')
    }
    expect(videoDraft.parameters).toEqual({})
    expect(change).not.toHaveBeenCalled()
  })
})
