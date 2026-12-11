import type { AssetItem } from '@hoodmagic/video-core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ChatMediaSubmission,
  ChatMediaWindowApi,
  ChatMediaWindowDraft,
  ChatMediaWindowSession,
} from '../../../../shared/ipc/chatMediaWindow'
import { ImageMaskEditor, type ImageMaskEditorSubmission } from '../../components/generation/ImageMaskEditor'
import type { ImageMaskEditorDraft } from '../../components/generation/imageMaskEditorContracts'
import { MediaViewerContent } from '../../components/generation/MediaViewerContent'
import { VideoAdvancedEditor } from '../../components/generation/VideoAdvancedEditor'
import { createVideoAnnotationTargetSaver } from '../../components/generation/videoAnnotationTargetSave'
import { SelectMenu } from '../../components/SelectMenu'
import { useModalFocus } from '../../hooks/useModalFocus'
import { getCopy } from '../../i18n'
import { videoEditorCopy } from '../../i18n/features/videoEditor'
import { createChatMediaWindowReferenceImporter, mergeChatMediaReferenceAssets } from './ChatMediaWindowReferenceImport'
import {
  createChatMediaWindowDraft,
  imageWindowIssue,
  isEditableImageModel,
  isEditableVideoModel,
  prepareChatVideoWindowDraft,
  type VideoWindowIssueField,
  videoWindowIssue,
  videoWindowIssues,
} from './ChatVideoEditorSession'
import { ImageWindowParameters, MediaWindowEditToolbar, maskBytesToBase64 } from './MediaWindowPresentation'

export { maskBytesToBase64 } from './MediaWindowPresentation'
import './mediaWindow.css'
import type { MediaWorkspaceLifecycle } from '../mediaWorkspace/MediaWorkspaceCoordinator'

export type MediaWindowBridge = ChatMediaWindowApi
type ImageDraft = Extract<ChatMediaWindowDraft, { kind: 'image' }>

const feedbackCopy = {
  source_changed: [
    '窗口来源已改变，请关闭后重新打开原结果。',
    'The window source changed. Close and reopen the original result.',
  ],
  session_read_failed: ['无法读取媒体窗口会话。', 'Could not read the media window session.'],
  reference_list_unavailable: ['参考素材列表暂不可用。', 'The reference list is unavailable.'],
  draft_protection_failed: ['无法更新草稿保护状态。', 'Could not update draft protection.'],
  download_cancelled: ['已取消保存。', 'Save cancelled.'],
  original_saved: ['原件已保存。', 'Original saved.'],
  download_failed: [
    '下载或本地保存恢复失败，请重试下载；不会创建新的生成任务。',
    'Download or local-save recovery failed. Retry Download; it will not generate again.',
  ],
  cannot_edit: [
    '当前来源不可编辑，请确认项目、原件和模型仍可用。',
    'This source cannot be edited. Check the project, original and model.',
  ],
  draft_saved: ['草稿已保存，未生成新任务。', 'Draft saved. No task was generated.'],
  draft_save_failed: [
    '草稿保存失败，编辑内容已保留，请重试。',
    'Draft save failed. Your edits are preserved; please retry.',
  ],
  submission_failed: [
    '提交失败，草稿已保留。请检查模型和参数后再明确生成。',
    'Submission failed; your draft is preserved. Check the model and parameters before generating.',
  ],
  submission_unknown: [
    '受理状态未知。请在原聊天任务历史检查，不要重复提交。',
    'Acceptance is unknown. Check the original Chat task history; do not resubmit.',
  ],
  edit_submitted: [
    '编辑任务已提交，新结果将回到打开窗口时的原聊天项目。',
    'Edit submitted. Results will return to the Chat project that opened this window.',
  ],
  preview_failed: [
    '预览读取失败；原件存在时仍可下载。',
    'Preview could not be loaded. Download is still available when the original exists.',
  ],
  discard_failed: [
    '无法放弃编辑，草稿已保留，请重试。',
    'Could not discard edits. Your draft is preserved; please retry.',
  ],
} as const
type FeedbackCode = keyof typeof feedbackCopy
type FeedbackError = FeedbackCode | { kind: 'validation'; draft: ChatMediaWindowDraft }

