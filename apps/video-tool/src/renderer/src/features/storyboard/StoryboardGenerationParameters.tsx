import type { ReactNode, Ref } from 'react'
import type { ProviderRuntimeCatalogPublicDto, RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import type { StoryboardCellDraft, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { AudioCreationContent, AudioGenerationControlsContent, type AudioComposerChange, type AudioComposerValue } from '../../components/workflow/AudioGenerationContentControls'
import { audioModelOptionsFromCatalog } from '../../components/workflow/audioGenerationController'
import { GenerationComposerContent, TextGenerationComposerControlsContent, TextGenerationParameterFields } from '../../components/generation/GenerationComposerContent'
import { AudioGenerationComposerContent } from '../../components/generation/AudioGenerationComposerContent'
import { TextAudioProcessingFields, type TextTranscriptionModelChoice } from '../../components/generation/TextAudioProcessingFields'
import { ImageGenerationComposerContent, type ImageComposerValue } from '../../components/generation/ImageGenerationComposerContent'
import { IMAGE_ASPECT_RATIO_OPTIONS, IMAGE_RESOLUTION_OPTIONS, resolveImageSizeForSelection } from '../../image/imageGenerationParameters'
import type { ComposerChoice } from '../../components/generation/MediaComposer'
import { type StoryboardLanguage, storyboardText } from './storyboardUi'
import { StoryboardVideoGenerationControls, StoryboardVideoGenerationParameters } from './StoryboardVideoGenerationParameters'

type ReferenceMediaKind = 'image' | 'video' | 'audio'

/** Resolve book references by stable source identity; a text context is never an image input. */
export function storyboardDraftReferenceMediaKinds(draft: StoryboardCellDraft, document?: Pick<StoryboardDocument, 'cells' | 'columns'>): readonly ReferenceMediaKind[] {
  const kinds = new Set<ReferenceMediaKind>()
  const includeSource = (cellId: string | undefined, slotId: string) => {
    for (const source of document?.cells ?? []) {
      if (cellId && source.cellId !== cellId || source.value.kind !== 'media' && source.value.kind !== 'motion') continue
      const slot = source.value.slots.find(slot => slot.slotId === slotId)
      if (!slot) continue
      if (slot.role === 'reference_video') { kinds.add('video'); continue }
      if (slot.role === 'reference_audio') { kinds.add('audio'); continue }
      if (slot.role === 'first_frame' || slot.role === 'last_frame' || slot.role === 'reference_image' || slot.role === 'subject' || slot.role === 'scene' || slot.role === 'style') {
        kinds.add('image')
        continue
      }
      // Legacy postproduction slots have no media-specific role; retain their column fallback.
      const kind = document?.columns.find(column => column.columnId === source.columnId)?.kind
      if (kind === 'image' || kind === 'video' || kind === 'audio') kinds.add(kind)
      else if (kind === 'motion') kinds.add('image')
    }
  }
  for (const reference of draft.references ?? []) {
    const source = reference.source
    if (source.kind === 'managed' || source.kind === 'library') kinds.add(source.mediaKind)
    else if (source.kind === 'storyboard_media') includeSource(source.cellId, source.slotId)
  }
  for (const slotId of draft.mediaSelections) includeSource(undefined, slotId)
  return [...kinds]
}

export function storyboardAudioComposerValue(draft: StoryboardCellDraft, effectiveModelId?: string): AudioComposerValue {
  const p = draft.parameters
  return {
    prompt: draft.prompt,
    ...(effectiveModelId ? { modelConfigId: effectiveModelId } : {}),
    ...(draft.mode === 'speech' || draft.mode === 'music' || draft.mode === 'text_to_sound' || draft.mode === 'video_to_sound' ? { audioIntent: draft.mode } : {}),
    ...(draft.audioParameterState ? { parameterState: draft.audioParameterState } : {}),
    audioContent: draft.audioContent ?? { lyrics: String(p.lyrics ?? ''), instrumental: p.instrumental === true,
      musicInputMode: p.musicInputMode === 'lyrics' || p.musicInputMode === 'auto_lyrics' ? p.musicInputMode : 'description',
      ...(typeof p.speechInstruction === 'string' ? { speechInstruction: p.speechInstruction } : {}) },
    ...(draft.audioModeDrafts ? { audioModeDrafts: draft.audioModeDrafts } : {}),
  }
}

/** Host adapter: store structured controls without workflow identities or locators. */
export function patchStoryboardAudioDraft(draft: StoryboardCellDraft, patch: AudioComposerChange): StoryboardCellDraft {
  const next = { ...draft }
  if (patch.prompt !== undefined) next.prompt = patch.prompt
  if (patch.audioIntent !== undefined) next.mode = patch.audioIntent
  if (patch.modelConfigId === null) delete next.modelConfigId
  else if (patch.modelConfigId !== undefined) next.modelConfigId = patch.modelConfigId
  if (patch.parameterState === null) delete next.audioParameterState
  else if (patch.parameterState !== undefined) next.audioParameterState = patch.parameterState
  if (patch.audioContent !== undefined) next.audioContent = patch.audioContent
  if (patch.audioModeDrafts !== undefined) next.audioModeDrafts = patch.audioModeDrafts
  return next
}

export function storyboardImageComposerValue(draft: StoryboardCellDraft, model?: Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'image' }>): ImageComposerValue {
  const p = draft.parameters, c = model?.capabilities
  const aspectRatio = IMAGE_ASPECT_RATIO_OPTIONS.find(option => option.value === p.aspectRatio)?.value ?? 'smart'
  const resolutionTier = IMAGE_RESOLUTION_OPTIONS.find(option => option.value === p.resolution)?.value ?? '2k'
  const size = resolveImageSizeForSelection({ ratio: aspectRatio, resolution: resolutionTier, supportedSizes: c?.supportedSizes ?? [],
    ...(c?.sizeSelections ? { sizeSelections: c.sizeSelections } : {}),
    ...(resolutionTier === '4k' && c?.defaultSize4k ? { defaultSize: c.defaultSize4k } : c?.defaultSize2k ? { defaultSize: c.defaultSize2k } : {}) })
  return { modelConfigId: model?.modelConfigId ?? draft.modelConfigId ?? '', size, aspectRatio, resolutionTier,
    quality: (typeof p.quality === 'string' ? p.quality : 'auto') as ImageComposerValue['quality'],
    outputFormat: (typeof p.outputFormat === 'string' ? p.outputFormat : c?.supportedFormats[0] ?? 'png') as ImageComposerValue['outputFormat'],
    count: typeof p.count === 'number' ? p.count : 1, ...(draft.imageAdvancedOptions ? { advancedOptions: draft.imageAdvancedOptions } : {}) }
}

export function patchStoryboardImageDraft(draft: StoryboardCellDraft, patch: Partial<ImageComposerValue>): StoryboardCellDraft {
  return { ...draft, ...(patch.modelConfigId !== undefined ? { modelConfigId: patch.modelConfigId } : {}),
    ...(patch.advancedOptions !== undefined ? { imageAdvancedOptions: patch.advancedOptions } : {}),
    parameters: { ...draft.parameters,
      ...(patch.aspectRatio !== undefined ? { aspectRatio: patch.aspectRatio } : {}),
      ...(patch.resolutionTier !== undefined ? { resolution: patch.resolutionTier } : {}),
      ...(patch.quality !== undefined ? { quality: patch.quality } : {}),
      ...(patch.outputFormat !== undefined ? { outputFormat: patch.outputFormat } : {}),
      ...(patch.count !== undefined ? { count: patch.count } : {}) } }
}

export function StoryboardGenerationContent({ catalog, model, draft, language, disabled, prompt, references, submit,
  contextKey, document, onChange, toolbarExtras, lyricsTemplate, lyricsRef, musicActions }: {
  catalog: ProviderRuntimeCatalogPublicDto
  model?: RendererGenerationRuntimeModelDto | undefined
  draft: StoryboardCellDraft
  language: StoryboardLanguage
  disabled: boolean
  prompt: ReactNode
  references: ReactNode
  submit: ReactNode
  toolbarExtras?: ReactNode
  lyricsTemplate?: ReactNode
  lyricsRef?: Ref<HTMLTextAreaElement>
  musicActions?: ReactNode
  contextKey: string
  document?: Pick<StoryboardDocument, 'cells' | 'columns'> | undefined
  onChange(draft: StoryboardCellDraft): void
}) {
  const t = storyboardText(language)
  const effectiveDraft = model ? { ...draft, modelConfigId: model.modelConfigId } : draft
  const referenceMediaKinds = storyboardDraftReferenceMediaKinds(draft, document)
  if (model?.mediaKind === 'video' || contextKey.endsWith(':video')) {
    const selected=model?.mediaKind==='video'?model:undefined
    const choice:ComposerChoice={value:selected?.modelConfigId??draft.modelConfigId??'',label:t('选择视频模型','Choose video model'),disabled,
      options:catalog.models.flatMap(candidate=>candidate.mediaKind==='video'?[{value:candidate.modelConfigId,label:candidate.display.modelLabel,disabled:candidate.readiness!=='ready'}]:[]),
      onChange:modelConfigId=>onChange({...draft,modelConfigId})}
    return <GenerationComposerContent hasReferences references={references} prompt={prompt} submit={submit} toolbarExtras={toolbarExtras}
      identity={<StoryboardVideoGenerationControls choice={choice} model={selected} draft={draft} language={language} disabled={disabled} onChange={onChange}/>}/>
  }
  if (model?.mediaKind === 'image' || contextKey.endsWith(':image')) {
    const selected = model?.mediaKind === 'image' ? model : undefined
    return <ImageGenerationComposerContent language={language} disabled={disabled} prompt={prompt} references={references} submit={submit} toolbarExtras={toolbarExtras}
      value={storyboardImageComposerValue(effectiveDraft, selected)}
      models={catalog.models.flatMap(candidate => candidate.mediaKind === 'image' ? [{ id: candidate.modelConfigId, label: candidate.display.modelLabel,
        ...candidate.capabilities, disabled: candidate.readiness !== 'ready', ...(candidate.capabilities.advancedOptions ? { advancedOptions: {
          generation: candidate.capabilities.advancedOptions.generation.filter(key => key !== 'videoInputReceipt' && key !== 'elements'),
          reference: candidate.capabilities.advancedOptions.reference.filter(key => key !== 'videoInputReceipt' && key !== 'elements'),
        } } : {}) }] : [])}
      hasImageReferences={referenceMediaKinds.includes('image')}
      onChange={patch => onChange(patchStoryboardImageDraft(draft, patch))} />
  }
  if (model?.mediaKind === 'audio' || contextKey.endsWith(':audio')) {
    const modelOptions = audioModelOptionsFromCatalog(catalog)
    const value = storyboardAudioComposerValue(draft, model?.modelConfigId)
    const option = modelOptions.find(option => option.id === value.modelConfigId)
    if (!value.parameterState && option && Object.keys(draft.parameters).length) {
      value.parameterState = { schemaId: option.parameterSchemaId,
        values: Object.fromEntries(Object.entries(draft.parameters).flatMap(([key, entry]) => option.parameterControls.some(control => control.key === key) && (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') ? [[key, entry] as const] : [])) }
    }
    const actions = { modelOptions, onChange: (patch: AudioComposerChange) => onChange(patchStoryboardAudioDraft(draft, patch)) }
    const music = (value.audioIntent ?? option?.audioIntent) === 'music'
    const dormantDescription = option?.lyricsUsesDescription === false && value.audioContent?.musicInputMode === 'lyrics' && !value.audioContent.instrumental
    const intent = value.audioIntent ?? option?.audioIntent ?? 'speech'
    const hasReferences = intent !== 'speech' || referenceMediaKinds.length > 0 || draft.contextSelections.length > 0 || Boolean(draft.references?.length)
    const lyricsVisible = music && value.audioContent?.instrumental !== true && value.audioContent?.musicInputMode === 'lyrics' && option?.musicInputModes?.includes('lyrics')
    return <AudioGenerationComposerContent hasReferences={hasReferences} references={references} submit={submit} toolbarExtras={toolbarExtras}
      lyricsTemplate={lyricsVisible ? lyricsTemplate : null} musicActions={musicActions}
      music={music} dormantDescription={dormantDescription} language={language} prompt={prompt}
      authoringControls={<AudioCreationContent data={value} actions={actions} language={language} disabled={disabled} section="methods" />}
      lyrics={<AudioCreationContent data={value} actions={actions} language={language} disabled={disabled} section="lyrics" {...(lyricsRef ? { lyricsRef } : {})} />}
      identity={<AudioGenerationControlsContent data={value} actions={actions} contextKey={contextKey} language={language} disabled={disabled} />} />
  }
  const models = catalog.models.filter(candidate => candidate.mediaKind === 'text')
  const choice: ComposerChoice = { value: model?.modelConfigId ?? '', label: t('选择模型', 'Choose model'), disabled,
    options: models.map(candidate => ({ value: candidate.modelConfigId, label: candidate.display.modelLabel,
      disabled: candidate.readiness !== 'ready' })), onChange: modelConfigId => onChange({ ...draft, modelConfigId }) }
  return <GenerationComposerContent hasReferences references={references} prompt={prompt} submit={submit} toolbarExtras={toolbarExtras}
    identity={<TextGenerationComposerControlsContent language={language} model={choice} disabled={disabled}
      parameters={<StoryboardGenerationParameters model={model} draft={draft} language={language} disabled={disabled} referenceMediaKinds={referenceMediaKinds}
        transcriptionModels={models.filter(candidate => candidate.readiness === 'ready' && candidate.capabilities.inputPolicy?.audio.mode === 'native').map(candidate => ({ id: candidate.modelConfigId, label: candidate.display.modelLabel }))}
        onChange={onChange} />} />} />
}

/** The same controlled text parameter fields used by the original Canvas host. */
export function StoryboardGenerationParameters({ model, draft, language, onChange, inheritedDraft, disabled = false, referenceMediaKinds, transcriptionModels = [] }: {
  model?: RendererGenerationRuntimeModelDto | undefined
  draft: StoryboardCellDraft
  language: StoryboardLanguage
  onChange(draft: StoryboardCellDraft): void
  disabled?: boolean
  referenceMediaKinds?: readonly ReferenceMediaKind[] | undefined
  transcriptionModels?: readonly TextTranscriptionModelChoice[]
  inheritedDraft?: Pick<StoryboardCellDraft, 'mode' | 'parameters'> | undefined
}) {
  const t = storyboardText(language)
  if (!model) return <span>{t('选择模型后显示参数', 'Choose a model to see parameters')}</span>
  if (model.mediaKind === 'video') return <StoryboardVideoGenerationParameters model={model} draft={draft} inheritedDraft={inheritedDraft} language={language} disabled={disabled} onChange={onChange} />
  if (model.mediaKind !== 'text') return null
  const p = draft.parameters
  const policy = model.capabilities.inputPolicy
  return <TextGenerationParameterFields language={language} disabled={disabled} policy={policy}
    temperature={typeof p.temperature === 'number' ? p.temperature : undefined} maxTokens={typeof p.maxTokens === 'number' ? p.maxTokens : undefined}
    onChange={patch => onChange({ ...draft, parameters: { ...p, ...patch } })}>
    {referenceMediaKinds?.includes('audio') ? <TextAudioProcessingFields language={language} disabled={disabled} nativeSupported={policy?.audio.mode === 'native'}
      models={transcriptionModels} value={p.audioProcessing === 'native' || p.audioProcessing === 'transcription-required' ? { mode: p.audioProcessing, ...(typeof p.transcriptionModelConfigId === 'string' ? { transcriptionModelConfigId: p.transcriptionModelConfigId } : {}) } : undefined}
      onChange={processing => {
        const parameters: Record<string, StoryboardCellDraft['parameters'][string]> = { ...p, audioProcessing: processing.mode }
        delete parameters.transcriptionModelConfigId
        if (processing.transcriptionModelConfigId) parameters.transcriptionModelConfigId = processing.transcriptionModelConfigId
        onChange({ ...draft, parameters })
      }} /> : null}
  </TextGenerationParameterFields>
}
