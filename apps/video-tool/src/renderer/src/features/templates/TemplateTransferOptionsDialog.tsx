import { FormSelect } from '../../components/FormSelect'
import { X } from 'lucide-react'
import { type RefObject, useId, useState } from 'react'
import { ModalSurface } from '../../components/ModalSurface'
import { templateCopy } from './templateUi'

export type TemplateTransferOptions = Readonly<{ format: 'zip' | 'folder'; includeExamples: boolean }>
/** No file picker or Main operation is started until the user confirms these low-frequency options. */
export function TemplateTransferOptionsDialog({
  language,
  kind,
  title,
  initial,
  openerRef,
  onConfirm,
  onClose,
}: Readonly<{
  language: 'zh' | 'en'
  kind: 'import' | 'export'
  title: string
  initial: TemplateTransferOptions
  openerRef: RefObject<HTMLElement | null>
  onConfirm(options: TemplateTransferOptions): void
  onClose(): void
}>) {
  const c = templateCopy(language),
    titleId = useId()
  const [format, setFormat] = useState(initial.format),
    [includeExamples, setIncludeExamples] = useState(initial.includeExamples)
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      openerRef={openerRef}
      onClose={onClose}
      backdropClassName="template-modal-backdrop"
      surfaceClassName="template-action-dialog template-transfer-options-dialog"
    >
      <header className="template-dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label={c.close} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <form
        className="template-options-form"
        onSubmit={(event) => {
          event.preventDefault()
          onConfirm({ format, includeExamples })
        }}
      >
        <div className="template-action-form">
          <label>
            {c.transferFormat}
            <FormSelect
              aria-label={c.transferFormat}
              value={format}
              onChange={(event) => setFormat(event.target.value as 'zip' | 'folder')}
            >
              <option value="zip">{c.zip}</option>
              <option value="folder">{c.folder}</option>
            </FormSelect>
          </label>
          {kind === 'import' ? (
            <>
              <label className="template-checkbox">
                <input
                  type="checkbox"
                  checked={includeExamples}
                  onChange={(event) => setIncludeExamples(event.target.checked)}
                />
                <span>{c.examples}</span>
              </label>
              <p className="template-help">{c.exampleHint}</p>
            </>
          ) : (
            <p className="template-help">{c.exportVersionHint}</p>
          )}
        </div>
        <footer className="template-dialog-footer">
          <button type="button" className="secondary-button" onClick={onClose}>
            {c.cancel}
          </button>
          <button type="submit" className="primary-button"><span className="action-label">
            {kind === 'import' ? c.import : c.export}
          </span></button>
        </footer>
      </form>
    </ModalSurface>
  )
}