/** Each instance is bound to a Main session. No active-chat selector or Canvas store is imported. */
export function MediaWindowApp({
  api,
  embedded = false,
  previewEditAllowed = true,
  onLifecycleReady,
}: {
  api: MediaWindowBridge
  embedded?: boolean
  previewEditAllowed?: boolean
  onLifecycleReady?: (lifecycle: MediaWorkspaceLifecycle) => () => void
}) {
  const [session, setSession] = useState<ChatMediaWindowSession>()
  const [draft, setDraft] = useState<ChatMediaWindowDraft>()
  const [assets, setAssets] = useState<readonly AssetItem[]>([])
  const [error, setError] = useState<FeedbackError>()
  const [mediaError, setMediaError] = useState<FeedbackCode>()
  const [mediaReloadSignal, setMediaReloadSignal] = useState(0)
  const [notice, setNotice] = useState<FeedbackCode>()
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [draftDirty, setDraftDirty] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [pauseSignal, setPauseSignal] = useState(0)
  const alive = useRef(false)
  const active = useRef<ChatMediaWindowSession | undefined>(undefined)
  const draftRef = useRef<ChatMediaWindowDraft | undefined>(undefined)
  draftRef.current = draft
  const dirty = useRef(false)
  const parameterDirty = useRef(false)
  const operation = useRef(false)
  const operationToken = useRef(0)
  const downloading = useRef(false)
  const downloadToken = useRef(0)
  const command = useRef<string | undefined>(undefined)
  const playerId = useRef(`media-window:${crypto.randomUUID()}`)
  const revision = useRef(0)
  const draftBaseRevision = useRef(0)
  const leaveDialog = useRef<HTMLElement | null>(null)
  const editorHost = useRef<HTMLDivElement | null>(null)
  const leaveIntent = useRef<'preview' | 'close'>('preview')
  const saveThenLeave = useRef(false)
  const pendingLeave = useRef<{ promise: Promise<void>; resolve(): void; reject(error: Error): void } | undefined>(
    undefined,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: Pin the initial CAS reference and retry identity for this session; live save acknowledgements must not reset it.
  const saveAnnotations = useMemo(
    () =>
      createVideoAnnotationTargetSaver(
        session?.draft?.kind === 'video' ? session.draft.operationDraft.annotationDocument : undefined,
        (request) => api.saveVideoAnnotationTarget(request),
        undefined,
        session?.draft?.kind === 'video'
          ? {
              prompt: session.draft.operationDraft.prompt,
              ...(session.draft.operationDraft.annotationPrompt
                ? { annotationPrompt: session.draft.operationDraft.annotationPrompt }
                : {}),
            }
          : { prompt: '' },
      ),
    [api, session?.sessionId],
  )
  const editorApi = useMemo(
    () =>
      typeof api.importLocalAssets !== 'function'
        ? { ...api, saveVideoAnnotationDocument: saveAnnotations, saveVideoAnnotationSnapshot: saveAnnotations }
        : {
            ...api,
            saveVideoAnnotationDocument: saveAnnotations,
            saveVideoAnnotationSnapshot: saveAnnotations,
            importLocalAssets: createChatMediaWindowReferenceImporter(
              (request) => api.importLocalAssets(request),
              () => (alive.current ? active.current : undefined),
              (items) => setAssets((current) => mergeChatMediaReferenceAssets(current, items)),
            ),
          },
    [api, saveAnnotations],
  )
  const keepEditing = useCallback(() => {
    setLeaveOpen(false)
    saveThenLeave.current = false
    pendingLeave.current?.reject(Error('Media navigation cancelled.'))
    pendingLeave.current = undefined
  }, [])
  useModalFocus({ active: leaveOpen, dialogRef: leaveDialog, onClose: keepEditing })
  const zh = session?.language !== 'en'
  const text = (cn: string, en: string) => (zh ? cn : en)
  const applySession = useCallback((next: ChatMediaWindowSession) => {
    if (!alive.current) return
    const previous = active.current
    if (
      previous &&
      next.sessionId === previous.sessionId &&
      (next.workspaceItemId !== previous.workspaceItemId ||
        JSON.stringify(next.source) !== JSON.stringify(previous.source))
    ) {
      setError('source_changed')
      return
    }
    ++revision.current
    if (!previous || next.sessionId !== previous.sessionId) {
      const nextDraft = createChatMediaWindowDraft(next)
      draftBaseRevision.current = next.draftRevision
      setDraft(nextDraft)
      draftRef.current = nextDraft
      dirty.current = false
      setDraftDirty(false)
      parameterDirty.current = false
      command.current = undefined
      ++operationToken.current
      ++downloadToken.current
      operation.current = false
      downloading.current = false
      setProcessing(false)
      setDownloadBusy(false)
      setError(undefined)
      setMediaError(undefined)
      setMediaReloadSignal(0)
      setNotice(undefined)
      setLeaveOpen(false)
    } else if (previous.availability !== 'available' && next.availability === 'available') {
      setMediaReloadSignal((value) => value + 1)
    }
    active.current = next
    setSession(next)
  }, [])
  const applyResponseSession = (next: ChatMediaWindowSession, requestedRevision: number) => {
    const latest = active.current
    // A completed operation may carry an older preference snapshot. Keep the
    // newer Main event's theme/language without replacing its business result.
    applySession(
      latest?.sessionId === next.sessionId && revision.current !== requestedRevision
        ? { ...next, theme: latest.theme, language: latest.language }
        : next,
    )
  }
  useEffect(() => {
    alive.current = true
    const beforeRead = revision.current
    const unsubscribe = api.onSessionChanged(applySession)
    const unplayback = api.onPlaybackChanged((event) => {
      if (alive.current && event.playerId !== playerId.current) setPauseSignal((value) => value + 1)
    })
    void api
      .readSession()
      .then((next) => {
        if (revision.current === beforeRead) applySession(next)
      })
      .catch(() => {
        if (alive.current) setError('session_read_failed')
      })
    void api
      .listAssets()
      .then((items) => {
        if (alive.current) setAssets(items)
      })
      .catch(() => {
        if (alive.current) setNotice('reference_list_unavailable')
      })
    return () => {
      alive.current = false
      unsubscribe()
      unplayback()
      void api.notifyPlayback({ playerId: playerId.current, playing: false }).catch(() => {})
    }
  }, [api, applySession])
  useEffect(() => {
    if (!session || embedded) return
    document.documentElement.dataset.theme = session.theme
    document.documentElement.lang = session.language === 'zh' ? 'zh-CN' : 'en'
    document.title = `${session.title} — HoodMagic`
  }, [session, embedded])
  const markDirty = useCallback(
    (value: boolean) => {
      const next = value || parameterDirty.current
      if (dirty.current === next) return
      dirty.current = next
      setDraftDirty(next)
      const sessionId = active.current?.sessionId
      void api.markDraftChanged({ dirty: next }).catch(() => {
        if (alive.current && active.current?.sessionId === sessionId) setError('draft_protection_failed')
      })
    },
    [api],
  )
  const playback = useCallback(
    (playing: boolean) => {
      void api.notifyPlayback({ playerId: playerId.current, playing }).catch(() => {})
    },
    [api],
  )
  const sameSession = (id: string) => alive.current && active.current?.sessionId === id
  const download = async () => {
    const id = active.current?.sessionId
    if (!id || downloading.current) return
    downloading.current = true
    const token = ++downloadToken.current
    setDownloadBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = await api.download()
      if (sameSession(id)) setNotice(result.cancelled ? 'download_cancelled' : 'original_saved')
    } catch {
      if (sameSession(id)) setError('download_failed')
    } finally {
      if (token === downloadToken.current) {
        downloading.current = false
        if (sameSession(id)) setDownloadBusy(false)
      }
    }
  }
  const mode = async (value: 'preview' | 'edit') => {
    const id = active.current?.sessionId
    if (!id || operation.current) return
    if (value === 'preview' && dirty.current) {
      leaveIntent.current = 'preview'
      setLeaveOpen(true)
      return
    }
    try {
      playback(false)
      setPauseSignal((current) => current + 1)
      const requestedRevision = revision.current
      const next = await api.setMode({ mode: value })
      if (sameSession(id)) {
        applyResponseSession(next, requestedRevision)
        setError(undefined)
        setNotice(undefined)
      }
    } catch {
      if (sameSession(id)) setError('cannot_edit')
    }
  }
  const finishLeave = async () => {
    if (leaveIntent.current === 'preview') await mode('preview')
    else {
      await api.close()
      pendingLeave.current?.resolve()
      pendingLeave.current = undefined
    }
  }
  const prepareLeave = (): Promise<void> => {
    if (pendingLeave.current) {
      if (!operation.current && dirty.current) setLeaveOpen(true)
      return pendingLeave.current.promise
    }
    if (!active.current || operation.current) return Promise.reject(Error('The media operation is still pending.'))
    leaveIntent.current = 'close'
    if (!dirty.current) return finishLeave()
    let resolve!: () => void
    let reject!: (error: Error) => void
    const promise = new Promise<void>((accept, fail) => {
      resolve = accept
      reject = fail
    })
    pendingLeave.current = { promise, resolve, reject }
    setLeaveOpen(true)
    return promise
  }
  const prepareLeaveRef = useRef(prepareLeave)
  prepareLeaveRef.current = prepareLeave
  useEffect(() => onLifecycleReady?.({ prepareLeave: () => prepareLeaveRef.current() }), [onLifecycleReady])
  const saveDraft = async (value: ChatMediaWindowDraft, showNotice = true) => {
    const current = active.current
    if (!current) throw Error('Session unavailable')
    const requestedRevision = revision.current
    const saved = await api.saveDraft({ draft: value, expectedDraftRevision: draftBaseRevision.current })
    if (!sameSession(current.sessionId)) throw Error('Editor session changed')
    applyResponseSession(saved, requestedRevision)
    draftBaseRevision.current = saved.draftRevision
    setDraft(value)
    draftRef.current = value
    await api.markDraftChanged({ dirty: false })
    if (!sameSession(current.sessionId)) throw Error('Editor session changed')
    parameterDirty.current = false
    dirty.current = false
    setDraftDirty(false)
    if (showNotice) setNotice('draft_saved')
  }
  const runAction = async (value: ChatMediaWindowDraft, generate: boolean) => {
    const current = active.current
    if (value.kind === 'video' && generate)
      throw Error('Video annotations are saved to the Chat composer; generate there.')
    if (!current || operation.current) throw Error('An editor operation is already pending')
    const status = current.submission?.status
    if (
      generate &&
      (status === 'submitting' ||
        status === 'acceptance_unknown' ||
        (status === 'accepted' && current.draftMatchesSubmission !== false && !dirty.current))
    )
      return
    operation.current = true
    const token = ++operationToken.current
    setProcessing(true)
    setError(undefined)
    setNotice(undefined)
    let attemptedSubmit = false
    let validationFailed = false
    let completedSave = false
    try {
      const prepared: ChatMediaWindowDraft =
        value.kind === 'video'
          ? { kind: 'video', operationDraft: prepareChatVideoWindowDraft(current, value.operationDraft) }
          : value
      if (generate) {
        const issue =
          prepared.kind === 'video'
            ? videoWindowIssue(current, prepared.operationDraft, assets)
            : imageWindowIssue(current, prepared)
        if (issue) {
          validationFailed = true
          if (prepared.kind === 'video') {
            // Keep the attempted values in their local fields; do not also
            // turn an incomplete form into a top-level action failure.
            setDraft(prepared)
            draftRef.current = prepared
          } else setError({ kind: 'validation', draft: prepared })
          throw Error(typeof issue === 'string' ? issue : videoEditorCopy(current.language)[issue.messageKey])
        }
      }
      await saveDraft(prepared, !generate)
      completedSave = true
      if (generate) {
        if (status === 'accepted') command.current = undefined
        command.current ??= crypto.randomUUID()
        attemptedSubmit = true
        const result = await api.submit({
          commandId: command.current,
          draft: prepared,
          expectedDraftRevision: draftBaseRevision.current,
        })
        if (!sameSession(current.sessionId)) return
        applySession({
          ...(active.current ?? current),
          submission: result,
          ...(result.status === 'accepted' ? { draftMatchesSubmission: true } : {}),
        })
        if (result.status === 'failed') {
          command.current = undefined
          setError('submission_failed')
          return
        }
        if (result.status === 'acceptance_unknown') {
          if (prepared.kind !== 'video') setNotice('submission_unknown')
        } else if (result.status === 'accepted') {
          if (prepared.kind !== 'video') setNotice('edit_submitted')
        }
      }
    } catch (failure) {
      if (attemptedSubmit && sameSession(current.sessionId)) {
        // An IPC error can follow upstream acceptance. Reconcile once; never auto-resubmit.
        const requestedRevision = revision.current
        const refreshed = await api.readSession().catch(() => undefined)
        if (sameSession(current.sessionId)) {
          if (
            refreshed &&
            refreshed.sessionId === current.sessionId &&
            refreshed.submission?.status &&
            refreshed.submission.status !== 'idle'
          )
            applyResponseSession(refreshed, requestedRevision)
          else if (refreshed?.sessionId === current.sessionId) {
            command.current = undefined
            applyResponseSession({ ...refreshed, submission: { status: 'failed' } }, requestedRevision)
          } else applySession({ ...(active.current ?? current), submission: { status: 'acceptance_unknown' } })
        }
        // The host draft was saved before submission. A rejected/unknown generation
        // must not be reported by the reusable editor as a failed draft save.
        return
      }
      if (!validationFailed && sameSession(current.sessionId)) setError('draft_save_failed')
      throw failure
    } finally {
      if (token === operationToken.current) {
        operation.current = false
        if (sameSession(current.sessionId)) setProcessing(false)
        if (!generate && completedSave && sameSession(current.sessionId) && !dirty.current && saveThenLeave.current) {
          saveThenLeave.current = false
          await finishLeave()
        }
      }
    }
  }
  const imageAction = async (value: ImageMaskEditorDraft | ImageMaskEditorSubmission, generate: boolean) => {
    const image = draftRef.current
    if (image?.kind !== 'image') throw Error('Image editor session unavailable')
    const { mask: _old, ...parameters } = image
    const next: ImageDraft = {
      ...parameters,
      prompt: value.prompt,
      ...(value.maskBytes
        ? { mask: { base64: maskBytesToBase64(value.maskBytes), mimeType: 'image/png' as const } }
        : {}),
    }
    await runAction(next, generate)
  }
  const leave = () => {
    leaveIntent.current = 'preview'
    if (dirty.current) setLeaveOpen(true)
    else void mode('preview')
  }
  const leaveRef = useRef(leave)
  leaveRef.current = leave
  useEffect(() => {
    if (embedded) return
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !active.current || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (leaveOpen) keepEditing()
      else if (active.current.mode === 'preview') void api.close()
      else if (!operation.current) leaveRef.current()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [api, leaveOpen, embedded, keepEditing])
  // Only semantic state survives between renders. Never retain a translation
  // captured by a callback before a language switch or a late IPC completion.
  const feedbackMessage = (value: FeedbackError | undefined): string | undefined => {
    if (!value) return undefined
    if (typeof value === 'string') return feedbackCopy[value][zh ? 0 : 1]
    if (!session) return undefined
    if (value.draft.kind === 'video') {
      const issue = videoWindowIssue(session, value.draft.operationDraft, assets)
      return issue ? videoEditorCopy(session.language)[issue.messageKey] : undefined
    }
    return imageWindowIssue(session, value.draft)
  }
  const errorMessage = feedbackMessage(error)
  const mediaErrorMessage = feedbackMessage(mediaError)
  const noticeMessage = feedbackMessage(notice)
  if (!session || !draft)
    return (
      <main className="media-window__initial" aria-live="polite">
        {errorMessage ?? text('正在读取媒体…', 'Loading media…')}
      </main>
    )
  const status = session.submission?.status
  const submitted = status === 'acceptance_unknown' || status === 'submitting'
  const repeatAcceptedDraft = status === 'accepted' && session.draftMatchesSubmission !== false && !draftDirty
  const editorCopy = videoEditorCopy(session.language)
  const videoIssues =
    draft.kind === 'video'
      ? videoWindowIssues(session, draft.operationDraft, assets, false).filter((item) => item.field === 'source')
      : []
  const issue =
    draft.kind === 'video' ? videoIssues[0] && editorCopy[videoIssues[0].messageKey] : imageWindowIssue(session, draft)
  const localIssue = (field: VideoWindowIssueField) => videoIssues.find((item) => item.field === field)
  const issueId = (field: VideoWindowIssueField) => (localIssue(field) ? `media-window-${field}-issue` : undefined)
  const fieldFeedback = (field: VideoWindowIssueField) => {
    const value = localIssue(field)
    return value ? (
      <p
        id={issueId(field)}
        className="media-window__field-issue"
        data-field={field}
        data-severity={value.severity}
        role={value.severity === 'error' ? 'alert' : undefined}
      >
        {editorCopy[value.messageKey]}
      </p>
    ) : null
  }
  const availabilityMessage =
    session.availability === 'missing'
      ? text(
          '原件缺失。可尝试下载恢复；不会换用另一份素材。',
          'Original missing. Try Download to recover it; another source will not be substituted.',
        )
      : session.availability === 'local_save_failed'
        ? text(
            '本地保存失败。下载将尝试恢复原件，不会重新生成。',
            'Local save failed. Download can recover the original without generating again.',
          )
        : undefined
  const submissionLabel = submissionMessage(session.submission, zh)
  const mediaLoaded = () => {
    if (sameSession(session.sessionId) && active.current?.availability === 'available') setMediaError(undefined)
  }
  const mediaFailed = () => {
    if (sameSession(session.sessionId)) setMediaError('preview_failed')
  }
  const feedback = (
    <>
      {availabilityMessage ? <p role="alert">{availabilityMessage}</p> : null}
      {!availabilityMessage ? fieldFeedback('source') : null}
      {session.savedDraftSourceChanged === true ? (
        <output className="media-window__issue">
          {text(
            '原件已变化，已保留旧草稿；请重新确认主源和标注，保存有效草稿后继续。',
            'The original has changed. Your previous draft is preserved. Reconfirm the primary source and annotations, then save a valid draft before continuing.',
          )}
        </output>
      ) : null}
      {errorMessage && !(draft.kind === 'video' && status === 'failed' && error === 'submission_failed') ? (
        <p role="alert">{errorMessage}</p>
      ) : null}
      {mediaErrorMessage ? <p role="alert">{mediaErrorMessage}</p> : null}
      {noticeMessage ? <output>{noticeMessage}</output> : null}
      {submissionLabel ? <p role={status === 'failed' ? 'alert' : 'status'}>{submissionLabel}</p> : null}
    </>
  )
  const models = session.models.filter((model) => model.mediaKind === session.kind)
  const noEditingModels = !models.some((model) =>
    session.kind === 'video' ? isEditableVideoModel(model) : isEditableImageModel(model),
  )
  const modelControl = (value: string, onChange: (id: string) => void) => (
    <SelectMenu
      value={value}
      appearance="text"
      ariaLabel={editorCopy.modelLabel}
      ariaDescribedBy={localIssue('model')?.severity === 'error' ? issueId('model') : undefined}
      displayValue={models.find((model) => model.modelConfigId === value)?.display.modelLabel ?? editorCopy.chooseModel}
      options={[
        ...(noEditingModels
          ? [
              {
                value: 'media-window:no-editing-models',
                label: editorCopy.noEditingModels,
                disabled: true,
              },
            ]
          : []),
        ...models.map((model) => {
          const editable = session.kind === 'video' ? isEditableVideoModel(model) : isEditableImageModel(model)
          return {
            value: model.modelConfigId,
            label: model.display.modelLabel,
            group: model.display.groupLabel,
            disabled: !editable,
            disabledReason: editable
              ? undefined
              : text(
                  '当前模型或 Chat 线路不支持此编辑能力。',
                  'This model or Chat route does not support this edit operation.',
                ),
          }
        }),
      ]}
      onChange={onChange}
      disabled={processing || submitted}
    />
  )
  return (
    <main className="media-window" data-kind={session.kind} data-mode={session.mode}>
      {session.mode === 'preview' ? (
        <MediaViewerContent
          item={{ kind: session.kind, src: session.mediaUrl, alt: session.title }}
          viewIdentity={session.sessionId}
          language={session.language}
          onEdit={session.kind === 'video' && !previewEditAllowed ? undefined : () => void mode('edit')}
          onClose={() => {
            void prepareLeave().catch(() => {})
          }}
          onDownload={() => void download()}
          downloadBusy={downloadBusy}
          editDisabled={session.availability !== 'available'}
          editDisabledReason={availabilityMessage}
          status={feedback}
          onPlaybackChange={playback}
          pausePlaybackSignal={pauseSignal}
          reloadSignal={mediaReloadSignal}
          onMediaError={mediaFailed}
          onMediaLoaded={mediaLoaded}
        />
      ) : (
        <>
          <MediaWindowEditToolbar
            kind={session.kind}
            title={session.title}
            language={session.language}
            processing={processing}
            downloadBusy={downloadBusy}
            onLeave={leave}
            onClose={() => {
              void prepareLeave().catch(() => {})
            }}
            onDownload={() => void download()}
          />
          <div className="media-window__feedback">
            {feedback}
            {draft.kind === 'image' && issue ? <output className="media-window__issue">{issue}</output> : null}
          </div>
          <div className="media-window__editor" ref={editorHost}>
            {draft.kind === 'video' ? (
              <VideoAdvancedEditor
                key={session.sessionId}
                draft={draft.operationDraft}
                contextKey={`chat-media:${session.sessionId}:${JSON.stringify(session.primarySource ?? session.source)}`}
                presentation="embedded"
                api={editorApi}
                initialFrameId={session.initialFrameId}
                frameSelectionRevision={session.frameSelectionRevision}
                closeOnSave={false}
                chinese={zh}
                previewUrl={session.mediaUrl}
                assets={assets}
                onClose={leave}
                onKeepEditing={keepEditing}
                onSave={async (operationDraft) => {
                  const pinned = active.current
                  const saved = await api.readSession()
                  if (!pinned || !sameSession(pinned.sessionId) || saved.sessionId !== pinned.sessionId)
                    throw Error('Editor session changed')
                  applyResponseSession(saved, revision.current)
                  const authoritative = saved.draft?.kind === 'video' ? saved.draft.operationDraft : operationDraft
                  const next: ChatMediaWindowDraft = { kind: 'video', operationDraft: authoritative }
                  setDraft(next)
                  draftRef.current = next
                  draftBaseRevision.current = active.current?.draftRevision ?? draftBaseRevision.current
                  await api.markDraftChanged({ dirty: false })
                  parameterDirty.current = false
                  dirty.current = false
                  setDraftDirty(false)
                  if (!pendingLeave.current && !saveThenLeave.current) leaveIntent.current = 'close'
                  saveThenLeave.current = false
                  await finishLeave()
                }}
                onDraftChanged={(operationDraft) => {
                  const next: ChatMediaWindowDraft = { kind: 'video', operationDraft }
                  if (JSON.stringify(draftRef.current) !== JSON.stringify(next)) {
                    draftRef.current = next
                    setDraft(next)
                  }
                }}
                onDirtyChanged={markDirty}
                actionErrorOwner="editor"
                saveDisabled={processing}
                onPlaybackChange={playback}
                pausePlaybackSignal={pauseSignal}
                reloadSignal={mediaReloadSignal}
                onMediaError={mediaFailed}
                onMediaLoaded={mediaLoaded}
              />
            ) : (
              <ImageMaskEditor
                key={session.sessionId}
                presentation="embedded"
                src={session.mediaUrl}
                alt={session.title}
                copy={{
                  ...getCopy(session.language).generate.messageStream.mediaViewer.maskedEdit,
                  select: text('选择', 'Select'),
                  fitCanvas: getCopy(session.language).canvas.fit,
                  submit: text('生成', 'Generate'),
                  saveDraft: text('保存草稿', 'Save draft'),
                  savingDraft: text('保存中…', 'Saving…'),
                }}
                initialPrompt={draft.prompt}
                initialMask={draft.mask}
                onCancel={leave}
                onSaveDraft={(value) => imageAction(value, false)}
                onSubmit={(value) => imageAction(value, true)}
                onDraftChanged={(value) => {
                  const current = draftRef.current
                  if (current?.kind === 'image' && current.prompt !== value.prompt)
                    setDraft({ ...current, prompt: value.prompt })
                }}
                onDirtyChanged={markDirty}
                submitDisabled={processing || submitted || repeatAcceptedDraft || !!issue}
                submitDisabledReason={issue ?? submissionLabel}
                saveDisabled={processing}
                parameterControls={
                  <ImageWindowParameters
                    draft={draft}
                    models={session.models}
                    language={session.language}
                    disabled={processing || submitted}
                    modelControl={modelControl(draft.modelConfigId, (modelConfigId) => {
                      parameterDirty.current = true
                      markDirty(true)
                      setDraft({ ...draft, modelConfigId })
                    })}
                    onChange={(patch) => {
                      parameterDirty.current = true
                      markDirty(true)
                      setDraft({ ...draft, ...patch })
                    }}
                  />
                }
              />
            )}
          </div>
        </>
      )}
      {leaveOpen ? (
        <section
          ref={leaveDialog}
          tabIndex={-1}
          className="media-window__leave"
          data-window-close-decision
          role="alertdialog"
          aria-modal="true"
          aria-label={text('有未保存的编辑', 'Unsaved edits')}
        >
          <p>
            {text(
              '编辑尚未保存。先保存草稿可保留标注；放弃只撤销本窗口未保存的内容。',
              'Edits are not saved. Save the draft to retain annotations. Discard only drops this window’s unsaved changes.',
            )}
          </p>
          <button type="button" onClick={keepEditing}>
            {text('继续编辑', 'Keep editing')}
          </button>
          <button
            type="button"
            onClick={() => {
              saveThenLeave.current = true
              setLeaveOpen(false)
              window.requestAnimationFrame(() => {
                editorHost.current
                  ?.querySelector<HTMLButtonElement>('.image-mask-editor__save, [data-video-editor-save]')
                  ?.click()
              })
            }}
          >
            {text('保存草稿', 'Save draft')}
          </button>
          <button
            type="button"
            onClick={async () => {
              if (operation.current) return
              const current = active.current
              if (!current) return
              try {
                await api.markDraftChanged({ dirty: false })
                if (!sameSession(current.sessionId)) return
                dirty.current = false
                setDraftDirty(false)
                parameterDirty.current = false
                setDraft(createChatMediaWindowDraft(current))
                setLeaveOpen(false)
                await finishLeave()
              } catch {
                if (sameSession(current.sessionId)) setError('discard_failed')
              }
            }}
          >
            {text('放弃未保存更改', 'Discard unsaved edits')}
          </button>
        </section>
      ) : null}
    </main>
  )
}

function submissionMessage(submission: ChatMediaSubmission | undefined, chinese: boolean): string | undefined {
  if (!submission || submission.status === 'idle') return undefined
  switch (submission.status) {
    case 'submitting':
      return chinese ? '正在提交编辑任务…' : 'Submitting the edit task…'
    case 'accepted':
      return chinese
        ? '任务已受理，结果将回到原聊天。关闭窗口不会取消任务。'
        : 'Task accepted. Results return to the original Chat. Closing will not cancel it.'
    case 'acceptance_unknown':
      return chinese
        ? '受理未知，请在原聊天任务历史检查。为避免重复计费，生成已禁用。'
        : 'Acceptance unknown. Check the original Chat task history. Generate is disabled to prevent duplicate billing.'
    case 'failed':
      return chinese
        ? '提交失败，编辑草稿已保留。检查模型和参数后，可再次点击“生成”。'
        : 'Submission failed. Your edit draft is preserved. Check the model and parameters, then explicitly click Generate again.'
  }
}
