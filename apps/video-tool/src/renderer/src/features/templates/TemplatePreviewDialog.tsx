import { isSequenceTemplateSlot } from '../../../../shared/workbench/templates'
import { CanvasTemplatePreviewImage } from './CanvasTemplatePreviewImage'
import { FormSelect } from '../../components/FormSelect'
import { Copy, Download, Plus, Trash2, X } from 'lucide-react'
import { type RefObject, useId } from 'react'
import type { CanvasSequenceSlotBinding, WorkbenchTemplateDetail, WorkbenchTemplateSummary } from '../../../../shared/workbench/templates'
import { SequenceTemplateSlots, type SequenceTemplateLibrary } from './SequenceTemplateSlots'
import { ModalSurface } from '../../components/ModalSurface'
import { SequenceTemplateVersionChanges } from './SequenceTemplateVersionChanges'
import type { TemplateDetailState } from './TemplateQueryController'
import { templateCopy } from './templateUi'

/** Display-only detail surface. All mutations and captured text ownership stay with the caller. */
export function TemplatePreviewDialog({
  state,
  language,
  openerRef,
  targetLabel,
  error,
  notice,
  readOnly,
  canOpenCanvas,
  sequenceLibrary,
  onClose,
  onRetry,
  onVersion,
  onCopy,
  onApply,
  onInstance,
  onExport,
  onEdit,
  onTrash,
  onRestore,
  onPurge,
  onOpenEditor,
}: Readonly<{
  state: TemplateDetailState
  language: 'zh' | 'en'
  openerRef: RefObject<HTMLElement | null>
  targetLabel?: string
  error: string
  notice: string
  readOnly: boolean
  canOpenCanvas: boolean
  sequenceLibrary?: SequenceTemplateLibrary
  onClose(): void
  onRetry(): void
  onVersion(version: number): void
  onCopy(detail: WorkbenchTemplateDetail): void
  onApply(detail: WorkbenchTemplateDetail, how: 'insert' | 'replace'): void
  onInstance(detail: WorkbenchTemplateDetail, bindings?: readonly CanvasSequenceSlotBinding[]): void
  onExport(detail: WorkbenchTemplateDetail): void
  onEdit(template: WorkbenchTemplateSummary, copy?: boolean): void
  onTrash(template: WorkbenchTemplateSummary): void
  onRestore(template: WorkbenchTemplateSummary): void
  onPurge(template: WorkbenchTemplateSummary): void
  onOpenEditor(detail: WorkbenchTemplateDetail): void
}>) {
  const c = templateCopy(language),
    titleId = useId(),
    detail = state.detail
  const sequenceSlots = detail?.canvas?.requiredSlots.filter(isSequenceTemplateSlot) ?? []
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      openerRef={openerRef}
      onClose={onClose}
      backdropClassName="template-modal-backdrop"
      surfaceClassName="template-preview-dialog"
      dismissOnBackdrop
    >
      <header className="template-dialog-header">
        <h2 id={titleId}>{detail?.template.title ?? c.chooseTemplate}</h2>
        <button type="button" className="icon-button" aria-label={c.close} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The named scroll region must support keyboard scrolling and declare Chromium's Tab stop to ModalSurface. */}
      <section className="templates-detail" aria-busy={state.loading} aria-labelledby={titleId} tabIndex={0}>
        {state.loading ? (
          <p className="template-help">{c.loading}</p>
        ) : state.error ? (
          <div className="template-error" role="alert">
            <span>{c.readFailed}</span>
            <button className="secondary-button" type="button" onClick={onRetry}>
              {c.retry}
            </button>
          </div>
        ) : detail ? (
          <>
            {detail.template.description ? <p className="template-help">{detail.template.description}</p> : null}
            <div className="template-tags">
              {detail.template.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
            {detail.prompt !== undefined ? (
              <>
                {targetLabel ? <p className="template-target-label">{targetLabel}</p> : null}
                <pre className="template-prompt-preview">{detail.prompt}</pre>
                {detail.template.legacyCompatibility ? <p className="template-help">{c.legacy}</p> : null}
                <p className="template-help">{targetLabel ? c.applyNote : c.noTarget}</p>
              </>
            ) : detail.canvas ? (
              <>
                <CanvasTemplatePreviewImage preview={detail.canvas.preview} language={language} />
                <label className="template-version-field">
                  {c.version}
                  <FormSelect
                    aria-label={c.version}
                    value={detail.canvas.version}
                    onChange={(event) => onVersion(Number(event.target.value))}
                  >
                    {detail.versions.map((version) => (
                      <option key={version.version} value={version.version}>
                        {c.version} {version.version} ·{' '}
                        {new Date(version.createdAt).toLocaleDateString(language === 'zh' ? 'zh-CN' : 'en-US')}
                      </option>
                    ))}
                  </FormSelect>
                </label>
                <div className="template-metrics">
                  <span>
                    {detail.canvas.nodeCount} {c.nodes}
                  </span>
                  <span>
                    {detail.canvas.outputCount} {c.outputs}
                  </span>
                </div>
                {detail.sequenceVersionDiff ? <SequenceTemplateVersionChanges diff={detail.sequenceVersionDiff} language={language} /> : null}
                {sequenceSlots.length ? (
                  <p className="template-help">{language === 'zh' ? '为每个视频槽选择本地素材，再创建独立画板。' : 'Choose a local video for each slot to create an independent Canvas.'}</p>
                ) : (
                  <p className="template-help">{detail.canvas.includesExamples ? c.examplesIncluded : c.structure}</p>
                )}
                {detail.canvas.requiredSlots.length ? (
                  <>
                    <strong>{c.requiredSlots}</strong>
                    <ul className="template-slot-list">
                      {detail.canvas.requiredSlots.map((slot) => (
                        <li key={slot.id}>
                          {slot.label} · {slot.field}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                <p className="template-help">{c.instanceHint}</p>
                {sequenceSlots.length > 0 && canOpenCanvas && sequenceLibrary && !detail.template.deletedAt &&
                  <SequenceTemplateSlots key={`${detail.template.id}:${detail.canvas.version}`} library={sequenceLibrary}
                    language={language} slots={sequenceSlots} onReady={bindings => onInstance(detail, bindings)} />}
              </>
            ) : null}
          </>
        ) : null}
        {error ? (
          <p className="template-error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? <output className="template-notice">{notice}</output> : null}
      </section>
      {detail && !state.loading ? (
        <footer className="template-dialog-footer template-preview-actions">
          {detail.prompt !== undefined ? (
            <>
              <button className="secondary-button" type="button" onClick={() => onCopy(detail)}>
                <Copy size={14} />
                {c.copy}
              </button>
              {targetLabel && !detail.template.deletedAt ? (
                <>
                  <button className="secondary-button" type="button" onClick={() => onApply(detail, 'insert')}>
                    {c.insert}
                  </button>
                  <button className="primary-button" type="button" onClick={() => onApply(detail, 'replace')}><span className="action-label">
                    {c.replace}
                  </span></button>
                </>
              ) : null}
            </>
          ) : detail.canvas && !detail.template.deletedAt ? (
            <>
              {sequenceSlots.length === 0 && <button
                type="button"
                className="primary-button"
                disabled={!canOpenCanvas}
                onClick={() => onInstance(detail)}
              ><span className="action-label">
                <Plus size={14} />
                {c.newCanvas}
              </span></button>}
              {sequenceSlots.length === 0 && <button
                type="button"
                className="secondary-button"
                disabled={!canOpenCanvas}
                onClick={() => onOpenEditor(detail)}
              >
                {c.editBlueprint}
              </button>}
              <button type="button" className="secondary-button" onClick={() => onExport(detail)}>
                <Download size={14} />
                {c.export}
              </button>
            </>
          ) : null}
          {!readOnly ? (
            detail.template.deletedAt ? (
              <>
                <button type="button" className="primary-button" onClick={() => onRestore(detail.template)}><span className="action-label">
                  {c.restore}
                </span></button>
                <button type="button" className="secondary-button" onClick={() => onPurge(detail.template)}>
                  {c.purge}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="secondary-button" onClick={() => onEdit(detail.template)}>
                  {detail.template.kind === 'canvas' ? c.editMetadata : c.edit}
                </button>
                {detail.template.kind === 'prompt' ? (
                  <>
                    <button type="button" className="secondary-button" onClick={() => onEdit(detail.template, true)}>
                      {c.duplicate}
                    </button>
                    <button type="button" className="secondary-button" onClick={() => onExport(detail)}>
                      <Download size={14} />
                      {c.export}
                    </button>
                  </>
                ) : null}
                <button type="button" className="secondary-button" onClick={() => onTrash(detail.template)}>
                  <Trash2 size={13} />
                  {c.remove}
                </button>
              </>
            )
          ) : null}
        </footer>
      ) : null}
    </ModalSurface>
  )
}
