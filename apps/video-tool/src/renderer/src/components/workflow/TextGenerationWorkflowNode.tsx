import { WorkflowNodeName } from './WorkflowNodeName'
import type { CanvasTextDocumentSelection, WorkflowImportedSelection, WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { useImportedGenerationResult } from '../../features/projects/ImportedCanvasResultsContext'
import { ImportedHistoryControl } from '../../features/projects/ImportedResultControls'
import { projectCopy } from '../../features/projects/projectUi'
import type { Node, NodeProps } from '@xyflow/react'
import { MessageSquareText } from 'lucide-react'
import type { JSX } from 'react'
import { useContext, useEffect, useRef, useState } from 'react'
import { CanvasAssistantSelectionContext, createCanvasTextRange, mapCanvasTextareaOffsets } from '../../features/canvas/hooks/canvasAssistantSelection'

import { formatMessage, getCopy } from '../../i18n'
import { lockModalBackground } from '../../hooks/modalBackground'
import { canvasNodeDisplayLabel } from '../../workflow/canvasNodeDisplayLabel'
import { matchesWorkflowProviderModelIdentity } from '../../workflow/mediaModelCapabilities'
import { textInputRunDisabledReason } from './textInputPresentation'
import { CanvasNodeStateList } from './CanvasNodeStateBadge'
import { TextDocumentToolbar } from './TextDocumentToolbar'
import { useTextDocumentImport } from './useTextDocumentImport'
import { textNodeRunPresentation } from './textNodeRunPresentation'
import { WorkflowNodeKeyboardActivator } from './WorkflowNodeKeyboardActivator'
import { GenerationVersionControl } from './WorkflowNodeMediaPresentation'
import {
  isWorkflowNodeGenerationActive,
  UnifiedNodeHandles,
  useWorkflowNodeActions,
  WorkflowNodeGenerationStatus,
  WorkflowNodePortLegend,
} from './WorkflowNodes'

type TextGenerationFlowNode = Node<WorkflowTextGenerationNode['data'], 'text_generation'>

export const TextGenerationWorkflowNode = ({ id, data, selected }: NodeProps<TextGenerationFlowNode>): JSX.Element => {
  const actions = useWorkflowNodeActions(id)
  const attachAssistantSelection = useContext(CanvasAssistantSelectionContext)
  // Stable text cards use React Flow’s mount/resize observation; no second geometry pass is needed.
  const t = getCopy(actions.language).canvas
  const displayLabel = canvasNodeDisplayLabel({ id, type: 'text_generation', data }, actions.language)
  const running = isWorkflowNodeGenerationActive(id, actions.runningNodeIds, actions.runsByNodeId)
  const textView = actions.textGenerationViews?.get(id)
  const runs = textView?.runs.length ? textView.runs : (actions.runsByNodeId.get(id) ?? [])
  const runtime = textNodeRunPresentation(runs, running)
  const activeTextRun = textView?.runs.find(run => textNodeRunPresentation([run]).active)
  const hasV2Truth = Boolean(textView && (textView.runs.length > 0 || textView.selection))
  const imported = useImportedGenerationResult(id, Boolean(textView?.selection?.artifactId))
  const importedCopy = projectCopy(actions.language)
  const [editingDocument, setEditingDocument] = useState(false)
  const [savingDocument, setSavingDocument] = useState(false)
  const [composingDocument, setComposingDocument] = useState(false)
  const [documentSaveFailed, setDocumentSaveFailed] = useState(false)
  const [rangeIssue, setRangeIssue] = useState<'needs_editable_text' | 'rejected'>()
  // A persisted selection is Main's authoritative current output. Keep the
  // editable document as the fallback only when no generated version is selected.
  const nativeDocumentText = textView?.selection?.artifactId
    ? (textView.activeText ?? '')
    : (data.documentText ?? (hasV2Truth ? '' : (data.output ?? '')))
  const documentText = imported.active ? (imported.preview?.text ?? '') : nativeDocumentText
  const [documentDraft, setDocumentDraft] = useState(documentText)
  const documentEditorRef = useRef<HTMLTextAreaElement>(null)
  const documentDialogRef = useRef<HTMLDialogElement>(null)
  const nodeRef = useRef<HTMLElement>(null)
  const composingRef = useRef(false)
  const editingDocumentBaseRef = useRef(documentText)
  const editingSelectionRef = useRef<CanvasTextDocumentSelection | undefined>(undefined)
  const editingImportedSelectionRef = useRef<WorkflowImportedSelection | null>(null)
  const documentContext = `${actions.workflow.projectId}:${actions.workflow.id}:${id}`
  const documentSession = useRef({ context: documentContext, epoch: 0 })
  if (documentSession.current.context !== documentContext)
    documentSession.current = { context: documentContext, epoch: documentSession.current.epoch + 1 }
  useEffect(() => {
    setEditingDocument(false)
    setSavingDocument(false)
    setDocumentSaveFailed(false)
    setRangeIssue(undefined)
    return () => { documentSession.current = { ...documentSession.current, epoch: documentSession.current.epoch + 1 } }
  }, [documentContext])
  const [importedOriginalIdentity, setImportedOriginalIdentity] = useState<string>()
  const documentImport = useTextDocumentImport({
    workflowId: actions.workflow.id,
    nodeId: id,
    context: JSON.stringify([actions.workflow.projectId, actions.workflow.id, id, data.modelConfigId,
      textView?.selection, imported.selection, documentText]),
    disabled: actions.mutationsDisabled || savingDocument || editingDocument || runtime.active || imported.loading,
    base: {
      documentText,
      selection: textView?.selection?.runId && textView.selection.artifactId
        ? { revision: textView.selection.revision, runId: textView.selection.runId, artifactId: textView.selection.artifactId }
        : { revision: textView?.selection?.revision ?? 0 },
      importedSelection: imported.selection ?? null,
    },
    onImport(text, base, original) {
      actions.onCloseNodeComposer?.({ restoreFocus: false })
      editingDocumentBaseRef.current = base.documentText
      editingSelectionRef.current = base.selection
      editingImportedSelectionRef.current = base.importedSelection
      setImportedOriginalIdentity(original.contentIdentity)
      setDocumentSaveFailed(false)
      setRangeIssue(undefined)
      setDocumentDraft(text)
      setEditingDocument(true)
    },
  })
  const openDocument = (): void => {
    if (imported.active && (imported.loading || imported.preview?.text === undefined)) return
    editingImportedSelectionRef.current = imported.selection ? structuredClone(imported.selection) : null
    setDocumentSaveFailed(false)
    setImportedOriginalIdentity(undefined)
    setRangeIssue(undefined)
    editingDocumentBaseRef.current = documentText
    setDocumentDraft(documentText)
    const selection = textView?.selection
    editingSelectionRef.current =
      selection?.runId && selection.artifactId
        ? { revision: selection.revision, runId: selection.runId, artifactId: selection.artifactId }
        : { revision: selection?.revision ?? 0 }
    setEditingDocument(true)
  }
  const closeDocument = (): void => {
    if (savingDocument) return
    setEditingDocument(false)
    requestAnimationFrame(() =>
      nodeRef.current?.querySelector<HTMLButtonElement>('.workflow-node-keyboard-activation')?.focus(),
    )
  }
  useEffect(() => {
    if (!editingDocument) setDocumentDraft(documentText)
  }, [documentText, editingDocument])
  useEffect(() => {
    if (!editingDocument) return
    const dialog = documentDialogRef.current
    if (!dialog?.isConnected) return
    if (!dialog.open) dialog.showModal()
    const unlockBackground = lockModalBackground(dialog)
    documentEditorRef.current?.focus()
    return () => {
      unlockBackground()
      if (dialog.open) dialog.close()
    }
  }, [editingDocument])
  const attachDocumentRange = async (): Promise<void> => {
    const editor = documentEditorRef.current
    if (!editor || !attachAssistantSelection || !actions.onUpdateText || savingDocument || composingRef.current) return
    const shown = editor.value
    const start = editor.selectionStart
    const end = editor.selectionEnd
    const sourceRange = mapCanvasTextareaOffsets(documentDraft, shown, start, end)
    setRangeIssue(undefined)
    if (!sourceRange) {
      setRangeIssue('rejected')
      return
    }
    // Exact text ranges resolve the authored document field in Main. Attaching
    // an untouched adopted result must not turn it into a manual edit or clear
    // the current generated/imported selection to populate that field.
    if (documentDraft === editingDocumentBaseRef.current && documentDraft !== data.documentText) {
      setRangeIssue('needs_editable_text')
      return
    }
    const captured = documentSession.current
    const canContinue = () => documentSession.current === captured &&
      documentEditorRef.current === editor && editor.isConnected && editor.value === shown &&
      editor.selectionStart === start && editor.selectionEnd === end && !composingRef.current
    setSavingDocument(true)
    setDocumentSaveFailed(false)
    try {
      const target = await createCanvasTextRange(documentDraft, ...sourceRange)
      if (!target || !canContinue()) {
        if (documentSession.current === captured) setRangeIssue('rejected')
        return
      }
      const attached = await attachAssistantSelection({
        nodeId: id,
        target,
        canContinue,
        commitEditor: async () => {
          if (data.documentText !== documentDraft) {
            const savedSelection = editingSelectionRef.current
            await actions.onUpdateText?.(id, { documentText: documentDraft }, savedSelection,
              editingDocumentBaseRef.current, editingImportedSelectionRef.current)
            if (documentSession.current !== captured) return
            // Main resolves this save only after committing the document and
            // clearing the captured output once. Keep that exact postcondition
            // as the next edit's CAS; later external selections must still fail.
            editingSelectionRef.current = savedSelection?.runId && savedSelection.artifactId
              ? { revision: savedSelection.revision + 1 }
              : savedSelection
            editingImportedSelectionRef.current = null
            editingDocumentBaseRef.current = documentDraft
          }
        },
      })
      if (documentSession.current !== captured) return
      if (attached) {
        setEditingDocument(false)
        requestAnimationFrame(() =>
          nodeRef.current?.querySelector<HTMLButtonElement>('.workflow-node-keyboard-activation')?.focus(),
        )
      } else {
        setRangeIssue('rejected')
      }
    } catch {
      if (documentSession.current === captured) setDocumentSaveFailed(true)
    } finally {
      if (documentSession.current === captured) setSavingDocument(false)
    }
  }
  const modified = actions.modifiedNodeIds.has(id)
  const loading = runtime.active
  const configuredModelOptions = actions.textModelOptions ?? []
  const configuredModel = configuredModelOptions.find((option) => matchesWorkflowProviderModelIdentity(data, option))
  const contextIssue = textInputRunDisabledReason(actions.workflow, { id, data, type: 'text_generation', position: { x: 0, y: 0 } }, configuredModelOptions, actions.language)
  return (
    <article
      ref={nodeRef}
      aria-label={formatMessage(t.textNodeAria, { name: displayLabel })}
      className="workflow-node workflow-node-generator workflow-node-text-generator workflow-node-unified workflow-node-restored-card"
      data-canvas-node-interaction-region="content"
      data-modified={modified ? 'true' : 'false'}
      data-imported-result={imported.active ? 'true' : undefined}
      data-selected={selected ? 'true' : 'false'}
      onClick={(event) => {
        if (
          editingDocument ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          (event.target instanceof Element && event.target.closest('textarea, button, input, select'))
        ) {
          return
        }
        event.stopPropagation()
        actions.onOpenNodeComposer?.(id, event.currentTarget)
      }}
      onDoubleClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        actions.onCloseNodeComposer?.({ restoreFocus: false })
        openDocument()
      }}
      onKeyDown={(event) => {
        if (
          event.nativeEvent.isComposing ||
          event.target !== event.currentTarget ||
          (event.key !== 'Enter' && event.key !== 'F2')
        )
          return
        event.preventDefault()
        openDocument()
      }}
    >
      <WorkflowNodeKeyboardActivator
        label={formatMessage(t.textNodeAria, { name: displayLabel })}
        onActivate={openDocument}
      />
      <UnifiedNodeHandles
        inputClassName="workflow-handle-prompt"
        inputHandleLabel={t.contextInput}
        inputLabel={t.contextInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.textOutput}
        outputLabel={t.textOutput}
      />
      <header className="workflow-node-header workflow-node-title">
        <MessageSquareText aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={displayLabel} />
        <ImportedHistoryControl nodeId={id} active={imported.active} />
        {!imported.active ? <GenerationVersionControl
          artifacts={textView?.artifacts ?? []}
          mediaKind="text"
          nodeId={id}
          runs={textView?.runs ?? []}
        /> : null}
        <CanvasNodeStateList
          flags={{
            missing: imported.active ? imported.preview?.availability === 'missing' : textView?.selection?.availability === 'missing',
            stale: textView?.stale === true || modified,
            unconfigured: configuredModel === undefined,
          }}
          language={actions.language}
        />
      </header>
      <WorkflowNodePortLegend inputs={[t.contextInput]} output={t.textOutput} />
      <input ref={documentImport.inputRef} type="file" accept=".md,text/markdown" hidden
        aria-label={actions.language === 'zh' ? '导入 Markdown 正文' : 'Import Markdown document'}
        onChange={event => void documentImport.onChange(event)} />
      {documentImport.error ? <p role="alert">{documentImport.error}</p> : null}
      {contextIssue ? <p className="canvas-text-attachments__error" role="status">{contextIssue}</p> : null}
      {editingDocument ? (
        <dialog
          aria-label={actions.language === 'zh' ? `${displayLabel}正文编辑` : `Edit ${displayLabel} document`}
          className="nodrag nopan nowheel workflow-text-document-dialog"
          data-imported-original-identity={importedOriginalIdentity}
          ref={documentDialogRef}
          onCancel={(event) => {
            event.preventDefault()
            if (!composingRef.current) closeDocument()
          }}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              event.preventDefault()
              if (!event.nativeEvent.isComposing && !composingRef.current) closeDocument()
            }
          }}
        >
          <header className="workflow-text-document-dialog__header">
            <strong>{actions.language === 'zh' ? `${displayLabel} · 正文` : `${displayLabel} · Document`}</strong>
            <span>
              {actions.language === 'zh'
                ? '编辑正文不会修改生成提示词'
                : 'Document edits do not change the generation prompt'}
            </span>
          </header>
          <TextDocumentToolbar
            disabled={actions.mutationsDisabled || savingDocument}
            documentText={documentDraft}
            editorRef={documentEditorRef}
            language={actions.language}
            nodeLabel={displayLabel}
            onDocumentChange={setDocumentDraft}
            {...(actions.onTextDocumentAction ? { onDocumentAction: actions.onTextDocumentAction } : {})}
          />
          <textarea
            aria-label={actions.language === 'zh' ? `${displayLabel}正文` : `${displayLabel} document`}
            className="nodrag nopan nowheel"
            data-text-document-node-id={id}
            disabled={actions.mutationsDisabled || savingDocument}
            onChange={(event) => setDocumentDraft(event.currentTarget.value)}
            onCompositionStart={() => {
              composingRef.current = true
              setComposingDocument(true)
            }}
            onCompositionEnd={() => {
              composingRef.current = false
              setComposingDocument(false)
            }}
            ref={documentEditorRef}
            value={documentDraft}
          />
          {rangeIssue ? (
            <p role="alert">
              {rangeIssue === 'needs_editable_text'
                ? actions.language === 'zh'
                  ? '此选区来自已采用结果，不是已保存的可编辑正文。可附加整个节点，或明确保存正文后再附加选区。'
                  : 'This range is from an adopted result, not the saved editable document. Attach the whole node, or explicitly save the document and then attach the range.'
                : actions.language === 'zh'
                  ? '选区未附加。正文和选区仍在，请核对后重试。'
                  : 'The range was not attached. Your text and selection are still in the editor.'}
            </p>
          ) : null}
          {documentSaveFailed ? (
            <p role="alert">
              {actions.language === 'zh'
                ? '正文保存失败，草稿已保留。请重试或处理画板保存冲突。'
                : 'Document could not be saved. Your draft is retained. Retry or resolve the Canvas save conflict.'}
            </p>
          ) : null}
          <footer className="workflow-text-document-dialog__footer">
            {attachAssistantSelection && <button
              className="secondary-button"
              type="button"
              disabled={actions.mutationsDisabled || savingDocument || composingDocument}
              onClick={() => { void attachDocumentRange() }}
            >{actions.language === 'zh' ? '附加选中正文' : 'Attach selected text'}</button>}
            <button className="secondary-button" disabled={savingDocument} onClick={closeDocument} type="button">
              {actions.language === 'zh' ? '取消' : 'Cancel'}
            </button>
            <button
              className="primary-button"
              disabled={actions.mutationsDisabled || savingDocument}
              onClick={async () => {
                if (composingRef.current || savingDocument || !actions.onUpdateText) return
                setSavingDocument(true)
                setDocumentSaveFailed(false)
                const captured = documentSession.current
                try {
                  await actions.onUpdateText(
                    id,
                    { documentText: documentDraft },
                    editingSelectionRef.current,
                    editingDocumentBaseRef.current,
                    editingImportedSelectionRef.current,
                  )
                  if (documentSession.current !== captured) return
                  setEditingDocument(false)
                  requestAnimationFrame(() =>
                    nodeRef.current?.querySelector<HTMLButtonElement>('.workflow-node-keyboard-activation')?.focus(),
                  )
                } catch {
                  if (documentSession.current === captured) setDocumentSaveFailed(true)
                } finally {
                  if (documentSession.current === captured) setSavingDocument(false)
                }
              }}
              type="button"
            ><span className="action-label">
              {actions.language === 'zh' ? '保存并关闭' : 'Save and close'}
            </span></button>
          </footer>
        </dialog>
      ) : null}
      <div className="workflow-generator-preview workflow-text-preview">
        {documentText ? (
          <p>{documentText.slice(0, 4000)}</p>
        ) : imported.active ? (
          <div className="workflow-media-placeholder"><span>{imported.loading ? importedCopy.preparing : importedCopy.missingResult}</span>{!imported.loading ? <button type="button" className="nodrag secondary-button" onClick={(event) => { event.stopPropagation(); imported.retry() }}>{importedCopy.retry}</button> : null}</div>
        ) : loading ? (
          <div aria-hidden="true" className="workflow-text-preview__loading-surface" />
        ) : (
          <div className="workflow-media-placeholder">
            <MessageSquareText aria-hidden="true" size={21} />
            <span>{actions.language === 'zh' ? '双击开始编辑…' : 'Double-click to edit...'}</span>
          </div>
        )}
        <WorkflowNodeGenerationStatus
          active={loading}
          label={t.generating}
          {...(activeTextRun?.progress ? { progress: activeTextRun.progress } : {})}
        />
      </div>
    </article>
  )
}
