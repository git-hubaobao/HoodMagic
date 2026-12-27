import { parseVideoOperationParameters } from '@hoodmagic/video-core'
import { OfficialPortraitReferenceControl } from '../../components/generation/OfficialPortraitReferenceControl'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AtSign, AudioLines, LoaderCircle, X } from 'lucide-react'
import { ModalSurface } from '../../components/ModalSurface'
import { NotificationCard, NotificationHost } from '../../app/NotificationHost'
import { claimGenerationNotification } from '../../components/generation/generationNotificationDedup'
import { storyboardGenerationActions } from './storyboardGenerationActions'
import { VersionAdoptionButton } from '../../components/generation/VersionAdoptionButton'
import { ComposerMaterialItem } from '../../components/generation/ComposerMaterialStack'
import { ArtifactPreview } from '../../components/workflow/ArtifactPreview'
import { GenerationVersionCard, GenerationVersionText } from '../../components/workflow/GenerationVersionCard'
import type {
  StoryboardCell,
  StoryboardCellVersion,
  StoryboardColumn,
  StoryboardDocument,
  StoryboardGenerationRequest,
  StoryboardGenerationView,
  StoryboardCoverRequest,
} from '../../../../shared/workbench/storyboardContracts'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/providerConfigurationV5Contracts'
import { resolveStoryboardCellModelId } from '../../../../shared/workbench/storyboardCellModelSelection'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { storyboardReferencePrompt } from '../../../../shared/workbench/storyboardReferencePrompt'
import { isStoryboardGeneratedColumn } from '../../../../shared/workbench/storyboardColumnCategories'
import { StoryboardContextPicker } from './StoryboardContextPicker'
import { StoryboardReferencePicker } from './StoryboardReferencePicker'
import { flushStoryboardBookHosts, registerStoryboardHost, storyboardCellSession } from './storyboardHostSessions'
import { StoryboardGenerationContent, storyboardDraftReferenceMediaKinds } from './StoryboardGenerationParameters'
import { StoryboardDraftReferences } from './StoryboardDraftReferences'
import { ComposerPrompt, ComposerSubmit } from '../../components/generation/MediaComposer'
import { StoryboardEditorController } from './StoryboardEditorController'
import { storyboardVersionAdoptionOperation } from './storyboardVersionAdoption'
import { storyboardCellHistoryItems } from './storyboardHistoryProjection'
import { TemplateTextButton } from '../templates/TemplateTextButton'
import { useTemplateTextTarget } from '../templates/useTemplateTextTarget'
import { WorkbenchTemplatesView } from '../templates/WorkbenchTemplatesView'
import type { PromptTemplateOpenRequest } from '../../views/promptTemplateLibraryOperations'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'

