import type { VoiceCloneSourceOption } from '../settings/VoiceCloneForm'
import { getVideoToolApi } from '../../api'
import { CanvasComposerModalScope } from '../ModalSurface'
import { ChatAudioVoiceDialog } from '../../features/chatAudio/ChatAudioVoiceDialog'
import type { VoiceResourceDto } from '../../../../shared/ipc/voiceResources'
import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { completeWorkflowTransferRecipeFields } from '@hoodmagic/video-core'
import { type JSX, type ReactNode, type Ref, useEffect, useRef, useState } from 'react'
import { getCopy } from '../../i18n'
import { audioControlLabel, audioOptionLabel, audioSummary, audioUiCopy } from '../../i18n/audioUi'
import { AudioParameterFields } from '../generation/AudioParameterFields'
import { audioDisplayParameterChange } from '../generation/audioParameterPresentation'
import {
  type AudioGenerationNodePatch,
  audioParameterStateDefaults,
  audioParameterValuesForData,
  type WorkflowAudioModelOption,
} from './audioGenerationController'
import { WorkflowCompactOptionMenu } from './WorkflowNodeControls'
import { WorkflowParameterPanel } from './WorkflowParameterControls'

export type AudioComposerValue = Pick<WorkflowAudioGenerationNode['data'],
  'prompt' | 'modelConfigId' | 'audioIntent' | 'parameterState' | 'audioContent' | 'audioModeDrafts' | 'voice' | 'responseFormat' | 'speed' | 'transferRecipe' | 'audioReferenceAssets'> & { providerId?: string; model?: string }
export type AudioComposerChange = AudioGenerationNodePatch
export type AudioContentConfiguration = Readonly<{
  modelOptions: readonly WorkflowAudioModelOption[]
  onChange(patch: AudioComposerChange): void
}>
const intentForValue = (data: AudioComposerValue, options: readonly WorkflowAudioModelOption[]) => {
  const intent = data.audioIntent ?? options.find(option => option.id === data.modelConfigId)?.audioIntent
  return intent === 'music' || intent === 'video_to_sound' || intent === 'text_to_sound' ? intent : 'speech'
}
const parameterValues = (data: AudioComposerValue, option: WorkflowAudioModelOption) =>
  audioParameterValuesForData(data, option)


export const audioModelSwitchPatch = (
  option: WorkflowAudioModelOption,
  previousVoice?: string | number,
): AudioGenerationNodePatch | undefined => {
  if (!option.parameterSchemaId || !option.parameterControls) return undefined
  let parameterState = audioParameterStateDefaults(option)
  const voiceControl = option.parameterControls.find(
    (control) =>
      (control.key === 'voiceId' || control.key === 'voice' || control.key === 'speaker') && control.kind === 'select',
  )
  if (
    voiceControl?.kind === 'select' &&
    previousVoice !== undefined &&
    voiceControl.options.some((voice) => voice.value === previousVoice && voice.value !== '__voice_unavailable__')
  ) {
    parameterState = { ...parameterState, values: { ...parameterState.values, [voiceControl.key]: previousVoice } }
  }
  return {
    audioIntent: option.audioIntent && option.audioIntent !== 'sound' ? option.audioIntent : 'speech',
    modelConfigId: option.id,
    providerId: option.providerId,
    model: option.model,
    parameterState,
    voice: null,
    responseFormat: null,
    speed: null,
  }
}

