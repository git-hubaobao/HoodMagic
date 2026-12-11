import type { CanvasRecoveryTemplateDraft } from '../../../../shared/ipc/canvasRecovery'
import { FormSelect } from '../../components/FormSelect'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { LayoutTemplate } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PortableProjectApi } from '../../../../shared/workbench/portableProject'
import type {
  CanvasTemplateEditContext,
  CanvasTemplateSaveInspection,
  CanvasTemplateSaveRequest,
  WorkbenchTemplateSummary,
  WorkbenchTemplatesApi,
} from '../../../../shared/workbench/templates'
import { TemplateEditorDialog, type TemplateEditorSeed, type TemplateEditorValue } from './TemplateEditorDialog'
import { TemplateQueryController } from './TemplateQueryController'
import { TemplateAvRecipePreview } from './TemplateAvRecipePreview'
import { templateCopy, templateError, templateMetadata, templateErrorCode, TemplateSaveStageError } from './templateUi'
import './templates.css'

/** One user action flushes, captures and commits the acknowledged Canvas revision. */
export function CanvasTemplateSaveButton({
  api,
  language,
  workspaceItemId,
  title,
  flushWorkflow,
  graphRevision,
  workflowId,
  captureSequenceSelection,
  retainCanvasDraft,
  restoredTemplateDraft,
  onTemplateResolved,
}: Readonly<{
  api: WorkbenchTemplatesApi & PortableProjectApi
  language: 'zh' | 'en'
  workspaceItemId: string
  title: string
  graphRevision?: number
  workflowId?: string
  captureSequenceSelection?(): CanvasTemplateSaveRequest['sequenceSelection']
  flushWorkflow(): Promise<WorkflowDocument>
  retainCanvasDraft?(value: CanvasRecoveryTemplateDraft): Promise<void>
  restoredTemplateDraft?: CanvasRecoveryTemplateDraft
  onTemplateResolved?(): Promise<void>
}>) {
  const c = templateCopy(language),
    opener = useRef<HTMLButtonElement>(null)
  const targetId = useId()
  const [editor, setEditor] = useState<TemplateEditorSeed>()
  const [inspection, setInspection] = useState<CanvasTemplateSaveInspection>()
  const [context, setContext] = useState<CanvasTemplateEditContext>(),
    [selectedTemplate, setSelectedTemplate] = useState<WorkbenchTemplateSummary>()
  const [asNew, setAsNew] = useState(false),
    [opening, setOpening] = useState(false),
    [error, setError] = useState('')
  const [sequenceSelection, setSequenceSelection] = useState<CanvasTemplateSaveRequest['sequenceSelection']>()
  const [recipe, setRecipe] = useState(false)
  const [recipeTarget, setRecipeTarget] = useState<WorkbenchTemplateSummary>()
  const choices = useMemo(() => new TemplateQueryController(api, 'canvas'), [api])
  const state = useSyncExternalStore(choices.subscribe, choices.snapshot, choices.snapshot)
  const pending = useRef<CanvasTemplateSaveRequest | undefined>(undefined)
  const admitted = useRef(false)
  const retainedEditor = useRef<TemplateEditorSeed | undefined>(undefined)
  const life = useRef({ live: true, owner: workspaceItemId, generation: 0, opening: false })
  life.current.owner = workspaceItemId
  const flush = useRef(flushWorkflow)
  flush.current = flushWorkflow
  useEffect(() => {
    life.current.live = true
    const generation = ++life.current.generation
    setEditor(undefined)
    setInspection(undefined)
    setContext(undefined)
    pending.current = undefined
    admitted.current = false
    retainedEditor.current = restoredTemplateDraft ? {
      key: crypto.randomUUID(), title: c.saveCanvas, metadata: restoredTemplateDraft.metadata, copied: true, submitLabel: c.save,
      ...(restoredTemplateDraft.request ? { pendingValue: restoredTemplateDraft } : {}),
    } : undefined
    if (restoredTemplateDraft?.request) { pending.current = restoredTemplateDraft.request; admitted.current = true }
    void api
      .getCanvasTemplateEditContext(workspaceItemId)
      .then((value) => {
        if (life.current.live && generation === life.current.generation) setContext(value)
      })
      .catch(() => {})
    return () => {
      life.current.live = false
      ++life.current.generation
    }
  }, [api, workspaceItemId])
  useEffect(() => {
    if (!editor) return
    return choices.connect()
  }, [choices, editor])
  const start = async () => {
    if (life.current.opening) return
    if (retainedEditor.current?.pendingValue) { setEditor(retainedEditor.current); return }
    life.current.opening = true
    const selection = captureSequenceSelection?.()
    setSequenceSelection(selection)
    setRecipe(Boolean(selection))
    setRecipeTarget(undefined)
    setOpening(true)
    setError('')
    const generation = life.current.generation
    try {
      const next = await api.getCanvasTemplateEditContext(workspaceItemId)
      const detail = next?.templateId ? await api.getWorkbenchTemplate(next.templateId) : undefined
      if (!life.current.live || generation !== life.current.generation) return
      setContext(next)
      pending.current = undefined
      setAsNew(false)
      // Pin the edit session's base revision, not a later catalog revision, so concurrent edits conflict.
      const associated =
        detail && !detail.template.deletedAt
          ? { ...detail.template, revision: next?.templateRevision ?? detail.template.revision }
          : undefined
      setSelectedTemplate(associated)
      setEditor(retainedEditor.current ?? {
        key: crypto.randomUUID(),
        title: c.saveCanvas,
        metadata: associated
          ? templateMetadata(associated)
          : { ...templateMetadata(undefined, next?.folderId ?? null), title },
        copied: true,
        submitLabel: c.save,
      })
    } catch (failure) {
      if (life.current.live && generation === life.current.generation) setError(templateError(failure, language))
    } finally {
      life.current.opening = false
      if (life.current.live) setOpening(false)
    }
  }
  const save = async (value: TemplateEditorValue): Promise<void | 'preview'> => {
    const generation = life.current.generation,
      owner = workspaceItemId
    const capturedTarget = value.asCopy ? undefined : recipe ? recipeTarget : asNew ? undefined : selectedTemplate
    if (!pending.current || pending.current.operationId !== value.operationId) {
      let saved: WorkflowDocument
      try { saved = await flush.current() } catch { throw new TemplateSaveStageError('canvas') }
      if (
        !life.current.live ||
        generation !== life.current.generation ||
        life.current.owner !== owner ||
        (workflowId ? saved.id !== workflowId : saved.projectId !== owner)
      )
        throw new TemplateSaveStageError('canvas')
      pending.current = {
        operationId: value.operationId,
        workspaceItemId: owner,
        expectedGraphRevision: saved.revision,
        metadata: value.metadata,
        includeExamples: !recipe,
        ...(recipe && sequenceSelection ? { sequenceSelection } : {}),
        ...(capturedTarget ? { templateId: capturedTarget.id, expectedTemplateRevision: capturedTarget.revision } : {}),
      }
    }
    const request = pending.current
    const finish = async () => {
      await onTemplateResolved?.()
      if (!life.current.live || generation !== life.current.generation || owner !== life.current.owner) return
      pending.current = undefined; admitted.current = false; retainedEditor.current = undefined
      refreshContext()
    }
    let previous
    try { previous = await api.getCanvasTemplateSaveStatus(request.operationId) }
    catch (failure) {
      if (!admitted.current) { pending.current = undefined; throw new TemplateSaveStageError('query') }
      throw new Error('Template capture outcome requires authoritative recovery.')
    }
    if (previous.state === 'cancelled') {
      if (life.current.live && generation === life.current.generation) setInspection(undefined)
      pending.current = undefined; admitted.current = false
      throw new TemplateSaveStageError('query')
    }
    if (previous.state === 'completed') { await finish(); return }
    let captured = previous.inspection
    if (!captured) {
      admitted.current = true
      try { captured = await api.prepareCanvasTemplate(request) }
      catch (failure) {
        // A failed prepare may already have durably admitted this identity. Resolve
        // it before allowing a fresh capture or a changed metadata payload.
        const status = await api.getCanvasTemplateSaveStatus(request.operationId).catch(() => undefined)
        if (status?.state === 'completed') { await finish(); return }
        if (status?.state === 'not_found' || status?.state === 'cancelled') {
          pending.current = undefined; admitted.current = false
          throw new TemplateSaveStageError('query', templateErrorCode(failure), failure instanceof Error ? failure.message : undefined)
        }
        if (status && (status.state === 'failed' || status.state === 'accepted') && !status.running && !status.inspection && status.canCancel) {
          const cancelled = await api.cancelTemplateOperation(request.operationId)
          if (cancelled.state === 'completed') {
            await finish()
            return
          }
          if (cancelled.state === 'cancelled' || cancelled.state === 'not_found') {
            pending.current = undefined; admitted.current = false
            throw new TemplateSaveStageError('query', templateErrorCode(failure), failure instanceof Error ? failure.message : undefined)
          }
        }
        if (!status?.inspection) throw new Error('Template capture outcome requires authoritative recovery.')
        captured = status.inspection
      }
    }
    if (captured?.avRecipe && inspection?.operationId !== request.operationId) {
      if (life.current.live && generation === life.current.generation) setInspection(captured)
      return 'preview'
    }
    try { await api.commitCanvasTemplateSave(request.operationId) }
    catch (failure) {
      const status = await api.getCanvasTemplateSaveStatus(request.operationId).catch(() => undefined)
      if (status?.state !== 'completed') throw failure
    }
    await finish()
  }
  const refreshContext = () => {
    const generation = life.current.generation
    void api
      .getCanvasTemplateEditContext(workspaceItemId)
      .then((value) => {
        if (life.current.live && generation === life.current.generation) setContext(value)
      })
      .catch(() => {})
  }
  const hasUnsavedTemplateChanges = graphRevision !== undefined && graphRevision !== context?.savedGraphRevision
  return (
    <>
      <button
        type="button"
        className="canvas-project-action"
        aria-label={c.saveCanvas}
        title={
          context?.baseTemplateVersion ? `${c.saveCanvas} · ${c.version} ${context.baseTemplateVersion}` : c.saveCanvas
        }
        disabled={opening}
        ref={opener}
        onClick={() => void start()}
      >
        <LayoutTemplate size={15} aria-hidden="true" />
        <span>{c.saveCanvas}</span>
      </button>
      {error ? (
        <span className="template-error" role="alert">
          {error}
        </span>
      ) : null}
      {editor ? (
        <TemplateEditorDialog
          key={editor.key}
          seed={editor}
          folders={state.page?.folders ?? []}
          language={language}
          openerRef={opener}
          canvasSave
          onSave={save}
          {...(onTemplateResolved ? { onDiscard: onTemplateResolved } : {})}
          savePreview={inspection?.avRecipe ? <>
            <p className="template-help">{c.name} · {inspection.metadata.title}</p>
            <TemplateAvRecipePreview recipe={inspection.avRecipe} language={language} />
          </> : undefined}
          onClose={() => { setEditor(undefined); setInspection(undefined) }}
          onCancel={async (value) => {
            if (inspection && pending.current?.operationId === inspection.operationId) {
              const result = await api.cancelTemplateOperation(inspection.operationId)
              pending.current = undefined; admitted.current = false
              if (result.state === 'completed') {
                await onTemplateResolved?.()
                retainedEditor.current = undefined
                refreshContext()
                return
              }
            }
            const request = pending.current
            await retainCanvasDraft?.({ ...value, ...(request ? { request } : {}) })
            const { pendingValue: _pending, ...seed } = editor
            retainedEditor.current = { ...seed, key: crypto.randomUUID(), metadata: value.metadata,
              ...(request ? { pendingValue: value } : {}) }
          }}
          options={(locked, loadMetadata) => (
            <>
              {recipe ? (
                <>
                  <label htmlFor={targetId}>
                    {c.updateTemplate}
                    <FormSelect id={targetId} aria-label={c.updateTemplate} disabled={locked}
                      value={recipeTarget?.id ?? ''} onChange={event => {
                        const target = state.page?.items.find(item => item.id === event.currentTarget.value)
                        setRecipeTarget(target)
                        loadMetadata(target ? templateMetadata(target) : editor.metadata)
                      }}>
                      <option value="">{c.newTemplate}</option>
                      {recipeTarget && !state.page?.items.some(item => item.id === recipeTarget.id) && (
                        <option value={recipeTarget.id}>{recipeTarget.title} · {c.version} {recipeTarget.version}</option>
                      )}
                      {state.page?.items.map(item => (
                        <option key={item.id} value={item.id}>{item.title} · {c.version} {item.version}</option>
                      ))}
                    </FormSelect>
                  </label>
                  {state.page?.nextCursor && <button type="button" className="secondary-button" disabled={locked || state.loading}
                    onClick={() => void choices.refresh(true)}>{c.loadMore}</button>}
                </>
              ) : selectedTemplate ? (
                <label htmlFor={targetId}>
                  {c.updateTemplate}
                  <FormSelect
                    id={targetId}
                    aria-label={c.updateTemplate}
                    disabled={locked}
                    value={asNew ? 'new' : 'update'}
                    onChange={(event) => setAsNew(event.target.value === 'new')}
                  >
                    <option value="update">
                      {selectedTemplate.title} · {c.version} {context?.baseTemplateVersion ?? selectedTemplate.version}
                    </option>
                    <option value="new">{c.saveCopy}</option>
                  </FormSelect>
                </label>
              ) : (
                <p className="template-help">{c.newTemplate}</p>
              )}
              {state.error ? (
                <p role="alert" className="template-error">
                  {c.readFailed}
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={locked}
                    onClick={() => void choices.refresh()}
                  >
                    {c.retry}
                  </button>
                </p>
              ) : null}
              {!recipe && selectedTemplate && hasUnsavedTemplateChanges ? (
                <p className="template-help">{language === 'zh' ? '模板有未保存更改' : 'Template has unsaved changes'}</p>
              ) : null}
              {sequenceSelection ? <label className="template-checkbox">
                <input type="checkbox" checked={recipe} disabled={locked} onChange={event => { setRecipe(event.currentTarget.checked); if (recipeTarget) { setRecipeTarget(undefined); loadMetadata(editor.metadata) } }} />
                {language === 'zh' ? '仅保存所选时间轴流程和可替换素材槽' : 'Save selected timeline workflow with replaceable media slots'}
              </label> : null}
              {!recipe && <p className="template-help">{language === 'zh'
                ? '保存当前画板、已有结果和可用素材。正在生成的节点无需等待。'
                : 'Save the current Canvas, existing results and available materials. Running nodes can keep generating.'}</p>}
            </>
          )}
        />
      ) : null}
    </>
  )
}