export function StoryboardCellComposer({
  api,
  controller,
  cell,
  column,
  document,
  catalog,
  language,
  onClose,
  onSave,
  hostId='storyboard-main',
  onReturnToCell,
  onNextCell,
  getBodyEditor,
  onHistoryViewChange,
}: Readonly<{
  api: import('../../../../shared/video').VideoToolApi
  controller: StoryboardEditorController
  cell: StoryboardCell
  column: StoryboardColumn
  document: StoryboardDocument
  catalog: ProviderRuntimeCatalogPublicDto
  language: StoryboardLanguage
  onClose(): Promise<void>
  onSave?: (() => Promise<void>) | undefined
  hostId?:string
  onReturnToCell?:()=>void
  onNextCell?:()=>void
  getBodyEditor?:()=>HTMLTextAreaElement|null
  onHistoryViewChange?: (historyView: boolean) => void
}>) {
  const mediaPreviewTitleId = useId()
  const [mediaPreview,setMediaPreview]=useState<StoryboardCellVersion>()
  const session=useMemo(()=>storyboardCellSession(cell.bookId,hostId+':'+controller.clientId,cell.cellId,()=>{const value={
    pending:{current:undefined as Pick<StoryboardGenerationRequest,'commandId'|'target'>|undefined},
    pendingImport:{current:undefined as (() => Promise<unknown>)|undefined},
    coverRequest:{current:undefined as StoryboardCoverRequest|undefined},
    coverReady:{current:undefined as string|undefined},
    gate:{current:false},generation:undefined as StoryboardGenerationView|undefined,error:undefined as { message: string; eventId: string }|undefined,
    releases:new Set<()=>void>(),listeners:new Set<()=>void>(),prepare:async()=>{},
  };value.prepare=async()=>{if(value.pendingImport.current||value.gate.current||(value.pending.current&&!value.generation))throw new Error('storyboard_operation_unconfirmed')};Object.assign(value.prepare,{getRevision:()=>JSON.stringify([value.gate.current,Boolean(value.pendingImport.current),value.pending.current?.commandId,value.generation?.state])});return value}),[cell.bookId,cell.cellId,hostId,controller.clientId])
  const activeSession = useRef(session)
  activeSession.current = session
  const versionsRequest = useRef(0)
  const [historyView,setHistoryView]=useState(false)
  const promptSelection = useRef<{ cellId: string; start: number; end: number; direction: 'forward' | 'backward' | 'none'; scrollTop: number } | undefined>(undefined)
  const [dismissedNotice, setDismissedNotice] = useState('')
  const [visibleNoticeId, setVisibleNoticeId] = useState('')
  const noticeClaim = useRef({ id: '', visible: false })
  useLayoutEffect(() => {
    const selection = promptSelection.current
    if (!historyView && selection?.cellId === cell.cellId && promptRef.current) {
      promptRef.current.setSelectionRange(selection.start, selection.end, selection.direction)
      promptRef.current.scrollTop = selection.scrollTop
    }
  }, [historyView, cell.cellId])
  useEffect(() => {
    onHistoryViewChange?.(historyView)
    return () => onHistoryViewChange?.(false)
  }, [historyView, onHistoryViewChange])
  const composerRoot=useRef<HTMLElement>(null)
  const t = storyboardText(language),
    [versions, setVersions] = useState<readonly StoryboardCellVersion[]>([])
  const [generation, setGeneration] = useState<StoryboardGenerationView|undefined>(session.generation),
    [error, setError] = useState(session.error),
    [busy, setBusy] = useState(session.gate.current)
  const pending=session.pending,gate=session.gate,pendingImport=session.pendingImport,live=useRef(true)
  const notifySession=useCallback(()=>{for(const listener of session.listeners)listener()},[session])
  useEffect(()=>{const refresh=()=>{setBusy(session.gate.current);setError(session.error);setGeneration(session.generation)};session.listeners.add(refresh);refresh();return()=>{session.listeners.delete(refresh)}},[session])
  const reportError = useCallback((failure: unknown) => {
    // Each completed local operation is a new feedback event, even when its
    // message matches a dismissed one. Persist identity with the cell session;
    // generation receipts retain their command/state identity below.
    session.error = { message: storyboardError(failure, language), eventId: crypto.randomUUID() }
    if (live.current && activeSession.current === session) setError(session.error)
    notifySession()
  }, [session, language, notifySession])
  const [recovering, setRecovering] = useState(true)
  const [contextDraft, setContextDraft] = useState<StoryboardCell['draft']>()
  const contextTitleId = useId()
  const [picker, setPicker] = useState<'library'>()
  const [templateRequest, setTemplateRequest] = useState<PromptTemplateOpenRequest>()
  const promptRef = useRef<HTMLTextAreaElement>(null), lyricsRef = useRef<HTMLTextAreaElement>(null)
  const [adoptingVersionId, setAdoptingVersionId] = useState<string>()
  const mediaKind =
    column.kind === 'image'
      ? 'image'
      : column.kind === 'audio'
        ? 'audio'
        : column.kind === 'video'
          ? 'video'
        : column.kind === 'text' || column.kind === 'motion'
          ? 'text'
          : undefined
  const models = catalog.models.filter((model) => model.mediaKind === mediaKind)
  const effectiveModelId = resolveStoryboardCellModelId(cell.draft, mediaKind, catalog.defaults ?? {})
  const effectiveModel = models.find(model => model.modelConfigId === effectiveModelId)
  const audioReferenceKinds = storyboardDraftReferenceMediaKinds(cell.draft, document)
  const coverReferenceCount = cell.draft.mediaSelections.length + (cell.draft.references?.filter(reference => reference.source.kind === 'managed' || reference.source.kind === 'library' || reference.source.kind === 'storyboard_media').length ?? 0)
  const coverReferenceReady = coverReferenceCount === 1 && audioReferenceKinds.length === 1 && audioReferenceKinds[0] === 'audio'
  const address = useMemo(
    () => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }),
    [cell.bookId, cell.rowId, cell.columnId, cell.cellId],
  )
  const readDraft = () => (controller.getCell(cell.cellId) ?? cell).draft
  const inherited = storyboardReferencePrompt(cell, column, document, id => controller.getCell(id))
  const promptValue = inherited?.prompt ?? cell.draft.prompt
  const templateOwner = { kind: 'storyboard' as const, ...address }
  const promptTarget = useTemplateTextTarget({ ...templateOwner, field: `${mediaKind ?? 'text'}:prompt` }, promptValue,
    prompt => {
      const draft = { ...readDraft(), prompt }
      if (!prompt && column.binding.kind === 'reference') draft.promptCleared = true
      else delete draft.promptCleared
      controller.editDraft(cell.cellId, draft)
    }, readDraft)
  const lyricsTarget = useTemplateTextTarget({ ...templateOwner, field: 'audio:music:lyrics' }, cell.draft.audioContent?.lyrics ?? String(cell.draft.parameters.lyrics ?? ''),
    lyrics => { const draft = readDraft(); controller.editDraft(cell.cellId, { ...draft, audioContent: { ...(draft.audioContent ?? { instrumental: false, musicInputMode: 'lyrics' }), lyrics } }) }, readDraft)
  const acceptView = useCallback((view: StoryboardGenerationView) => {
    if(view.target.bookId!==address.bookId||view.target.rowId!==address.rowId||view.target.columnId!==address.columnId||view.target.cellId!==address.cellId)return
    pending.current = storyboardGenerationActions(view).localActive
      ? { commandId: view.commandId, target: view.target } : undefined
    session.generation=view
    notifySession()
  }, [session,address,notifySession])
  const close = async () => {
    if(controller.state.composing)throw new Error('storyboard_composition_pending')
    // The operation belongs to the host session; closing this view does not cancel or discard it.
    await onClose()
  }
  const loadVersions = useCallback(async () => {
    const request = ++versionsRequest.current
    try {
      const next = await api.listStoryboardCellVersions(address)
      if (live.current && activeSession.current === session && request === versionsRequest.current)
        setVersions(next.filter(version => version.cellId === cell.cellId))
    } catch (failure) {
      if (live.current && activeSession.current === session && request === versionsRequest.current) throw failure
    }
  }, [api, address, cell.cellId, session])
  const prepareHost=session.prepare
  const prepareBook = async()=>{await flushStoryboardBookHosts(cell.bookId,new Set([prepareHost]));await controller.load();await controller.flush()}
  useEffect(() => {
    live.current = true
    setRecovering(true)
    setVersions([])
    setMediaPreview(undefined)
    void loadVersions().catch((f) => { if (activeSession.current === session) reportError(f) })
    void api
      .listStoryboardCellGenerations(address)
      .then((views) => {
        if (!live.current || activeSession.current !== session) return
        const active = views.find((view) => view.target.bookId===address.bookId&&view.target.rowId===address.rowId&&view.target.columnId===address.columnId&&view.target.cellId===address.cellId&&(pending.current?view.commandId===pending.current.commandId:
          view.recoveryAvailable === true || storyboardGenerationActions(view).localActive),
        ) ?? views.find(view => view.target.cellId === address.cellId)
        if (active) {
          acceptView(active)
        }
        setRecovering(false)
      })
      .catch((f) => {
        if (live.current && activeSession.current === session) reportError(f)
      })
      .finally(() => { if (live.current && activeSession.current === session) setRecovering(false) })
    const unregister = workspaceLeaveBarrier.register({id:'storyboard-import:'+cell.bookId+':'+hostId+':'+cell.cellId+':'+crypto.randomUUID(),prepare:prepareHost})
    const unregisterHost=registerStoryboardHost(cell.bookId,hostId,prepareHost)
    const release=()=>{unregister();unregisterHost()}
    const stop = api.onStoryboardGenerationChanged((view) => {
      if (view.target.cellId !== cell.cellId || view.target.bookId !== cell.bookId) return
      if(pending.current?.commandId===view.commandId)acceptView(view)
      void loadVersions().catch(reportError)
    })
    const changes = api.onStoryboardChanged((event) => {
      if (event.bookId === cell.bookId && event.changedCellIds.includes(cell.cellId))
        void loadVersions().catch(reportError)
    })
    return () => {
      live.current = false
      versionsRequest.current++
      stop()
      changes()
      if(pendingImport.current||gate.current||(pending.current&&!session.generation))session.releases.add(release)
      else release()
    }
  }, [api, cell.bookId, cell.cellId, address, acceptView, loadVersions, language,hostId,session,prepareHost,notifySession,reportError])
  const action = async (operation: () => Promise<void>) => {
    if (gate.current) return
    gate.current = true
    setBusy(true)
    session.error=undefined
    setError(undefined)
    notifySession()
    try {
      await operation()
    } catch (failure) {
      const code = failure && typeof failure === 'object' && typeof (failure as { code?: unknown }).code === 'string' ? (failure as { code: string }).code : undefined
      if (code && ['storyboard_document_invalid', 'storyboard_cell_type_mismatch', 'storyboard_reference_unsupported', 'storyboard_revision_conflict', 'storyboard_draft_conflict', 'storyboard_input_invalid', 'storyboard_cover_reference_required', 'storyboard_cover_unavailable', 'storyboard_cover_expired'].includes(code)) {
        pendingImport.current = undefined
        session.coverRequest.current = undefined
      }
      reportError(failure)
    } finally {
      gate.current = false
      if (live.current && activeSession.current === session) setBusy(false)
      notifySession()
      if(!pendingImport.current&&(!pending.current||session.generation)) {for(const release of session.releases)release();session.releases.clear()}
    }
  }
  const generate = () =>
    action(async () => {
      if (pending.current) {
        const current = await api.getStoryboardGeneration({
          commandId: pending.current.commandId,
          target: pending.current.target,
        })
        if (current) {
          acceptView(current)
          return
        }
        throw new Error('storyboard_acceptance_unknown')
      }
      await prepareBook()
      const saved = controller.state.document?.cells.find((item) => item.cellId === cell.cellId)
      if (!saved) throw new Error('storyboard_cell_unavailable')
      const preview = await api.previewStoryboardCellGeneration(address)
      if (preview.diagnostics.some((d) => d.severity === 'error')) throw new Error('storyboard_input_invalid')
      const request: StoryboardGenerationRequest = {
        commandId: crypto.randomUUID(),
        target: address,
        expectedValueRevision: saved.valueRevision,
        expectedDraftRevision: saved.draftRevision,
        expectedContextToken: preview.contextToken,
        ...(session.coverReady.current && effectiveModel?.mediaKind === 'audio' && effectiveModel.capabilities.supportsCoverPreprocess ? { coverPreparationOperationId: session.coverReady.current } : {}),
      }
      pending.current = request
      const next = await api.startStoryboardCellGeneration(request)
      acceptView(next)
    })
  const execution = storyboardGenerationActions(generation)
  const running = execution.localActive
  const canCancel = execution.canCancel
  const stopGeneration = () => action(async () => {
    if (!generation) return
    acceptView(await api.cancelStoryboardGeneration({ commandId: generation.commandId, target: generation.target }))
  })
  const generationNotice = generation && (['failed', 'submission_unknown'].includes(generation.state) || generation.state === 'materialization_pending' && generation.errorCode)
    ? generation.textDiagnostic?.stage === 'http_response'
      ? t('服务返回错误，本次未取得可用结果。', 'The service returned an error and no usable result.')
      : generation.textDiagnostic?.stage === 'stream_parse' || generation.textDiagnostic?.stage === 'stream_terminal'
        ? t('已收到响应，但文本读取未完成，输入仍保留。', 'A response was received, but reading the text did not complete. Your input is retained.')
      : generation.state === 'submission_unknown'
      ? t('生成结果尚未确认，请稍后从“历史”查看已有结果。', 'The result is not yet confirmed. Check History later for available results.')
      : generation.errorCode ? storyboardError({ code: generation.errorCode }, language)
        : generation.state === 'failed' ? t('生成未完成，输入仍保留。', 'Generation failed. Your input is retained.')
          : t('正在保存生成结果。', 'Saving the generated result.')
    : undefined
  const notice = error?.message ?? generationNotice ?? (generation?.adoptionBlocked
    ? t('结果已存入历史', 'Result saved in History')
    : undefined)
  const noticeId = error ? `${cell.bookId}:${cell.cellId}:local:${error.eventId}` : `${cell.bookId}:${cell.cellId}::${generation?.commandId ?? ''}:${generation?.state ?? ''}:${generation?.textDiagnostic?.stage ?? ''}:${generation?.errorCode ?? ''}:${generation?.adoptionBlocked ?? ''}`
  useEffect(() => {
    if (!notice) { setVisibleNoticeId(''); return }
    if (noticeClaim.current.id !== noticeId) noticeClaim.current = { id: noticeId, visible: claimGenerationNotification(`storyboard:${noticeId}`) }
    setVisibleNoticeId(noticeClaim.current.visible ? noticeId : '')
  }, [notice, noticeId])
  const importReference = (referenceKind: 'image' | 'video' | 'audio' | 'file') => action(async () => {
    if (!pendingImport.current) {
      await prepareBook()
      const saved = controller.getCell(cell.cellId)
      if (!saved) throw new Error('storyboard_cell_unavailable')
      const request = { commandId: crypto.randomUUID(), target: address, expectedDraftRevision: saved.draftRevision, mediaKind: referenceKind }
      pendingImport.current = () => api.importStoryboardDraftReference(request)
    }
    await pendingImport.current()
    await controller.load()
    pendingImport.current = undefined
  })
  const preprocessCover = () => action(async () => {
    if (pending.current) throw new Error('storyboard_operation_unconfirmed')
    if (!session.coverRequest.current) {
      await prepareBook()
      const saved = controller.getCell(cell.cellId)
      if (!saved) throw new Error('storyboard_cell_unavailable')
      session.coverRequest.current = { operationId: crypto.randomUUID(), target: address, expectedDraftRevision: saved.draftRevision }
    }
    const request = session.coverRequest.current, original = JSON.stringify(readDraft())
    const response = await api.prepareStoryboardCover(request)
    session.coverRequest.current = undefined
    if (activeSession.current !== session || !live.current || response.operationId !== request.operationId || response.draftRevision !== request.expectedDraftRevision || JSON.stringify(response.target) !== JSON.stringify(request.target) || JSON.stringify(readDraft()) !== original) throw new Error('storyboard_cover_changed')
    const draft = readDraft()
    if (response.lyrics) controller.editDraft(cell.cellId, { ...draft, audioContent: { ...(draft.audioContent ?? { lyrics: '', instrumental: false, musicInputMode: 'lyrics' }), lyrics: response.lyrics, instrumental: false, musicInputMode: 'lyrics' } })
    session.coverReady.current = response.operationId
    notifySession()
  })
  const adopt = (versionId: string) =>
    action(async () => {
      const version = versions.find((item) => item.versionId === versionId)
      if (!version || version.cellId !== cell.cellId) throw new Error('storyboard_version_missing')
      await prepareBook()
      const current = controller.getCell(cell.cellId)
      if (activeSession.current !== session || !current || current.bookId !== address.bookId || current.rowId !== address.rowId || current.columnId !== address.columnId || current.cellId !== address.cellId) throw new Error('storyboard_cell_unavailable')
      setAdoptingVersionId(versionId)
      try {
        await controller.apply(storyboardVersionAdoptionOperation(current, version, versions))
        await loadVersions()
      } finally { if (activeSession.current === session) setAdoptingVersionId(undefined) }
    })
  const visibleVersions = useMemo(() => storyboardCellHistoryItems(cell, versions), [cell, versions])
  const manuallyEdited = isStoryboardGeneratedColumn(column) &&
    versions.some(version => version.cellId === cell.cellId && version.versionId === cell.currentValueVersionId && version.origin === 'manual')
  useEffect(() => { setAdoptingVersionId(undefined); setContextDraft(undefined); setPicker(undefined); setTemplateRequest(undefined) }, [cell.bookId, cell.cellId])
  return (
    <aside ref={composerRoot} className="storyboard-cell-composer" aria-label={t('单元格编辑器', 'Cell editor')} onKeyDown={event=>{
      event.stopPropagation()
      if(event.nativeEvent.isComposing||controller.state.composing)return
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();void (onSave ? onSave() : controller.flush()).catch(reportError);return}
      if(event.key!=='Tab')return
      const controls=[...(composerRoot.current?.querySelectorAll<HTMLElement>('button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled])')??[])]
      if(event.shiftKey&&event.target===controls[0]&&onReturnToCell){event.preventDefault();void controller.flush().then(onReturnToCell).catch(reportError)}
      else if(!event.shiftKey&&event.target===controls.at(-1)&&onNextCell){event.preventDefault();void controller.flush().then(onNextCell).catch(reportError)}
    }}>
      <header>
        <div>
          <strong>{column.title}</strong>
          {manuallyEdited && <small className="storyboard-edited">{t('已手动改写', 'Manually edited')}</small>}

        </div>
        {!historyView && mediaKind && <button type="button"
          aria-label={t('引用本书单元格', 'Reference storyboard cells')} title={t('引用本书单元格', 'Reference storyboard cells')}
          disabled={busy || Boolean(running) || controller.state.composing}
          onClick={() => setContextDraft(cell.draft)}><AtSign size={16} /></button>}
        <button type="button" onClick={() => {
          const prompt = promptRef.current
          if (!historyView && prompt) promptSelection.current = { cellId: cell.cellId, start: prompt.selectionStart, end: prompt.selectionEnd, direction: prompt.selectionDirection, scrollTop: prompt.scrollTop }
          setHistoryView(!historyView)
        }}>{historyView?t('返回生成','Back to generation'):t('历史','History')}</button>
        <button
          type="button"
          aria-label={t('关闭单元格编辑器', 'Close cell editor')}
          onClick={() => {
            void close().catch(reportError)
          }}
        >
          <X size={18} />
        </button>
      </header>
      {notice && visibleNoticeId === noticeId && dismissedNotice !== noticeId ? <NotificationHost>
        <NotificationCard message={notice} error={Boolean(error ?? generationNotice)} closeLabel={t('关闭提示', 'Dismiss notification')}
          announcementId={noticeId} onDismiss={() => setDismissedNotice(noticeId)} />
      </NotificationHost> : null}
      {mediaKind && !historyView ? (
        <section>
          {generation?.partialText ? <details className="storyboard-partial-text">
            <summary>{t('查看不完整正文', 'View incomplete text')}</summary>
            <pre>{generation.partialText}</pre>
          </details> : null}
          <StoryboardGenerationContent
            catalog={catalog} model={effectiveModel} draft={cell.draft} language={language} document={document}
            disabled={busy || Boolean(running)} contextKey={`${cell.bookId}:${cell.cellId}:${mediaKind}`}
            onChange={draft => { promptTarget.invalidate(); lyricsTarget.invalidate(); controller.editDraft(cell.cellId, draft) }}
            lyricsRef={lyricsRef}
            toolbarExtras={<TemplateTextButton variant="canvas" target={promptTarget} inputRef={promptRef} label={t('单元格生成提示词', 'Cell generation prompt')} language={language} onOpen={setTemplateRequest} disabled={busy || Boolean(running)} />}
            lyricsTemplate={<TemplateTextButton variant="canvas" target={lyricsTarget} inputRef={lyricsRef} label={t('歌词', 'Lyrics')} language={language} onOpen={setTemplateRequest} disabled={busy || Boolean(running)} displayText={t('歌词模板', 'Lyrics templates')} />}
            musicActions={effectiveModel?.mediaKind === 'audio' && effectiveModel.capabilities.supportsCoverPreprocess ? <div className="audio-music-actions audio-cover-actions"><div className="audio-music-actions__buttons">
              <button type="button" className="audio-music-action" disabled={busy || Boolean(running) || cell.draft.audioContent?.instrumental === true || !coverReferenceReady}
                title={!coverReferenceReady ? t('先添加一段参考音频，再预处理提取歌词。', 'Add exactly one reference audio before preprocessing lyrics.') : t('提取参考歌曲特征和歌词。支持 6 秒–6 分钟、50 MB 以内的 MP3 / WAV / FLAC。', 'Extract song features and lyrics. MP3 / WAV / FLAC, 6 seconds–6 minutes, up to 50 MB.')}
                onClick={() => { void preprocessCover() }}>{busy && session.coverRequest.current ? <LoaderCircle size={14} aria-hidden="true" /> : <AudioLines size={14} aria-hidden="true" />}
                {session.coverRequest.current ? t('查询原预处理', 'Check original preprocessing') : session.coverReady.current ? t('重新预处理歌曲', 'Preprocess song again') : t('预处理歌曲', 'Preprocess song')}
              </button>
            </div></div> : null}
            references={<>{mediaKind === 'video' && cell.draft.mode === 'reference' && effectiveModel?.mediaKind === 'video' ? <OfficialPortraitReferenceControl modelConfigId={effectiveModel.modelConfigId} api={api} chinese={language === 'zh'} disabled={busy || Boolean(running)} value={parseVideoOperationParameters({ officialRegistrations: cell.draft.parameters.officialRegistrations })?.officialRegistrations} onChange={officialRegistrations => controller.editDraft(cell.cellId, { ...cell.draft, parameters: { ...cell.draft.parameters, officialRegistrations } })} /> : null}<StoryboardDraftReferences api={api} cell={cell} document={document} language={language}
              model={effectiveModel} mediaKind={mediaKind} disabled={busy || Boolean(running)} pendingImport={Boolean(pendingImport.current)}
              hideAdd={mediaKind === 'audio' && (cell.draft.mode ?? (effectiveModel?.mediaKind === 'audio' ? effectiveModel.capabilities.audioIntent : undefined) ?? 'speech') === 'speech'}
              onImport={kind => { void importReference(kind) }} onLibrary={() => setPicker('library')}
              onChange={draft => controller.editDraft(cell.cellId, draft)} /></>}
            prompt={<ComposerPrompt ref={promptRef} variant="canvas" aria-label={t('单元格生成提示词', 'Cell generation prompt')}
              value={promptValue} disabled={busy || Boolean(running)} placeholder={t('提示词', 'Prompt')}
              onCompositionStart={() => { promptTarget.invalidate(); controller.setComposing(cell.cellId + ':draft', true) }}
              onCompositionEnd={event => { promptTarget.set(event.currentTarget.value); controller.setComposing(cell.cellId + ':draft', false) }}
              onChange={event => promptTarget.set(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key === '@' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !controller.state.composing &&
                  !event.ctrlKey && !event.metaKey && !event.altKey && (event.currentTarget.selectionStart === 0 || /\s/.test(event.currentTarget.value[event.currentTarget.selectionStart - 1] ?? ''))) {
                  event.preventDefault()
                  setContextDraft(cell.draft)
                  return
                }
                if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault()
                  if (!busy && !recovering && !running && effectiveModelId && !controller.state.composing) void generate()
                }
              }} />}
            submit={<ComposerSubmit label={canCancel ? t('停止本地等待', 'Stop local waiting') : t('生成', 'Generate')}
              status={canCancel ? 'cancel' : busy || Boolean(running) ? 'busy' : 'run'}
              disabled={busy || recovering || (!canCancel && (Boolean(running) || (!pending.current && (!effectiveModelId || controller.state.composing))))}
              reason={!effectiveModelId ? t('请选择模型', 'Choose a model') : undefined}
              onClick={() => { void (canCancel ? stopGeneration() : generate()) }} />}
          />
        </section>
      ) : null}
      {historyView?<section className="storyboard-version-history">
        {!visibleVersions.length ? (
          <p className="storyboard-version-empty">{t('暂无可用版本', 'No content versions yet')}</p>
        ) : <div className="storyboard-version-grid" data-media-kind={visibleVersions.some(item => item.version.mediaSource) ? 'media' : 'text'}>
          {visibleVersions.map(({ version, text: previewText, adopted }) => {
            const source=version.mediaSource
            return <GenerationVersionCard className="storyboard-version" data-version-id={version.versionId} key={version.versionId} selected={adopted} mediaKind={source?.mediaKind??'text'}
              preview={source?source.mediaKind==='image'?<button type="button" className="storyboard-version-preview" aria-label={t('预览 ','Preview ')+source.name} onClick={()=>setMediaPreview(version)}>
                <ArtifactPreview label={source.name} mediaType="image" imageFit="contain" locator={source.availability==='available'&&source.previewUrl?{kind:'url',url:source.previewUrl,source:'local'}:{kind:'unavailable',reason:'no_output_locator'}} unavailableLabel={t('原件缺失／待恢复','Original missing / pending')}/>
              </button>:<div className="composer-material-single storyboard-version-media"><ComposerMaterialItem item={{
                id:version.versionId,kind:source.mediaKind==='video'?'Video':'Audio',label:source.name,
                ...(source.availability==='available'&&source.previewUrl?{previewUrl:source.previewUrl}:{}),
                ...(source.availability!=='available'?{unavailable:t('原件缺失／待恢复','Original missing / pending')}:{}),
              }} previewButtonProps={{'aria-label':t('预览 ','Preview ')+source.name,onClick:()=>setMediaPreview(version)}}/></div>:<GenerationVersionText className="storyboard-version-text" label={t('版本正文','Version text')}>{previewText}</GenerationVersionText>}
              footer={<>
              <div className="storyboard-version-main">
              <div className="storyboard-version-meta"><time dateTime={version.createdAt}>{new Date(version.createdAt).toLocaleString(language)}</time>
                {manuallyEdited && !adopted && version.origin === 'generation' && version.createdAt <= (versions.find(item => item.versionId === cell.currentValueVersionId)?.createdAt ?? '') &&
                  <span className="storyboard-edited">{t('已过期', 'Outdated')}</span>}
              </div>
              {source?<><span className="storyboard-version-name" title={source.name}>{source.name}</span>{source.availability!=='available'?<span className="storyboard-version-availability">{t('原件缺失／待恢复','Original missing / pending')}</span>:null}</>:null}
              </div>
              <VersionAdoptionButton language={language} adopted={adopted} disabled={busy || Boolean(source && source.availability !== 'available')}
                pending={adoptingVersionId === version.versionId} onClick={() => { void adopt(version.versionId) }} />
              </>}
            />
          })}
        </div>}
      </section>:null}
      {mediaPreview?.cellId===cell.cellId?<ModalSurface open portal labelledBy={mediaPreviewTitleId} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-history-preview" onClose={()=>setMediaPreview(undefined)}>
        <header><h3 id={mediaPreviewTitleId}>{mediaPreview.mediaSource?.name}</h3><button type="button" aria-label={t('关闭预览','Close preview')} onClick={()=>setMediaPreview(undefined)}><X size={18}/></button></header>
        <MediaPreview version={mediaPreview} language={language}/>
      </ModalSurface>:null}
      {contextDraft && <ModalSurface open portal labelledBy={contextTitleId} onClose={() => setContextDraft(undefined)}
        backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-context-dialog">
        <header><h2 id={contextTitleId}>{t('引用本书单元格', 'Reference storyboard cells')}</h2>
          <button type="button" aria-label={t('关闭', 'Close')} onClick={() => setContextDraft(undefined)}><X size={18} /></button></header>
        <StoryboardContextPicker cell={{...cell, draft:contextDraft}} document={document} language={language}
          model={effectiveModel} onChange={setContextDraft} />
        <footer><button type="button" onClick={() => setContextDraft(undefined)}>{t('取消', 'Cancel')}</button>
          <button type="button" className="primary-button" onClick={() => {
            controller.editDraft(cell.cellId, { ...readDraft(), contextSelections:contextDraft.contextSelections, mediaSelections:contextDraft.mediaSelections })
            setContextDraft(undefined)
          }}>{t('完成', 'Done')}</button></footer>
      </ModalSurface>}
      {templateRequest ? <WorkbenchTemplatesView api={api} language={language} mode="picker" target={templateRequest.target} openerRef={templateRequest.openerRef} onClose={() => setTemplateRequest(undefined)} /> : null}
      {picker ? (
        <StoryboardReferencePicker
          api={api}
          cell={cell}
          role={column.binding.kind === 'reference' ? column.binding.role : 'reference_image'}
          destination="draft"
          acceptedMedia={mediaKind === 'image' ? ['image'] : mediaKind === 'audio' && effectiveModel?.mediaKind === 'audio' ? effectiveModel.capabilities.referencePolicy?.acceptedMedia ?? ['audio'] : ['image', 'video', 'audio']}
          kind={picker}
          controller={controller}
          language={language}
          hostId={hostId}
          onClose={() => setPicker(undefined)}
        />
      ) : null}
    </aside>
  )
}
function MediaPreview({ version,language }: Readonly<{ version: StoryboardCellVersion;language:StoryboardLanguage }>) {
  const source = version.mediaSource
  const t=storyboardText(language)
  if (!source) return null
  if (!source.previewUrl || source.availability !== 'available')
    return (
      <span>
        {t('原件缺失／待恢复','Original missing / pending')}
      </span>
    )
  if (source.mediaKind === 'image') return <img src={source.previewUrl} alt={source.name} loading="lazy" />
  if (source.mediaKind === 'audio')
    return (
      // biome-ignore lint/a11y/useMediaCaption: Original audio has no supplied caption track; do not fabricate a transcript.
      <audio src={source.previewUrl} aria-label={source.name} controls preload="none" />
    )
  return (
    // biome-ignore lint/a11y/useMediaCaption: Original video has no supplied caption track; do not fabricate captions.
    <video src={source.previewUrl} aria-label={source.name} controls preload="metadata" />
  )
}