export const audioModeChangePatch = (
  data: AudioComposerValue,
  options: readonly WorkflowAudioModelOption[],
  nextIntent: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound',
): AudioGenerationNodePatch => {
  if (nextIntent === 'sound') nextIntent = 'speech'
  const current = intentForValue(data, options)
  const saved = data.audioModeDrafts?.[nextIntent]
  const modeDrafts = { ...data.audioModeDrafts, [current]: {
    prompt: data.prompt, providerId: data.providerId ?? '', model: data.model ?? '',
    ...(data.modelConfigId !== undefined ? { modelConfigId: data.modelConfigId } : {}),
    ...(data.parameterState ? { parameterState: data.parameterState } : {}),
    ...(data.voice !== undefined ? { voice: data.voice } : {}),
    ...(data.responseFormat !== undefined ? { responseFormat: data.responseFormat } : {}),
    ...(data.speed !== undefined ? { speed: data.speed } : {}),
    ...(data.audioReferenceAssets ? { audioReferenceAssets: data.audioReferenceAssets } : {}),
  } }
  const prompts = {
    ...data.audioContent?.modePrompts,
    [current]: data.prompt,
    ...(data.audioIntent === 'sound'
      ? {
          sound: data.prompt,
          ...(data.audioContent?.modePrompts?.speech !== undefined &&
          data.audioContent.modePrompts.legacySpeech === undefined
            ? { legacySpeech: data.audioContent.modePrompts.speech }
            : {}),
        }
      : {}),
  }
  const intentModels = options.filter((option) => (option.audioIntent && option.audioIntent !== 'sound' ? option.audioIntent : 'speech') === nextIntent)
  const nextModel = saved?.modelConfigId ? intentModels.find((option) => option.id === saved.modelConfigId) : undefined
  const nextMode =
    !data.audioContent?.instrumental &&
    (!data.audioContent?.musicInputMode || data.audioContent.musicInputMode === 'description') &&
    nextModel?.musicInputModes?.includes('auto_lyrics')
      ? 'auto_lyrics'
      : nextModel?.musicInputModes?.includes(data.audioContent?.musicInputMode ?? 'description')
        ? (data.audioContent?.musicInputMode ?? 'description')
        : (nextModel?.musicInputModes?.[0] ?? data.audioContent?.musicInputMode ?? 'description')
  return {
    audioIntent: nextIntent,
    audioModeDrafts: modeDrafts,
    audioContent: {
      lyrics: data.audioContent?.lyrics ?? '',
      instrumental: data.audioContent?.instrumental ?? false,
      musicInputMode: nextMode,
      modePrompts: prompts,
      ...(data.audioContent?.speechInstruction === undefined
        ? {}
        : { speechInstruction: data.audioContent.speechInstruction }),
    },
    ...(saved ? { ...saved, modelConfigId: saved.modelConfigId ?? null, parameterState: saved.parameterState ?? null, voice: saved.voice ?? null, responseFormat: saved.responseFormat ?? null, speed: saved.speed ?? null, audioReferenceAssets: saved.audioReferenceAssets ?? [] } : {
      modelConfigId: null,
      providerId: '',
      model: '',
      parameterState: null,
      voice: null,
      responseFormat: null,
      speed: null,
      audioReferenceAssets: [],
    }),
    prompt: saved?.prompt ?? prompts[nextIntent] ?? '',
  }
}

const updateAudioModel = (
  actions: AudioContentConfiguration,
  data: AudioComposerValue,
  modelId: string,
): boolean => {
  const option = actions.modelOptions.find((candidate) => candidate.id === modelId)
  const current = actions.modelOptions.find((candidate) => candidate.id === data.modelConfigId)
  const currentVoiceControl = current?.parameterControls.find(
    (control) =>
      (control.key === 'voiceId' || control.key === 'voice' || control.key === 'speaker') && control.kind === 'select',
  )
  const previousValue =
    current && currentVoiceControl ? parameterValues(data, current)[currentVoiceControl.key] : undefined
  const previousVoice =
    typeof previousValue === 'string' || typeof previousValue === 'number' ? previousValue : undefined
  const patch = option ? audioModelSwitchPatch(option, previousVoice) : undefined
  const nextVoiceControl = option?.parameterControls.find(
    (control) =>
      (control.key === 'voiceId' || control.key === 'voice' || control.key === 'speaker') && control.kind === 'select',
  )
  if (patch && option) {
    actions.onChange(patch)
    return (
      previousVoice !== undefined &&
      nextVoiceControl !== undefined &&
      patch.parameterState?.values[nextVoiceControl.key] !== previousVoice
    )
  }
  return false
}

