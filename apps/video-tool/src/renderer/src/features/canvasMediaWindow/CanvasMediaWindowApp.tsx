import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CanvasMediaWindowApi, CanvasMediaWindowDraft } from '../../../../shared/ipc/canvasMediaWindow'
import { ImageMaskEditor, type ImageMaskEditorSubmission } from '../../components/generation/ImageMaskEditor'
import type { ImageMaskEditorDraft } from '../../components/generation/imageMaskEditorContracts'
import { MediaViewerContent } from '../../components/generation/MediaViewerContent'
import { VideoAdvancedEditor } from '../../components/generation/VideoAdvancedEditor'
import { createVideoAnnotationTargetSaver } from '../../components/generation/videoAnnotationTargetSave'
import { SelectMenu } from '../../components/SelectMenu'
import { useModalFocus } from '../../hooks/useModalFocus'
import { getCopy } from '../../i18n'
import { videoEditorCopy } from '../../i18n/features/videoEditor'
import {
  imageWindowIssue,
  isEditableImageModel,
  isEditableVideoModel,
  type VideoWindowIssueField,
  videoWindowIssues,
} from '../mediaWindow/MediaWindowEditorModel'
import {
  ImageWindowParameters,
  MediaWindowEditToolbar,
  MediaWindowLocalFeedback,
  maskBytesToBase64,
} from '../mediaWindow/MediaWindowPresentation'
import {
  CanvasMediaWindowController,
  type CanvasWindowFeedback,
  canvasEditorSnapshot,
} from './CanvasMediaWindowController'
import '../mediaWindow/mediaWindow.css'
import type { MediaWorkspaceLifecycle } from '../mediaWorkspace/MediaWorkspaceCoordinator'

const feedbackCopy: Record<CanvasWindowFeedback, readonly [string, string]> = {
  session_read_failed: ['无法读取画板媒体窗口会话。', 'Could not read the Canvas media session.'],
  source_changed: [
    '窗口来源或结果归属已变化，草稿仍保留；请重新打开原素材。',
    'The source or result owner changed. Your draft is preserved; reopen the original.',
  ],
  reference_list_unavailable: ['参考素材列表暂不可用。', 'The reference list is unavailable.'],
  draft_protection_failed: [
    '无法更新草稿保护或关闭窗口，编辑仍保留。',
    'Could not update draft protection or close the window. Your edits are preserved.',
  ],
  draft_saved: ['编辑资料已保存，请返回节点生成。', 'Edits saved. Return to the node to generate.'],
  draft_save_failed: [
    '草稿保存失败或与已保存版本冲突。编辑仍保留，请重试保存。',
    'Draft save failed or conflicts with the saved revision. Your edits are preserved; retry Save.',
  ],
  download_cancelled: ['已取消保存。', 'Save cancelled.'],
  original_saved: ['原件已保存。', 'Original saved.'],
  download_failed: [
    '下载或原件恢复失败，重试下载不会重新生成。',
    'Download or original recovery failed. Retrying Download does not generate again.',
  ],
  cannot_edit: [
    '当前来源不可编辑，请检查原画板、主源与模型。',
    'This source cannot be edited. Check the original Canvas, source and model.',
  ],
  submission_failed: [
    '提交失败，编辑草稿已保留。检查模型和参数后再明确生成。',
    'Submission failed; your draft is preserved. Check the model and parameters before generating again.',
  ],
  submission_unknown: [
    '受理状态未知。请查询原命令，不要重复生成。',
    'Acceptance is unknown. Check the original command; do not generate again.',
  ],
  preview_failed: [
    '预览读取失败；原件存在时仍可下载。',
    'Preview could not be loaded. Download remains available when the original exists.',
  ],
  discard_failed: [
    '放弃编辑失败，草稿仍保留，请重试。',
    'Could not discard edits. Your draft is preserved; please retry.',
  ],
  recover_failed: [
    '无法查询原生成命令。生成仍保持禁用，避免重复提交。',
    'Could not check the original command. Generate stays disabled to prevent duplicate submission.',
  ],
  cancel_failed: [
    '取消任务失败，请查询原任务状态。关闭窗口不会取消任务。',
    'Cancellation failed. Check the original run. Closing the window does not cancel it.',
  ],
}

