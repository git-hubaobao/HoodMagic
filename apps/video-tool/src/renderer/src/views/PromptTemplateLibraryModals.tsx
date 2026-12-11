// biome-ignore-all lint/correctness/useUniqueElementIds: Dialog IDs are paired within this modal boundary.
import type { AssetItem } from '@hoodmagic/video-core'
import { type JSX, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ModalSurface } from '../components/ModalSurface'
import { PromptTemplateEditor } from '../components/templates/PromptTemplateEditor'
import type { PromptTemplateLibraryController } from './promptTemplateLibraryControllerContracts'

export function PromptTemplateLibraryModals({
  assets,
  controller,
  language,
}: Readonly<{
  assets: readonly AssetItem[]
  controller: PromptTemplateLibraryController
  language: 'zh' | 'en'
}>): JSX.Element {
  const {
    copy,
    categories,
    editorDraft,
    editorSaveError,
    setEditorDraft,
    submitTemplate,
    applyTemplate,
    setApplyTemplate,
    variableValues,
    setVariableValues,
    applyError,
    applySelectedTemplate,
  } = controller
  const [editorBusy, setEditorBusy] = useState(false)
  const [applyBusy, setApplyBusy] = useState(false)
  const editorBusyRef = useRef(false)
  const applyBusyRef = useRef(false)
  const closeEditor = () => { if (!editorBusyRef.current) setEditorDraft(undefined) }
  const closeApply = () => { if (!applyBusyRef.current) setApplyTemplate(undefined) }
  return (
    <>
      <ModalSurface
        backdropClassName="prompt-template-editor-backdrop"
        labelledBy="prompt-template-editor-title"
        onClose={closeEditor}
        open={editorDraft !== undefined}
        surfaceClassName="prompt-template-editor-dialog"
      >
        {editorDraft ? (
          <PromptTemplateEditor
            assets={assets}
            categories={categories}
            draft={editorDraft}
            headingId="prompt-template-editor-title"
            language={language}
            onCancel={closeEditor}
            onChange={setEditorDraft}
            onSubmit={async (draft) => {
              if (editorBusyRef.current) return
              editorBusyRef.current = true
              setEditorBusy(true)
              try { await submitTemplate(draft) }
              finally { editorBusyRef.current = false; setEditorBusy(false) }
            }}
            busy={editorBusy}
            saveError={editorSaveError}
          />
        ) : null}
      </ModalSurface>
      <ModalSurface
        backdropClassName="prompt-template-apply-backdrop"
        labelledBy="prompt-template-apply-title"
        onClose={closeApply}
        open={applyTemplate !== undefined}
        surfaceClassName="prompt-template-apply-dialog"
      >
        {applyTemplate ? (
          <section className="prompt-template-library-apply">
            <header className="settings-dialog-header"><h3 id="prompt-template-apply-title">{applyTemplate.title}</h3><button type="button" className="icon-button" aria-label={copy.cancel} disabled={applyBusy} onClick={closeApply}><X size={18} aria-hidden="true" /></button></header>
            {applyTemplate.variables.map((variable) => (
              <label key={variable.key}>
                <span>
                  {variable.label}
                  {variable.required ? ` (${copy.required})` : ''}
                </span>
                <input
                  id={`prompt-template-variable-${variable.key}`}
                  readOnly={applyBusy}
                  onChange={(event) =>
                    setVariableValues((current) => ({
                      ...current,
                      [variable.key]: event.target.value,
                    }))
                  }
                  placeholder={variable.placeholder}
                  required={variable.required}
                  value={variableValues[variable.key] ?? ''}
                />
              </label>
            ))}
            {applyError ? <p role="alert">{applyError}</p> : null}
            <div className="prompt-template-apply-actions">
              <button disabled={applyBusy} onClick={closeApply} type="button">
                {copy.cancel}
              </button>
              <button disabled={applyBusy} onClick={() => {
                if (applyBusyRef.current) return
                applyBusyRef.current = true
                setApplyBusy(true)
                void applySelectedTemplate().finally(() => { applyBusyRef.current = false; setApplyBusy(false) })
              }} type="button">
                {copy.apply}
              </button>
            </div>
          </section>
        ) : null}
      </ModalSurface>
    </>
  )
}