const updateAudioParameter = (
  actions: AudioContentConfiguration,
  data: AudioComposerValue,
  option: WorkflowAudioModelOption,
  key: string,
  value: string | number | boolean | null,
): void => {
  if (!option.parameterSchemaId || !option.parameterControls) return
  if (option.legacyOpenAiSpeech === true && data.parameterState === undefined) {
    if (key === 'voice' && typeof value === 'string') {
      actions.onChange({ voice: value })
      return
    }
    if (key === 'format' && typeof value === 'string') {
      actions.onChange({
        responseFormat: value as NonNullable<WorkflowAudioGenerationNode['data']['responseFormat']>,
      })
      return
    }
    if (key === 'speed' && (typeof value === 'number' || value === null)) {
      actions.onChange({ speed: value })
      return
    }
  }
  const current = parameterValues(data, option)
  const values = audioDisplayParameterChange(
    { schemaId: option.parameterSchemaId, controls: option.parameterControls },
    current,
    key,
    value,
  )
  actions.onChange({
    parameterState: {
      schemaId: option.parameterSchemaId,
      values,
    },
  })
}

const AudioGenerationAdvancedControls = ({
  actions,
  disabled,
  data,
  language,
}: Readonly<{
  actions: AudioContentConfiguration
  disabled: boolean
  data: AudioComposerValue
  language: 'zh' | 'en'
}>): JSX.Element => {
  const selectedModel = actions.modelOptions.find((option) => option.id === data.modelConfigId)
  const intent = intentForValue(data, actions.modelOptions)
  const values = selectedModel ? parameterValues(data, selectedModel) : {}
  return (
    <div className="audio-parameter-fields">
      <strong>{audioUiCopy(language)[intent]}</strong>
      {selectedModel ? (
        <AudioParameterFields
          schema={{
            schemaId: selectedModel.parameterSchemaId,
            controls: selectedModel.parameterControls.filter(
              (control) => !['voiceId', 'voice', 'speaker', 'gender'].includes(control.key),
            ),
          }}
          values={values}
          preserveAbsence={Boolean(data.transferRecipe)}
          language={language}
          disabled={disabled}
          onChange={(key, value) => updateAudioParameter(actions, data, selectedModel, key, value)}
          onReset={(key) => updateAudioParameter(actions, data, selectedModel, key, null)}
        />
      ) : null}
    </div>
  )
}