/** Canvas-only orchestration with shared, controlled media/editor components. */
export function CanvasMediaWindowApp({
  api,
  embedded = false,
  previewEditAllowed = true,
  onLifecycleReady,
}: {
  api: CanvasMediaWindowApi
  embedded?: boolean
  previewEditAllowed?: boolean
  onLifecycleReady?: (lifecycle: MediaWorkspaceLifecycle) => () => void
}) {
  const controller = useMemo(() => new CanvasMediaWindowController(api), [api])
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const { session, draft, assets } = state
  const leaveDialog = useRef<HTMLElement | null>(null)
  const editorHost = useRef<HTMLDivElement | null>(null)
  const [annotationTargetMissing, setAnnotationTargetMissing] = useState(false)
  const saveAsNew = useRef<{ requests: Map<string, string> } | undefined>(undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: Pin the initial CAS reference and retry identity for this session; live save acknowledgements must not reset it.
  const saveAnnotations = useMemo(
    () =>
      createVideoAnnotationTargetSaver(
        session?.draft?.kind === 'video' ? session.draft.operationDraft.annotationDocument : undefined,
        async (request) => {
          const replacement = saveAsNew.current
          const fingerprint = JSON.stringify(request)
          let operationId = request.operationId
          if (replacement) {
            operationId = replacement.requests.get(fingerprint) ?? crypto.randomUUID()
            replacement.requests.set(fingerprint, operationId)
          }
          try {
            const receipt = await api.saveVideoAnnotationTarget({
              ...request,
              operationId,
              ...(replacement ? { saveAsNew: true as const } : {}),
            })
            if (controller.getSnapshot().session?.sessionId !== session?.sessionId)
              throw Error('annotation_context_changed')
            if (replacement && receipt.targetNodeId) controller.acceptAnnotationTarget(receipt.targetNodeId)
            setAnnotationTargetMissing(false)
            return receipt
          } catch (error) {
            if (
              controller.getSnapshot().session?.sessionId === session?.sessionId &&
              String(error).includes('annotation_target_missing')
            )
              setAnnotationTargetMissing(true)
            throw error
          }
        },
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
    [api, controller, session?.sessionId],
  )
  const editorApi = useMemo(
    () => ({
      ...api,
      importLocalAssets: controller.importLocalAssets,
      saveVideoAnnotationDocument: saveAnnotations,
      saveVideoAnnotationSnapshot: saveAnnotations,
    }),
    [api, controller, saveAnnotations],
  )
  useEffect(() => controller.connect(), [controller])
  useEffect(() => onLifecycleReady?.({ prepareLeave: controller.prepareLeave }), [controller, onLifecycleReady])
  // biome-ignore lint/correctness/useExhaustiveDependencies: Replacement consent is scoped to exactly this session identity.
  useEffect(() => {
    saveAsNew.current = undefined
    setAnnotationTargetMissing(false)
  }, [session?.sessionId])
  useModalFocus({ active: !!state.leaveIntent, dialogRef: leaveDialog, onClose: controller.keepEditing })
  useEffect(() => {
    if (!session || embedded) return
    document.documentElement.dataset.theme = session.theme
    document.documentElement.lang = session.language === 'zh' ? 'zh-CN' : 'en'
    document.title = `${session.title} — HoodMagic`
  }, [session, embedded])
  useEffect(() => {
    if (embedded) return
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const current = controller.getSnapshot()
      if (!current.session || current.processing) return
      event.preventDefault()
      event.stopPropagation()
      if (current.leaveIntent) controller.keepEditing()
      else controller.requestLeave(current.session.mode === 'preview' ? 'close' : 'preview')
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [controller, embedded])
  const zh = session?.language !== 'en'
  const text = (cn: string, en: string) => (zh ? cn : en)
  const feedback = (value: CanvasWindowFeedback) => feedbackCopy[value][zh ? 0 : 1]
  if (!session || !draft)
    return (
      <main className="media-window__initial" aria-live="polite">
        {state.error ? feedback(state.error) : text('正在读取画板媒体…', 'Loading Canvas media…')}
      </main>
    )
  const editorSnapshot = canvasEditorSnapshot(session)
  const copy = videoEditorCopy(session.language)
  const status = session.submission?.status
  const pending = status === 'acceptance_unknown' || status === 'submitting'
  const repeated = status === 'accepted' && session.draftMatchesSubmission !== false && !state.dirty
  const videoIssues =
    draft.kind === 'video'
      ? videoWindowIssues(editorSnapshot, draft.operationDraft, assets, false).filter((item) => item.field === 'source')
      : []
  const issue =
    draft.kind === 'video'
      ? videoIssues[0]
        ? copy[videoIssues[0].messageKey]
        : undefined
      : imageWindowIssue(editorSnapshot, draft)
  const localIssue = (field: VideoWindowIssueField) => videoIssues.find((item) => item.field === field)
  const issueId = (field: VideoWindowIssueField) =>
    localIssue(field) ? `canvas-media-window-${field}-issue` : undefined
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
        {copy[value.messageKey]}
      </p>
    ) : null
  }
  const unavailable =
    session.availability !== 'available'
      ? text(
          '原件或来源节点不可用。草稿已保留；不会改用当前画板或另一份素材。',
          'The original or source node is unavailable. Your draft is preserved; another Canvas or source will not be substituted.',
        )
      : undefined
  const submissionMessage =
    status === 'accepted'
      ? session.submission?.runStatus === 'succeeded'
        ? text(
            '编辑生成完成，结果已保存至原画板的编辑节点。原输入版本保持固定。',
            'Edit completed. Results are saved to the original Canvas edit node. The input version remains pinned.',
          )
        : ['failed', 'cancelled', 'interrupted'].includes(session.submission?.runStatus ?? '')
          ? text(
              '编辑任务已结束，请在原画板查看结果或错误。输入和草稿已保留。',
              'The edit run ended. Check its result or error in the original Canvas. Input and draft are preserved.',
            )
          : text(
              '任务已受理，结果回到原画板的编辑节点。关闭窗口不会取消任务。',
              'Run accepted. Results return to the original Canvas edit node. Closing does not cancel it.',
            )
      : status === 'submitting'
        ? text('正在提交画板编辑任务…', 'Submitting the Canvas edit run…')
        : status === 'acceptance_unknown'
          ? text(
              '受理未知。查询原命令恢复状态；为避免重复提交，生成已禁用。',
              'Acceptance unknown. Check the original command to recover its state. Generate is disabled to prevent duplicates.',
            )
          : status === 'failed'
            ? ((
                {
                  video_edit_source_facts_pending: text(
                    '原视频信息暂未就绪，请查询状态后重试。编辑草稿已保留。',
                    'Original video information is not ready. Check status and retry. Your draft is preserved.',
                  ),
                  video_edit_source_duration_invalid: text(
                    '编辑视频需为 4–30 秒，请重新选择原视频。编辑草稿已保留。',
                    'Editing requires a 4–30 second video. Select the original again. Your draft is preserved.',
                  ),
                  video_edit_source_identity_invalid: text(
                    '原视频与固定来源不一致，请重新打开原素材。编辑草稿已保留。',
                    'The video does not match the pinned source. Reopen the original. Your draft is preserved.',
                  ),
                  video_edit_reference_duplicate: text(
                    '主视频不能重复作为辅助参考，请移除重复参考。编辑草稿已保留。',
                    'The primary video is also an auxiliary reference. Remove the duplicate. Your draft is preserved.',
                  ),
                  video_edit_annotation_stale: text(
                    '标注与原视频版本不一致，请重新确认标注。编辑草稿已保留。',
                    'Annotations do not match the original revision. Review the annotations. Your draft is preserved.',
                  ),
                  video_edit_model_unavailable: text(
                    '所选模型暂不可用于视频编辑，请选择支持编辑的模型。编辑草稿已保留。',
                    'The selected model is unavailable for editing. Choose an editing model. Your draft is preserved.',
                  ),
                  video_edit_parameters_invalid: text(
                    '所选视频输出参数不受支持，请检查分辨率与格式。编辑草稿已保留。',
                    'Video output parameters are unsupported. Check resolution and format. Your draft is preserved.',
                  ),
                  video_edit_preflight_rejected: text(
                    '本地生成预检未通过，请检查节点连接、主视频、模型及参数；未提交供应商，草稿已保留。',
                    'Local preflight rejected this edit. Check node connections, primary video, model and parameters. Nothing was submitted; your draft is preserved.',
                  ),
                  video_edit_target_conflict: text(
                    '编辑节点已被修改，请保存草稿并重新打开节点。编辑草稿已保留。',
                    'The edit node changed. Save your draft and reopen the node. Your draft is preserved.',
                  ),
                } as Record<string, string>
              )[session.submission?.error ?? ''] ??
              text(
                '编辑提交失败，草稿仍保留。检查参数后可明确再次生成。',
                'Edit submission failed. Your draft is preserved. Check parameters before explicitly generating again.',
              ))
            : undefined
  const canCancel =
    status === 'accepted' &&
    !['succeeded', 'failed', 'cancelled', 'interrupted'].includes(session.submission?.runStatus ?? '')
  const contentFeedback = (
    <>
      {unavailable ? <p role="alert">{unavailable}</p> : session.mode === 'edit' ? fieldFeedback('source') : null}
      {session.savedDraftSourceChanged ? (
        <p role="alert">
          {text(
            '已保存主源的内容版本变化，旧草稿已保留；请重新确认来源。',
            'The saved source content changed. The previous draft is preserved; reconfirm the source.',
          )}
        </p>
      ) : null}
      {state.error &&
      !state.leaveIntent &&
      !(submissionMessage && ['submission_failed', 'submission_unknown'].includes(state.error)) ? (
        <MediaWindowLocalFeedback
          message={feedback(state.error)}
          error
          language={session.language}
          onDismiss={controller.dismissError}
        />
      ) : null}
      {state.notice ? (
        <MediaWindowLocalFeedback
          message={feedback(state.notice)}
          language={session.language}
          onDismiss={controller.dismissNotice}
        />
      ) : null}
      {submissionMessage ? <p role={status === 'failed' ? 'alert' : 'status'}>{submissionMessage}</p> : null}
      {status === 'failed' && session.submission?.diagnostic ? (
        <details>
          <summary>{text('错误详情', 'Error details')}</summary>
          <p>
            {session.submission.diagnostic.code} · {session.submission.diagnostic.stage} ·{' '}
            {session.submission.diagnostic.field}
          </p>
          {session.submission.diagnostic.requestId ? (
            <p>
              {text('请求', 'Request')}: {session.submission.diagnostic.requestId}
            </p>
          ) : null}
        </details>
      ) : null}
      {pending || status === 'failed' ? (
        <button
          type="button"
          className="media-window__run-action"
          disabled={state.processing}
          onClick={() => void controller.recover()}
        >
          {text('查询生成状态', 'Check generation status')}
        </button>
      ) : null}
      {canCancel ? (
        <button
          type="button"
          className="media-window__run-action"
          disabled={state.processing}
          onClick={() => void controller.cancel()}
        >
          {text('取消生成', 'Cancel generation')}
        </button>
      ) : null}
    </>
  )
  const models = session.models.filter((item) => item.mediaKind === session.kind)
  const editable = session.kind === 'video' ? isEditableVideoModel : isEditableImageModel
  const modelControl = (value: string, onChange: (id: string) => void) => (
    <SelectMenu
      value={value}
      appearance="text"
      ariaLabel={copy.modelLabel}
      ariaDescribedBy={issueId('model')}
      disabled={state.processing || pending}
      displayValue={models.find((item) => item.modelConfigId === value)?.display.modelLabel ?? copy.chooseModel}
      options={[
        ...(!models.some((item) => editable(item, 'canvas'))
          ? [{ value: 'canvas-media:no-editing-models', label: copy.noEditingModels, disabled: true }]
          : []),
        ...models.map((item) => ({
          value: item.modelConfigId,
          label: item.display.modelLabel,
          group: item.display.groupLabel,
          disabled: !editable(item, 'canvas'),
          disabledReason: editable(item, 'canvas')
            ? undefined
            : text(
                '当前模型或画板线路不支持此编辑能力。',
                'This model or Canvas route does not support this edit operation.',
              ),
        })),
      ]}
      onChange={onChange}
    />
  )
  const imageAction = async (value: ImageMaskEditorDraft | ImageMaskEditorSubmission, generate: boolean) => {
    const current = controller.getSnapshot().draft
    if (current?.kind !== 'image') throw Error('Canvas image draft unavailable')
    const { mask: _oldMask, ...parameters } = current
    await controller.runAction(
      {
        ...parameters,
        prompt: value.prompt,
        ...(value.maskBytes
          ? { mask: { base64: maskBytesToBase64(value.maskBytes), mimeType: 'image/png' as const } }
          : {}),
      },
      generate,
    )
  }
  const changeImage = (patch: Partial<Extract<CanvasMediaWindowDraft, { kind: 'image' }>>) => {
    const current = controller.getSnapshot().draft
    if (current?.kind === 'image') controller.updateDraft({ ...current, ...patch }, true)
  }
  const saveAndLeave = () => {
    controller.saveBeforeLeave()
    // Invoke the reusable editor's save command so raster/annotations are captured,
    // rather than pretending the prompt-only host snapshot contains a valid mask.
    window.requestAnimationFrame(() => {
      const button = editorHost.current?.querySelector<HTMLButtonElement>(
        '.image-mask-editor__save, [data-video-editor-save]',
      )
      button?.click()
    })
  }
  return (
    <main className="media-window" data-kind={session.kind} data-mode={session.mode} data-owner="canvas">
      {session.mode === 'preview' ? (
        <MediaViewerContent
          item={{ kind: session.kind, src: session.mediaUrl, alt: session.title }}
          viewIdentity={session.sessionId}
          language={session.language}
          onEdit={previewEditAllowed ? () => void controller.setMode('edit') : undefined}
          onClose={() => controller.requestLeave('close')}
          onDownload={() => void controller.download()}
          downloadBusy={state.downloadBusy}
          editDisabled={!!unavailable}
          editDisabledReason={unavailable}
          status={contentFeedback}
          onPlaybackChange={controller.playback}
          pausePlaybackSignal={state.pauseSignal}
          reloadSignal={state.reloadSignal}
          onMediaError={controller.mediaFailed}
          onMediaLoaded={controller.mediaLoaded}
        />
      ) : (
        <>
          <MediaWindowEditToolbar
            kind={session.kind}
            title={session.title}
            language={session.language}
            processing={state.processing}
            downloadBusy={state.downloadBusy}
            onLeave={() => controller.requestLeave('preview')}
            onClose={() => controller.requestLeave('close')}
            onDownload={() => void controller.download()}
          />
          <div className="media-window__feedback">
            {contentFeedback}
            {draft.kind === 'video' && annotationTargetMissing && session.target.kind === 'derived' ? (
              <div role="alert">
                <p>
                  {text(
                    '原编辑节点已删除，当前标注仍保留。可明确另存为新的编辑节点。',
                    'The edit node was deleted. Your annotations are preserved. You can explicitly save them to a new edit node.',
                  )}
                </p>
                <button
                  type="button"
                  className="media-window__run-action"
                  disabled={state.processing}
                  onClick={() => {
                    saveAsNew.current ??= { requests: new Map() }
                    editorHost.current?.querySelector<HTMLButtonElement>('[data-video-editor-save]')?.click()
                  }}
                >
                  {text('另存为新的编辑节点', 'Save as a new edit node')}
                </button>
              </div>
            ) : null}
            {draft.kind === 'image' && issue ? <output className="media-window__issue">{issue}</output> : null}
          </div>
          <div className="media-window__editor" ref={editorHost}>
            {draft.kind === 'image' ? (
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
                onCancel={() => controller.requestLeave('preview')}
                onSaveDraft={(value) => imageAction(value, false)}
                onSubmit={(value) => imageAction(value, true)}
                onDraftChanged={(value) => {
                  const current = controller.getSnapshot().draft
                  if (current?.kind === 'image' && current.prompt !== value.prompt)
                    controller.updateDraft({ ...current, prompt: value.prompt })
                }}
                onDirtyChanged={controller.markDirty}
                submitDisabled={state.processing || pending || repeated || !!issue}
                submitDisabledReason={pending ? copy.checkTaskStatus : repeated ? copy.acceptedDraft : issue}
                saveDisabled={state.processing}
                parameterControls={
                  <ImageWindowParameters
                    draft={draft}
                    models={session.models}
                    language={session.language}
                    disabled={state.processing || pending}
                    modelControl={modelControl(draft.modelConfigId, (modelConfigId) => changeImage({ modelConfigId }))}
                    onChange={changeImage}
                  />
                }
              />
            ) : (
              <VideoAdvancedEditor
                initialFrameId={session.initialFrameId}
                frameSelectionRevision={session.frameSelectionRevision}
                key={session.sessionId}
                presentation="embedded"
                api={editorApi}
                draft={draft.operationDraft}
                contextKey={`canvas-media:${session.sessionId}:${JSON.stringify(session.source)}`}
                closeOnSave={false}
                chinese={zh}
                previewUrl={session.mediaUrl}
                assets={assets}
                onClose={() => controller.requestLeave('preview')}
                onKeepEditing={controller.keepEditing}
                onSave={(operationDraft) => controller.completeAnnotationSave(operationDraft)}
                onDraftChanged={(operationDraft) => {
                  const current = controller.getSnapshot().draft
                  if (JSON.stringify(current) !== JSON.stringify({ kind: 'video', operationDraft }))
                    controller.updateDraft({ kind: 'video', operationDraft })
                }}
                onDirtyChanged={controller.markDirty}
                actionErrorOwner="editor"
                saveDisabled={state.processing}
                onPlaybackChange={controller.playback}
                pausePlaybackSignal={state.pauseSignal}
                reloadSignal={state.reloadSignal}
                onMediaError={controller.mediaFailed}
                onMediaLoaded={controller.mediaLoaded}
              />
            )}
          </div>
        </>
      )}
      {state.leaveIntent ? (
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
              '先保存草稿以保留蒙版和标注。放弃只撤销本窗口未保存内容；关闭不会取消已受理任务。',
              'Save the draft to retain masks and annotations. Discard only removes this window’s unsaved changes; closing does not cancel an accepted run.',
            )}
          </p>
          {state.error ? (
            <MediaWindowLocalFeedback
              message={feedback(state.error)}
              error
              language={session.language}
              onDismiss={controller.dismissError}
            />
          ) : null}
          <button type="button" onClick={saveAndLeave}>
            {text('保存草稿', 'Save draft')}
          </button>
          <button type="button" onClick={() => void controller.discard()}>
            {text('放弃未保存更改', 'Discard unsaved edits')}
          </button>
          <button type="button" onClick={controller.keepEditing}>
            {text('继续编辑', 'Keep editing')}
          </button>
        </section>
      ) : null}
    </main>
  )
}
