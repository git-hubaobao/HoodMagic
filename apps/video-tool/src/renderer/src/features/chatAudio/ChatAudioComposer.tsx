import { musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import { Check, LoaderCircle, Plus, X } from 'lucide-react'
import { type ClipboardEvent, type DragEvent, useEffect, useId, useRef, useState } from 'react'
import { audioReferenceDraftPolicy } from '../../../../shared/audioReferenceDraftPolicy'
import { ActionMenu } from '../../components/ActionMenu'
import { isCurrentAudioReferenceSelection, type AudioReferenceSelectionSession } from './audioReferenceSelectionSession'
import { ChatAudioClientError } from '../../../../shared/ipc/chatAudio'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatAudioModeDraft, ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { audioDisplayParameterChange } from '../../components/generation/audioParameterPresentation'
import { ChatComposerShell } from '../../components/generation/ChatComposerShell'
import { ComposerPrompt, ComposerSelect, ComposerSubmit } from '../../components/generation/MediaComposer'
import { ModalSurface } from '../../components/ModalSurface'
import { WorkflowCompactOptionMenu } from '../../components/workflow/WorkflowNodeControls'
import { WorkflowParameterPanel } from '../../components/workflow/WorkflowParameterControls'
import { audioOptionLabel, audioSummary } from '../../i18n/audioUi'
import { chatMediaKindChoice } from '../../views/generation/chatModeChoices'
import type { PromptTemplateOpenRequest } from '../../views/promptTemplateLibraryOperations'
import { TemplateTextButton } from '../templates/TemplateTextButton'
import { useTemplateTextTarget } from '../templates/useTemplateTextTarget'
import { chatAudioCreationControls, chatAudioDefaultParameters, validateChatAudioEditor } from './audioDraftValidation'
import { ChatAudioHelperDialog, type ChatAudioHelperSeed, type ChatAudioPreparedCover } from './ChatAudioHelperDialog'
import { ChatAudioParameterFields } from './ChatAudioParameterFields'
import { ChatAudioReferenceChip } from './ChatAudioReferenceChip'
import { ChatAudioReferencePicker } from './ChatAudioReferencePicker'
import { ChatAudioVoiceDialog } from './ChatAudioVoiceDialog'
import { chatAudioCopy, chatAudioError } from './chatAudioUi'
import type { ChatAudioController } from './useChatAudioController'
import '../../components/generation/audio-generation-content.css'

export function ChatAudioComposer({
  api,
  controller,
  workspaceItemId,
  language,
  onMediaKindChange,
  onOpenPromptTemplates,
}: Readonly<{
  api: VideoToolApi
  controller: ChatAudioController
  workspaceItemId: string
  language: 'zh' | 'en'
  onMediaKindChange(mode: 'image' | 'video' | 'audio'): void
  onOpenPromptTemplates?: ((request: PromptTemplateOpenRequest) => void) | undefined
}>) {
  const c = chatAudioCopy(language),
    { drafts, draft, configuration, configurationError, configurationLoading } = controller
  const mode = draft.draft.mode,
    active = draft.draft[mode],
    models = configuration?.models.filter((model) => model.mode === mode) ?? [],
    model = models.find((model) => model.id === active.modelConfigId)
  const promptId = useId(),
    lyricsId = useId()
  const promptRef = useRef<HTMLTextAreaElement>(null),
    lyricsRef = useRef<HTMLTextAreaElement>(null),
    conflictId = useId()
  const [picker, setPicker] = useState<{ session: AudioReferenceSelectionSession; files?: readonly File[]; nativeImport?: boolean }>(),
    [helper, setHelper] = useState<ChatAudioHelperSeed>(),
    [cover, setCover] = useState<ChatAudioPreparedCover>()
  const [notice, setNotice] = useState(''),
    [localError, setLocalError] = useState(''),
    [drag, setDrag] = useState(false),
    [conflictBusy, setConflictBusy] = useState(false)
  const [voiceModel, setVoiceModel] = useState<ChatAudioModel>()
  const voiceSources = useRef<readonly import('../../components/settings/VoiceCloneForm').VoiceCloneSourceOption[]>([])
  const selectionSession = useRef<AudioReferenceSelectionSession | undefined>(undefined)
  const selectionContext = useRef({ workspaceItemId, mode, drafts, active: controller.active })
  selectionContext.current = { workspaceItemId, mode, drafts, active: controller.active }
  const conflictGate = useRef(false)
  const ready = draft.phase === 'ready',
    constraints = model ? chatAudioCreationControls(model) : undefined
  const referencePolicy = audioReferenceDraftPolicy(mode, model?.references)
  const closePicker = () => { selectionSession.current = undefined; setPicker(undefined) }
  useEffect(() => {
    closePicker()
    return () => { selectionSession.current = undefined }
  }, [workspaceItemId, mode, controller.active])
  const patch = (value: Partial<ChatAudioModeDraft>) => {
    drafts.patchMode(mode, value)
    setLocalError('')
    setNotice('')
  }
  const soleParameter = model?.parameters.controls.length === 1 ? model.parameters.controls[0] : undefined
  const canUseDirectParameter = soleParameter?.kind === 'select' && !model?.supportsLyricsGeneration && !model?.supportsCoverPreparation && !model?.supportsVoiceClone && (!active.parameterState || active.parameterState.schemaId === model?.parameters.schemaId)
  const promptTarget = useTemplateTextTarget(
    { kind: 'chat', workspaceItemId, field: `audio:${mode}:prompt` },
    active.prompt,
    (prompt) => patch({ prompt }),
    () => drafts.getSnapshot().editRevision,
  )
  const lyricsTarget = useTemplateTextTarget(
    { kind: 'chat', workspaceItemId, field: `audio:${mode}:lyrics` },
    active.lyrics,
    (lyrics) => patch({ lyrics }),
    () => drafts.getSnapshot().editRevision,
  )
  const dormantDescription =
    mode === 'music' && musicDescriptionIsDormant(model?.parameters.schemaId, model?.upstreamModel, active)
  const lyricsVisible = mode === 'music' && model?.supportsLyrics && !active.instrumental && active.musicInputMode === 'lyrics'
  const invalid = ready ? validateChatAudioEditor(model, active) : undefined
  const coverChanged = Boolean(cover && cover.editRevision !== draft.editRevision)
  const run = async (action: () => Promise<unknown>) => {
    try {
      setLocalError('')
      await action()
    } catch (failure) {
      setLocalError(chatAudioError(failure, language))
    }
  }
  const submit = () => {
    if (
      !ready ||
      draft.submission === 'submitting' ||
      !configuration?.enabled ||
      (!draft.pending && (invalid || coverChanged))
    )
      return
    void run(async () => {
      await drafts.submit(cover?.operationId)
      setCover(undefined)
    })
  }
  const chooseModel = (id: string) => {
    const selected = models.find((item) => item.id === id)
    if (!selected) return
    patch({ modelConfigId: selected.id, parameterState: chatAudioDefaultParameters(selected) })
    setNotice(c.modelChanged)
  }
  const openPicker = (files?: readonly File[], nativeImport = false, replaceEntryId?: string) => {
    if (!ready || referencePolicy.maxTotal < 1) return
    if (!replaceEntryId && active.references.length >= referencePolicy.maxTotal) {
      setLocalError(language === 'zh' ? '已达到素材数量上限，请使用替换操作。' : 'The input is full. Use Replace to choose another material.')
      return
    }
    const session: AudioReferenceSelectionSession = {
      workspaceItemId, mode, editRevision: drafts.getSnapshot().editRevision, selectionToken: crypto.randomUUID(),
      ...(replaceEntryId ? { replaceEntryId } : {}),
    }
    selectionSession.current = session
    setPicker({ session, ...(files ? { files } : {}), ...(nativeImport ? { nativeImport } : {}) })
  }
  const drop = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    setDrag(false)
    if (!referencePolicy.maxTotal) { setLocalError(c.referenceUnavailable); return }
    openPicker(Array.from(event.dataTransfer.files))
  }
  const paste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData.files)
    if (!files.length) return
    event.preventDefault()
    event.stopPropagation()
    if (!referencePolicy.maxTotal) { setLocalError(c.referenceUnavailable); return }
    openPicker(files)
  }
  const resolveConflict = async (choice: 'keep-local' | 'use-saved') => {
    if (conflictGate.current) return
    conflictGate.current = true
    setConflictBusy(true)
    try {
      await drafts.resolveConflict(choice)
    } catch (failure) {
      setLocalError(chatAudioError(failure, language))
    } finally {
      conflictGate.current = false
      setConflictBusy(false)
    }
  }
  const conflict = draft.conflict
  return (
    <div className="chat-audio-composer-dock dream-composer-dock" onPaste={paste}>
      <ChatComposerShell
        mediaKind="audio"
        dragActive={drag}
        onDragOver={(event) => {
          if (Array.from(event.dataTransfer.types).includes('Files')) {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
            setDrag(true)
          }
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
            setDrag(false)
        }}
        onDrop={drop}
        referenceSlot={
          active.references.length ? (
            <div className="chat-audio-reference-strip">
              {active.references.map((reference) => (
                <ChatAudioReferenceChip
                  key={`${mode}:${reference.entryId}`}
                  api={api}
                  reference={reference}
                  language={language}
                  onReplace={() => openPicker(undefined, false, reference.entryId)}
                  onRemove={() =>
                    patch({ references: active.references.filter((item) => item.entryId !== reference.entryId) })
                  }
                />
              ))}
            </div>
          ) : undefined
        }
        promptSlot={
          <div className="chat-audio-writing" data-audio-editor-mode={mode}>
            {!ready ? (
              <output className="chat-audio-loading">
                {draft.loadError ? (
                  <>
                    <span>{chatAudioError(draft.loadError, language)}</span>
                    <button className="secondary-button" type="button" onClick={() => void run(() => drafts.load())}>
                      {c.refresh}
                    </button>
                  </>
                ) : (
                  c.loading
                )}
              </output>
            ) : (
              <>
                {ready && mode === 'music' && model ? (
                  <div className="chat-audio-music-controls">
                    <WorkflowCompactOptionMenu
                      compact
                      label={c.inputMode}
                      emptyLabel={language === 'zh' ? '原方式不受支持' : 'Previous mode unsupported'}
                      value={active.musicInputMode}
                      options={(constraints?.musicInputModes ?? []).map((value) => ({
                        value,
                        label:
                          value === 'description' ? c.description : value === 'lyrics' ? c.lyricsMode : c.autoLyrics,
                      }))}
                      onSelect={(value) => {
                        if (value === 'description' || value === 'lyrics' || value === 'auto_lyrics')
                          patch({ musicInputMode: value })
                      }}
                    />
                    {constraints?.supportsInstrumental || active.instrumental ? (
                      <label className="chat-audio-toggle">
                        <input
                          type="checkbox"
                          checked={active.instrumental}
                          disabled={!constraints?.supportsInstrumental && !active.instrumental}
                          onChange={(event) => patch({ instrumental: event.target.checked })}
                        />
                        {c.instrumental}
                      </label>
                    ) : null}
                  </div>
                ) : null}
                {!dormantDescription ? (
                  <>
                    <label className="chat-audio-prompt-label" htmlFor={promptId}>
                      <span>{mode === 'speech' ? c.prompt : mode === 'music' ? c.musicPrompt : c.soundPrompt}</span>
                      <ComposerPrompt
                        ref={promptRef}
                        id={promptId}
                        aria-label={mode === 'speech' ? c.prompt : mode === 'music' ? c.musicPrompt : c.soundPrompt}
                        value={active.prompt}
                        rows={mode === 'speech' ? 3 : 2}
                        maxLength={9999}
                        placeholder={mode === 'speech' ? c.promptPlaceholder : mode === 'music' ? c.musicPlaceholder : c.soundPlaceholder}
                        onChange={(event) => promptTarget.set(event.target.value)}
                        onKeyDown={(event) => {
                          if (
                            (event.ctrlKey || event.metaKey) &&
                            event.key === 'Enter' &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault()
                            event.stopPropagation()
                            submit()
                          }
                        }}
                      />
                    </label>
                    <div className="chat-audio-editor-tools">
                      <div className="chat-audio-save-indicator" aria-live="polite" title={notice || undefined}>
                        {notice ? <span className="chat-audio-inline-notice">{notice}</span> : null}
                        {draft.saving ? (
                          <>
                            <LoaderCircle size={12} className="spin" />
                            {c.saving}
                          </>
                        ) : draft.dirty ? (
                          <>
                            <span className="chat-audio-dirty-dot" />
                            {c.unsaved}
                          </>
                        ) : ready ? (
                          <>
                            <Check size={12} />
                            {c.saved}
                          </>
                        ) : null}
                        {draft.accepted ? <span>{c.submitted}</span> : null}
                      </div>
                      <span className={constraints && active.prompt.length > constraints.promptMax ? 'has-error' : ''}>
                        {active.prompt.length} / {constraints?.promptMax ?? 9999}
                      </span>
                    </div>
                  </>
                ) : null}
                {lyricsVisible ? (
                  <>
                    <label className="chat-audio-prompt-label" htmlFor={lyricsId}>
                      <span>{c.lyrics}</span>
                      <ComposerPrompt
                        ref={lyricsRef}
                        id={lyricsId}
                        value={active.lyrics}
                        aria-label={c.lyrics}
                        rows={3}
                        maxLength={12000}
                        onChange={(event) => lyricsTarget.set(event.target.value)}
                      />
                    </label>
                    <div className="chat-audio-editor-tools">
                      <span className="chat-audio-lyrics-count">
                        {active.lyrics.length} / {constraints?.lyricsMax ?? 12000}
                      </span>
                    </div>
                  </>
                ) : null}
                {mode === 'speech' && active.speechInstruction && !constraints?.supportsSpeechInstruction ? (
                  <p className="chat-audio-notice">
                    {language === 'zh'
                      ? '当前型号不支持独立演绎说明。原说明已保留，可复制后移除。'
                      : 'This model does not accept separate performance instructions. The original remains available to copy.'}
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => void run(() => navigator.clipboard.writeText(active.speechInstruction))}
                    >
                      {c.copy}
                    </button>
                    <button type="button" className="ghost-button" onClick={() => patch({ speechInstruction: '' })}>
                      {language === 'zh' ? '移除不支持的说明' : 'Remove unsupported direction'}
                    </button>
                  </p>
                ) : null}
              </>
            )}
          </div>
        }
        toolbarSlot={
          <div className="chat-audio-toolbar audio-compact-control-surface">
            <ComposerSelect choice={chatMediaKindChoice('audio', language === 'zh', (value) => {
              closePicker()
              onMediaKindChange(value)
            })} />
            <WorkflowCompactOptionMenu
              compact
              label={c.audio}
              emptyLabel={c.speech}
              value={mode}
              disabled={!ready}
              options={[
                { value: 'speech', label: c.speech },
                { value: 'music', label: c.music },
                { value: 'video_to_sound', label: c.video_to_sound },
                { value: 'text_to_sound', label: c.text_to_sound },
              ]}
              onSelect={(value) => {
                if (value === 'speech' || value === 'music' || value === 'video_to_sound' || value === 'text_to_sound') { closePicker(); drafts.selectMode(value) }
              }}
            />
            <WorkflowCompactOptionMenu
              compact
              wide
              label={c.model}
              emptyLabel={
                active.modelConfigId && !model
                  ? language === 'zh'
                    ? '原型号已不可用'
                    : 'Previous model unavailable'
                  : !models.length && !configurationLoading
                    ? language === 'zh' ? '暂无可用模型' : 'No available models'
                    : c.chooseModel
              }
              value={active.modelConfigId ?? ''}
              disabled={!ready || configurationLoading}
              options={models.map((option) => ({ value: option.id, label: option.name }))}
              onSelect={chooseModel}
            />
            <WorkflowParameterPanel
              variant="audio"
              compact={(model?.parameters.controls.length ?? 0) <= 3}
              {...(model && canUseDirectParameter && soleParameter?.kind === 'select' ? { directSelect: {
                value: String(active.parameterState?.values[soleParameter.key] ?? soleParameter.defaultValue),
                options: soleParameter.options.map(option => ({ value: String(option.value), label: audioOptionLabel(soleParameter.key, option, language) })),
                onSelect: (value: string) => { const option = soleParameter.options.find(option => String(option.value) === value); if (option) patch({ parameterState: { schemaId: model.parameters.schemaId, values: audioDisplayParameterChange(model.parameters, active.parameterState?.values ?? chatAudioDefaultParameters(model).values, soleParameter.key, option.value) } }) },
              } } : {})}
              label={c.parameters}
              disabled={!ready || !model}
              summary={
                model
                  ? audioSummary(
                      model.parameters.controls,
                      active.parameterState?.schemaId === model.parameters.schemaId
                        ? active.parameterState.values
                        : chatAudioDefaultParameters(model).values,
                      language,
                    ) || c.parameters
                  : c.parameters
              }
            >
              {model ? (
                <div className="chat-audio-expanded-parameters">
                  {' '}
                  {model.supportsLyricsGeneration ? (
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={!active.prompt.trim() || Boolean(draft.pending)}
                      onClick={() => setHelper({ id: crypto.randomUUID(), kind: 'lyrics', snapshot: drafts.capture() })}
                    >
                      {c.generateLyrics}
                    </button>
                  ) : null}
                  {model.supportsCoverPreparation ? (
                    <button
                      type="button"
                      className="ghost-button"
                      disabled={active.references.length !== 1 || active.instrumental || Boolean(draft.pending)}
                      onClick={() => setHelper({ id: crypto.randomUUID(), kind: 'cover', snapshot: drafts.capture() })}
                    >
                      {c.prepareCover}
                    </button>
                  ) : null}
                  <ChatAudioParameterFields
                    model={model}
                    draft={active}
                    language={language}
                    disabled={!ready}
                    onChange={patch}
                  />
                  {model.supportsVoiceClone || model.supportsVoiceDesign || model.canListVoices ? (
                    <button type="button" className="secondary-button" onClick={() => { voiceSources.current = active.references.map((reference, index) => ({ label: `${language === 'zh' ? '当前引用音频' : 'Current audio reference'} ${index + 1}`, source: { kind: 'library_entry', ...reference } })); setVoiceModel(model) }}>
                      {c.chooseVoice}{model.supportsVoiceClone ? ` / ${c.cloneVoice}` : ''}
                    </button>
                  ) : null}
                  {active.parameterState?.schemaId !== undefined &&
                  active.parameterState.schemaId !== model.parameters.schemaId ? (
                    <p role="alert">
                      {language === 'zh'
                        ? '参数定义已变化，请确认使用当前默认值。'
                        : 'The parameter definition changed. Confirm the current defaults.'}
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() => patch({ parameterState: chatAudioDefaultParameters(model) })}
                      >
                        {language === 'zh' ? '重置当前型号参数' : 'Reset model parameters'}
                      </button>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </WorkflowParameterPanel>
            <div className="audio-generation-composer__templates">
              <TemplateTextButton
                variant="canvas"
                target={promptTarget}
                label={mode === 'speech' ? c.prompt : mode === 'music' ? c.musicPrompt : c.soundPrompt}
                language={language}
                inputRef={promptRef}
                onOpen={onOpenPromptTemplates}
                disabled={!ready || dormantDescription}
              />
              {ready && lyricsVisible ? (
                <TemplateTextButton
                  variant="canvas"
                  target={lyricsTarget}
                  displayText={language === 'zh' ? '歌词模板' : 'Lyrics templates'}
                  label={c.lyrics}
                  language={language}
                  inputRef={lyricsRef}
                  onOpen={onOpenPromptTemplates}
                />
              ) : null}
            </div>
            {referencePolicy.maxTotal > 0 ? (
              <ActionMenu
                label={mode === 'video_to_sound'
                  ? active.references.length ? language === 'zh' ? '替换视频' : 'Replace video' : language === 'zh' ? '添加视频' : 'Add video'
                  : c.addReference}
                icon={<Plus size={16} />}
                disabled={!ready || (mode !== 'video_to_sound' && active.references.length >= referencePolicy.maxTotal)}
                items={[
                  { id: 'upload', label: language === 'zh' ? mode === 'video_to_sound' ? '上传本地视频' : '上传本地素材' : mode === 'video_to_sound' ? 'Upload local video' : 'Upload local material', onSelect: () => openPicker(undefined, true, mode === 'video_to_sound' ? active.references[0]?.entryId : undefined) },
                  { id: 'library', label: language === 'zh' ? '从素材库选择' : 'Choose from library', onSelect: () => openPicker(undefined, false, mode === 'video_to_sound' ? active.references[0]?.entryId : undefined) },
                ]}
              />
            ) : null}
          </div>
        }
        submitSlot={
          <ComposerSubmit
            label={draft.submission === 'submitting' ? c.submitting : c.generate}
            status={draft.submission === 'submitting' ? 'busy' : 'run'}
            reason={invalid ? chatAudioError(invalid, language) : c.generate}
            disabled={
              !ready ||
              !configuration?.enabled ||
              draft.submission === 'submitting' ||
              (!draft.pending && (Boolean(invalid) || coverChanged))
            }
            onClick={submit}
          />
        }
        statusSlot={
          <div className="chat-audio-status-area">
            {configurationError ? (
              <p role="alert">
                {chatAudioError(configurationError, language)}
                <button type="button" className="ghost-button" onClick={() => void run(controller.reloadConfiguration)}>
                  {c.refresh}
                </button>
              </p>
            ) : configuration && !configuration.enabled ? (
              <p>{c.disabled}</p>
            ) : null}
            {draft.saveError ? (
              <p role="alert">
                {chatAudioError(draft.saveError, language)}
                <button
                  type="button"
                  className="ghost-button"
                  disabled={draft.saving}
                  onClick={() => void run(() => drafts.save())}
                >
                  {c.retrySave}
                </button>
                <button type="button" className="ghost-button" onClick={() => void run(() => drafts.inspectConflict())}>
                  {c.inspect}
                </button>
              </p>
            ) : null}
            {ready && model && invalid && active.prompt.trim() ? (
              <output className="chat-audio-validation">{chatAudioError(invalid, language)}</output>
            ) : null}
            {localError || draft.submitError ? (
              <p role="alert">{localError || chatAudioError(draft.submitError!, language)}</p>
            ) : null}
            {draft.submission === 'unknown' ? (
              <div className="chat-audio-notice">
                <p>{c.unknown}</p>
                <div>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => void run(() => drafts.checkAcceptance())}
                  >
                    {c.check}
                  </button>
                  <button className="secondary-button" type="button" onClick={() => void run(() => drafts.submit())}>
                    {c.redeliver}
                  </button>
                </div>
                {draft.pending ? (
                  <details>
                    <summary>{c.acceptedInput}</summary>
                    <pre>{draft.pending.snapshot.draft[draft.pending.snapshot.draft.mode].prompt}</pre>
                  </details>
                ) : null}
              </div>
            ) : null}
            {draft.rejected ? (
              <details>
                <summary>{c.rejectedInput}</summary>
                <pre>{draft.rejected.snapshot.draft[draft.rejected.snapshot.draft.mode].prompt}</pre>
                <button
                  className="ghost-button"
                  type="button"
                  onClick={() =>
                    void run(() =>
                      navigator.clipboard.writeText(
                        draft.rejected!.snapshot.draft[draft.rejected!.snapshot.draft.mode].prompt,
                      ),
                    )
                  }
                >
                  {c.copy}
                </button>
              </details>
            ) : null}
            {cover ? (
              <p className="chat-audio-notice">
                {coverChanged ? c.coverExpired : c.coverReady}
                <button type="button" className="ghost-button" onClick={() => setCover(undefined)}>
                  {c.oneStep}
                </button>
              </p>
            ) : null}
          </div>
        }
      ></ChatComposerShell>
      {picker ? (
        <ChatAudioReferencePicker
          key={picker.session.selectionToken}
          api={api}
          acceptedMedia={referencePolicy.acceptedMedia}
          maxTotal={referencePolicy.maxTotal}
          session={picker.session}
          selected={active.references.filter((reference) => reference.entryId !== picker.session.replaceEntryId)}
          language={language}
          {...(picker.files ? { initialFiles: picker.files } : {})}
          {...(picker.nativeImport ? { nativeImport: true } : {})}
          onClose={closePicker}
          onChoose={async (choices, captured) => {
            const context = selectionContext.current
            const now = context.drafts.getSnapshot()
            const current = selectionSession.current
            if (
              context.drafts !== drafts || !context.active || now.phase !== 'ready' || !current ||
              !isCurrentAudioReferenceSelection(captured, { ...current, workspaceItemId: context.workspaceItemId, mode: now.draft.mode, editRevision: now.editRevision })
            ) throw new ChatAudioClientError({ code: 'chat_audio_draft_conflict', retryable: false, outcome: 'rejected' })
            const references = now.draft[captured.mode].references
            if (captured.replaceEntryId && !references.some((item) => item.entryId === captured.replaceEntryId))
              throw new ChatAudioClientError({ code: 'chat_audio_draft_conflict', retryable: false, outcome: 'rejected' })
            const retained = references.filter((item) => item.entryId !== captured.replaceEntryId)
            const next = [...retained]
            for (const choice of choices) if (!next.some((item) => item.entryId === choice.entryId)) next.push(choice)
            if (!choices.length || next.length > referencePolicy.maxTotal)
              throw new ChatAudioClientError({ code: 'chat_audio_reference_invalid', retryable: false, outcome: 'rejected' })
            setLocalError('')
            setNotice('')
            try {
              await context.drafts.selectReferences(captured.mode, next, () => {
                const live = selectionContext.current, latest = live.drafts.getSnapshot(), session = selectionSession.current
                return live.drafts === drafts && live.active && latest.phase === 'ready' && Boolean(session &&
                  isCurrentAudioReferenceSelection(captured, { ...session, workspaceItemId: live.workspaceItemId, mode: latest.draft.mode, editRevision: latest.editRevision }))
              })
            } catch (failure) {
              if (selectionContext.current.drafts === drafts && selectionSession.current?.selectionToken === captured.selectionToken) {
                closePicker()
                if (!drafts.getSnapshot().saveError) setLocalError(chatAudioError(failure, language))
              }
              throw failure
            }
            if (selectionContext.current.drafts !== drafts || !selectionContext.current.active ||
              selectionContext.current.mode !== captured.mode || selectionSession.current?.selectionToken !== captured.selectionToken) return
            const updated = { ...current, editRevision: drafts.getSnapshot().editRevision }
            selectionSession.current = updated
            setPicker((previous) => previous?.session.selectionToken === updated.selectionToken ? { ...previous, session: updated } : previous)
            if (referencePolicy.maxTotal === 1 || captured.replaceEntryId || picker.files || picker.nativeImport) closePicker()
          }}
        />
      ) : null}
      {voiceModel ? (
        <ChatAudioVoiceDialog
          api={api}
          model={voiceModel}
          sources={voiceSources.current}
          language={language}
          onClose={() => setVoiceModel(undefined)}
          onChanged={async () => {
            await controller.reloadConfiguration().catch(() => {})
          }}
        />
      ) : null}
      {helper ? (
        <ChatAudioHelperDialog
          key={helper.id}
          api={api}
          seed={helper}
          drafts={drafts}
          language={language}
          onClose={() => setHelper(undefined)}
          onPrepared={setCover}
        />
      ) : null}
      <ModalSurface
        open={Boolean(conflict)}
        portal
        labelledBy={conflictId}
        backdropClassName="modal-backdrop"
        surfaceClassName="chat-audio-dialog chat-audio-conflict-dialog"
        onClose={() => {
          if (!conflictGate.current) drafts.dismissConflict()
        }}
      >
        <header>
          <h2 id={conflictId}>{c.conflict}</h2>
          <button
            className="icon-button"
            type="button"
            disabled={conflictBusy}
            aria-label={c.close}
            onClick={() => drafts.dismissConflict()}
          >
            <X size={18} />
          </button>
        </header>
        <p>{c.conflictHint}</p>
        <div className="chat-audio-conflict-versions">
          <section>
            <h3>{c.latestInput}</h3>
            <pre>{draft.draft.speech.prompt}</pre><pre>{draft.draft.video_to_sound.prompt}</pre><pre>{draft.draft.text_to_sound.prompt}</pre>
            <pre>
              {draft.draft.music.prompt}
              {'\n'}
              {draft.draft.music.lyrics}
            </pre>
          </section>
          <section>
            <h3>{c.inspect}</h3>
            <pre>{conflict?.draft.speech.prompt}</pre><pre>{conflict?.draft.video_to_sound.prompt}</pre><pre>{conflict?.draft.text_to_sound.prompt}</pre>
            <pre>
              {conflict?.draft.music.prompt}
              {'\n'}
              {conflict?.draft.music.lyrics}
            </pre>
          </section>
        </div>
        {localError ? <p role="alert">{localError}</p> : null}
        <footer>
          <button
            className="secondary-button"
            type="button"
            disabled={conflictBusy}
            onClick={() => drafts.dismissConflict()}
          >
            {language === 'zh' ? '保留两份，返回编辑' : 'Keep both; return to editing'}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={conflictBusy || Boolean(draft.pending)}
            onClick={() => void resolveConflict('use-saved')}
          >
            {c.useSaved}
          </button>
          <button
            className="primary-button"
            type="button"
            disabled={conflictBusy || Boolean(draft.pending)}
            onClick={() => void resolveConflict('keep-local')}
          ><span className="action-label">
            {c.keepLocal}
          </span></button>
        </footer>
      </ModalSurface>
    </div>
  )
}