export const AudioGenerationControlsContent = ({
  advancedContent,
  actions,
  disabled,
  inlineEndControl,
  data,
  language,
  contextKey,
  readVoiceSources,
}: Readonly<{
  advancedContent?: ReactNode
  actions: AudioContentConfiguration
  disabled: boolean
  inlineEndControl?: ReactNode
  contextKey: string
  readVoiceSources?: (() => Promise<readonly VoiceCloneSourceOption[]>) | undefined
  data: AudioComposerValue
  language: 'zh' | 'en'
}>): JSX.Element => {
  const [voiceNotice, setVoiceNotice] = useState('')
  const voiceSources = useRef<readonly VoiceCloneSourceOption[]>([]), voiceOpening = useRef(false)
  const currentContext = JSON.stringify([contextKey, data.modelConfigId])
  const voiceContext = useRef(currentContext), voiceContextEpoch = useRef(0), voiceRefresh = useRef(0)
  if (voiceContext.current !== currentContext) voiceContextEpoch.current += 1
  voiceContext.current = currentContext
  const voiceSelection = useRef(0), latestValue = useRef(data); latestValue.current = data
  useEffect(() => {
    voiceContext.current = currentContext
    return () => { voiceContext.current = ''; voiceContextEpoch.current += 1; voiceSelection.current += 1; voiceRefresh.current += 1 }
  }, [currentContext])
  const [voiceDialog, setVoiceDialog] = useState<Readonly<{ id: string; name: string; context: string; epoch: number; supportsVoiceClone?: boolean; supportsVoiceDesign?: boolean; canListVoices?: boolean }>>()
  const [extraVoices, setExtraVoices] = useState<Readonly<{ modelId: string; context: string; scope: string; voices: readonly VoiceResourceDto[] }>>()
  const voiceModelRef = useRef(data.modelConfigId)
  voiceModelRef.current = data.modelConfigId
  const copy = getCopy(language)
  const selectedModel = actions.modelOptions.find((option) => option.id === data.modelConfigId)
  const intent = intentForValue(data, actions.modelOptions)
  const modelsForIntent = actions.modelOptions.filter(
    (option) => (option.audioIntent && option.audioIntent !== 'sound' ? option.audioIntent : 'speech') === intent,
  )
  const voiceControl =
    intent === 'speech'
      ? selectedModel?.parameterControls?.find(
          (control) =>
            (control.key === 'voiceId' || control.key === 'voice' || control.key === 'speaker') &&
            control.kind === 'select',
        )
      : undefined
  const voiceOptions =
    voiceControl?.kind === 'select'
      ? [...voiceControl.options.filter((option) => option.value !== '__voice_unavailable__'), ...(extraVoices && extraVoices.modelId === selectedModel?.id && extraVoices.context === currentContext ? extraVoices.voices.filter(voice => voice.enabled && voice.state === 'ready' && !voiceControl.options.some(option => option.value === voice.voiceId)).map(voice => ({ value: voice.voiceId, label: voice.label })) : [])]
      : []
  const genderControl =
    intent === 'music' &&
    data.audioContent?.instrumental !== true &&
    selectedModel?.parameterSchemaId === 'bailian_fun_music_v1' &&
    selectedModel.model === 'fun-music-v1'
      ? selectedModel.parameterControls?.find((control) => control.key === 'gender' && control.kind === 'select')
      : undefined
  const voiceValue =
    selectedModel && voiceControl?.kind === 'select'
      ? (parameterValues(data, selectedModel)[voiceControl.key] ??
        (data.transferRecipe ? undefined : voiceControl.defaultValue))
      : undefined
  const summary = selectedModel
    ? audioSummary(
        (selectedModel.parameterControls ?? []).filter(
          (control) =>
            control.key !== 'voiceId' &&
            control.key !== 'voice' &&
            control.key !== 'speaker' &&
            (!data.transferRecipe || Object.hasOwn(parameterValues(data, selectedModel), control.key)),
        ),
        parameterValues(data, selectedModel),
        language,
      )
    : ''
  const panelControls = (selectedModel?.parameterControls ?? []).filter(control => !['voiceId', 'voice', 'speaker', 'gender'].includes(control.key))
  const soleParameter = panelControls.length === 1 ? panelControls[0] : undefined
  const needsParameters = data.transferRecipe?.missingFields.some(
    (field) =>
      ![
        'prompt',
        'providerId',
        'modelConfigId',
        'audioIntent',
        'voice',
        'voiceId',
        'speaker',
        'parameterState.voice',
        'parameterState.voiceId',
        'parameterState.speaker',
      ].includes(field),
  )
  return (
    <div className="workflow-node-parameter-row workflow-node-parameter-row--audio audio-compact-control-surface">
      <WorkflowCompactOptionMenu
        className="audio-mode-control"
        compact
        disabled={disabled}
        emptyLabel={audioUiCopy(language).audio}
        label={audioUiCopy(language).mode}
        onSelect={(nextIntent) => {
          if (nextIntent !== 'speech' && nextIntent !== 'music' && nextIntent !== 'video_to_sound' && nextIntent !== 'text_to_sound') return
          actions.onChange(audioModeChangePatch(data, actions.modelOptions, nextIntent))
        }}
        options={[
          { value: 'speech', label: audioUiCopy(language).speech },
          { value: 'music', label: audioUiCopy(language).music },
          { value: 'video_to_sound', label: audioUiCopy(language).video_to_sound },
          { value: 'text_to_sound', label: audioUiCopy(language).text_to_sound },
        ]}
        value={intent}
      />
      <WorkflowCompactOptionMenu
        className="audio-model-control"
        compact
        disabled={disabled}
        emptyLabel={data.modelConfigId && !modelsForIntent.some((option) => option.id === data.modelConfigId)
          ? language === 'zh' ? '原型号已不可用' : 'Previous model unavailable'
          : modelsForIntent.length ? language === 'zh' ? '选择模型' : 'Choose model'
            : language === 'zh' ? '暂无可用模型' : 'No available models'}
        label={copy.canvas.modelLabel}
        onSelect={(modelId) => {
          const changed = updateAudioModel(actions, data, modelId)
          setVoiceNotice(
            changed
              ? language === 'zh'
                ? '原音色不适用于该型号，已选择默认音色。'
                : 'The previous voice is unavailable for this model. Its default voice is selected.'
              : '',
          )
        }}
        options={modelsForIntent.map((option) => ({ value: option.id, label: option.label }))}
        value={modelsForIntent.some((option) => option.id === selectedModel?.id) ? (selectedModel?.id ?? '') : ''}
        wide
      />
      {voiceControl?.kind === 'select' && selectedModel ? (
        <WorkflowCompactOptionMenu
          className="audio-voice-control"
          compact
          disabled={disabled}
          emptyLabel={
            data.transferRecipe && voiceValue === undefined
              ? language === 'zh'
                ? '选择音色'
                : 'Choose voice'
              : audioUiCopy(language).unavailable
          }
          label={audioControlLabel(voiceControl.key, voiceControl.label, language)}
          onSelect={(value) => {
            const selection = ++voiceSelection.current
            const chosen = voiceOptions.find((option) => String(option.value) === value)
            if (!chosen) return
            if (voiceControl.options.some(option => option.value === chosen.value)) {
              updateAudioParameter(actions, data, selectedModel, voiceControl.key, chosen.value)
              return
            }
            const api = getVideoToolApi(), captured = currentContext, scopedVoices = extraVoices
            if (!api || !scopedVoices || scopedVoices.context !== captured) return
            // Only this voice control receives Main's current ready-resource projection.
            // Keep every other enum strict, and never replace a stale selection with a default.
            void (async () => {
              const scope = await api.getVoiceResourceScope({ modelConfigId: selectedModel.id })
              if (scope !== scopedVoices.scope) throw new Error('Voice scope changed')
              const voices = await api.listVoiceResources({ modelConfigId: selectedModel.id })
              if (await api.getVoiceResourceScope({ modelConfigId: selectedModel.id }) !== scope)
                throw new Error('Voice scope changed')
              if (captured !== voiceContext.current || selection !== voiceSelection.current) return
              const ready = voices.filter(voice => voice.enabled && voice.state === 'ready')
              if (!ready.some(voice => voice.voiceId === chosen.value)) throw new Error('Voice unavailable')
              const options = [...voiceControl.options, ...ready
                .filter(voice => !voiceControl.options.some(option => option.value === voice.voiceId))
                .map(voice => ({ value: voice.voiceId, label: voice.label }))]
              updateAudioParameter(actions, latestValue.current, {
                ...selectedModel,
                parameterControls: selectedModel.parameterControls.map(control =>
                  control === voiceControl ? { ...voiceControl, options } : control),
              }, voiceControl.key, chosen.value)
              setVoiceNotice('')
            })().catch(() => {
              if (captured === voiceContext.current && selection === voiceSelection.current)
                setVoiceNotice(language === 'zh' ? '音色或服务连接已变化，请重新打开音色管理。' : 'The voice or service connection changed. Reopen voice management.')
            })
          }}
          options={voiceOptions.map((option) => ({
            value: String(option.value),
            label: audioOptionLabel(voiceControl.key, option, language),
          }))}
          searchLabel={audioUiCopy(language).searchVoice}
          value={String(voiceValue ?? '')}
          wide
        />
      ) : null}
      {genderControl?.kind === 'select' && selectedModel ? (
        <WorkflowCompactOptionMenu
          compact
          disabled={disabled}
          emptyLabel={audioUiCopy(language).unavailable}
          label={audioControlLabel(genderControl.key, genderControl.label, language)}
          onSelect={(value) => {
            const chosen = genderControl.options.find((option) => String(option.value) === value)
            if (chosen) updateAudioParameter(actions, data, selectedModel, 'gender', chosen.value)
          }}
          options={genderControl.options.map((option) => ({
            value: String(option.value),
            label: audioOptionLabel('gender', option, language),
          }))}
          value={String(
            parameterValues(data, selectedModel).gender ??
              (data.transferRecipe ? '' : genderControl.defaultValue),
          )}
        />
      ) : null}
      <WorkflowParameterPanel
        disabled={disabled || !selectedModel}
        label={copy.canvas.audioSettings}
        summary={
          needsParameters ? (language === 'zh' ? '设置参数' : 'Set parameters') : summary || copy.canvas.audioSettings
        }
        variant={'audio'}
        compact={panelControls.length <= 3}
        {...(selectedModel && !advancedContent && soleParameter?.kind === 'select' ? { directSelect: {
          value: String(parameterValues(data, selectedModel)[soleParameter.key] ?? (data.transferRecipe ? '' : soleParameter.defaultValue)),
          options: soleParameter.options.map(option => ({ value: String(option.value), label: audioOptionLabel(soleParameter.key, option, language), disabled: option.value === '__voice_unavailable__' })),
          onSelect: (value: string) => { const option = soleParameter.options.find(option => String(option.value) === value); if (option) updateAudioParameter(actions, data, selectedModel, soleParameter.key, option.value) },
        } } : {})}
      >
        <AudioGenerationAdvancedControls actions={actions} disabled={disabled} data={data} language={language} />
        {advancedContent}
      </WorkflowParameterPanel>
      {intent === 'speech' && selectedModel && (selectedModel.supportsVoiceClone || selectedModel.supportsVoiceDesign || selectedModel.canListVoices) ? <button type="button" className="ghost-button" disabled={disabled || !getVideoToolApi()} onClick={() => { if (voiceOpening.current) return; voiceOpening.current = true; const captured = currentContext, epoch = voiceContextEpoch.current; void (readVoiceSources?.() ?? Promise.resolve([])).then(sources => { if (captured !== voiceContext.current || epoch !== voiceContextEpoch.current) return; voiceSources.current = sources; setVoiceDialog({ context: captured, epoch, id: selectedModel.id, name: selectedModel.label, supportsVoiceClone: selectedModel.supportsVoiceClone === true, supportsVoiceDesign: selectedModel.supportsVoiceDesign === true, canListVoices: selectedModel.canListVoices === true }) }).catch(() => { if (captured === voiceContext.current) setVoiceNotice(language === 'zh' ? '当前音频引用不可读取，请修复后重试。' : 'Current audio references are unavailable. Repair them and retry.') }).finally(() => { voiceOpening.current = false }) }}>{language === 'zh' ? '管理音色' : 'Manage voices'}</button> : null}
      {voiceDialog && voiceDialog.context === currentContext && voiceDialog.epoch === voiceContextEpoch.current && getVideoToolApi() ? <CanvasComposerModalScope enabled><ChatAudioVoiceDialog api={getVideoToolApi()!} model={voiceDialog} sources={voiceSources.current} language={language} onClose={() => setVoiceDialog(undefined)} onChanged={async change => {
        const captured = voiceDialog.id, context = voiceDialog.context, epoch = voiceDialog.epoch, api = getVideoToolApi()
        const current = () => voiceModelRef.current === captured && voiceContext.current === context && voiceContextEpoch.current === epoch
        if (!api || !current() || change.modelConfigId !== captured) return
        const refresh = ++voiceRefresh.current
        const scope = await api.getVoiceResourceScope({ modelConfigId: captured })
        if (scope !== change.scope || !current() || refresh !== voiceRefresh.current) return
        const voices = await api.listVoiceResources({ modelConfigId: captured })
        if (await api.getVoiceResourceScope({ modelConfigId: captured }) !== scope) return
        if (current() && refresh === voiceRefresh.current)
          setExtraVoices({ modelId: captured, context, scope, voices })
      }} /></CanvasComposerModalScope> : null}
      {inlineEndControl}
      {voiceNotice ? (
        <output className="audio-voice-change-notice" aria-live="polite">
          {voiceNotice}
        </output>
      ) : null}
    </div>
  )
}

/** Long-form writing remains separate from scalar parameter state in either host. */
export const AudioCreationContent = ({
  actions,
  description,
  disabled,
  data,
  language,
  lyricsExtras,
  lyricsRef,
  section = 'all',
}: Readonly<{
  actions: AudioContentConfiguration
  description?: ReactNode
  lyricsExtras?: ReactNode
  lyricsRef?: Ref<HTMLTextAreaElement>
  section?: 'all' | 'methods' | 'lyrics'
  disabled: boolean
  data: AudioComposerValue
  language: 'zh' | 'en'
}>): JSX.Element | null => {
  const copy = audioUiCopy(language)
  const intent = intentForValue(data, actions.modelOptions)
  const selectedModel = actions.modelOptions.find((option) => option.id === data.modelConfigId)
  const supportedMusicModes = selectedModel?.musicInputModes ?? ['description', 'lyrics']
  const content = data.audioContent ?? { lyrics: '', instrumental: false, musicInputMode: 'description' as const }
  const update = (patch: Partial<NonNullable<WorkflowAudioGenerationNode['data']['audioContent']>>) =>
    actions.onChange({
      audioContent: { ...content, ...patch },
      ...(data.transferRecipe
        ? { transferRecipe: completeWorkflowTransferRecipeFields(data.transferRecipe, { audioContent: patch })! }
        : {}),
    })
  if (intent !== 'music') return null
  const instrumentalAllowed = selectedModel?.supportsInstrumental === true
  return (
    <div className="audio-creation-editor audio-compact-control-surface">
      {section !== 'lyrics' ? <div className="audio-creation-methods">
        <WorkflowCompactOptionMenu
          compact
          label={copy.musicInputMode}
          emptyLabel={language === 'zh' ? '原方式不受支持' : 'Previous mode unsupported'}
          disabled={disabled || !selectedModel}
          value={content.musicInputMode}
          options={supportedMusicModes.map((value) => ({
            value,
            label: value === 'description' ? copy.description : value === 'lyrics' ? copy.lyricsMode : copy.autoLyrics,
          }))}
          onSelect={(value) => {
            if (value === 'description' || value === 'lyrics' || value === 'auto_lyrics')
              update({ musicInputMode: value })
          }}
        />
        {instrumentalAllowed || content.instrumental ? (
          <label className="audio-shared-parameter-toggle">
            <input
              checked={content.instrumental}
              disabled={disabled || (!instrumentalAllowed && !content.instrumental)}
              onChange={(event) => update({ instrumental: event.currentTarget.checked })}
              type="checkbox"
            />
            {copy.instrumental}
            {data.transferRecipe?.missingFields.includes('instrumental') ? (
              <button type="button" disabled={disabled} onClick={() => update({ instrumental: false })}>
                {language === 'zh' ? '设为关闭' : 'Set off'}
              </button>
            ) : null}
          </label>
        ) : null}
      </div> : null}
      {section === 'all' ? description : null}
      {section !== 'methods' && !content.instrumental && supportedMusicModes.includes('lyrics') && content.musicInputMode === 'lyrics' ? (
        <>
          <label>
            <span>{copy.lyrics}</span>
            <textarea ref={lyricsRef}
              aria-label={copy.lyrics}
              disabled={disabled}
              maxLength={12000}
              onChange={(event) => update({ lyrics: event.currentTarget.value })}
              placeholder={copy.lyricsPlaceholder}
              value={content.lyrics}
            />
          </label>
          {lyricsExtras}
        </>
      ) : null}
    </div>
  )
}
