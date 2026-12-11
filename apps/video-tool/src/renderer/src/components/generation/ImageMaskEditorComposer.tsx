import type { JSX, ReactNode, RefObject } from 'react'
import type { ImageMaskEditorCopy } from './imageMaskEditorContracts'
import { type ComposerChoice, ComposerPrompt, MediaComposer } from './MediaComposer'

type ImageMaskEditorComposerProps = Readonly<{
  copy: ImageMaskEditorCopy
  error: string | undefined
  modelChoice?: ComposerChoice | undefined
  onSaveDraft?: (() => void) | undefined
  onSubmit: () => void
  parameterControls: ReactNode
  prompt: string
  promptId: string
  promptRef: RefObject<HTMLTextAreaElement | null>
  savingDraft: boolean
  saveDisabled: boolean
  submitDisabled: boolean
  submitDisabledReason: string | undefined
  submitting: boolean
  updatePrompt: (value: string) => void
  clearError: () => void
}>

/** Presentation only. Each Chat/Canvas editor retains its own draft and submission callbacks. */
export function ImageMaskEditorComposer({
  copy,
  error,
  modelChoice,
  onSaveDraft,
  onSubmit,
  parameterControls,
  prompt,
  promptId,
  promptRef,
  savingDraft,
  saveDisabled,
  submitDisabled,
  submitDisabledReason,
  submitting,
  updatePrompt,
  clearError,
}: ImageMaskEditorComposerProps): JSX.Element {
  const reasonId = `${promptId}-submit-reason`
  return (
    <div className="image-mask-editor__prompt-dock" data-image-edit-composer>
      <MediaComposer
        variant="canvas"
        {...(modelChoice ? { model: { ...modelChoice, disabled: submitting || Boolean(modelChoice.disabled) } } : {})}
        prompt={
          <div className="image-mask-editor__prompt-field">
            <label htmlFor={promptId}>{copy.promptLabel}</label>
            <ComposerPrompt
              disabled={submitting}
              id={promptId}
              ref={promptRef}
              onChange={(event) => {
                updatePrompt(event.target.value)
                clearError()
              }}
              placeholder={copy.promptPlaceholder}
              rows={2}
              value={prompt}
            />
            {submitting ? (
              <output className="image-mask-editor__status">{copy.submitInBackground ?? copy.submitting}</output>
            ) : null}
            {error ? (
              <p className="image-mask-editor__error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        }
        parameters={
          parameterControls ? (
            <fieldset className="image-mask-editor__parameter-controls" disabled={submitting}>
              {parameterControls}
            </fieldset>
          ) : null
        }
        submit={
          <div className="image-mask-editor__submit-actions">
            {onSaveDraft ? (
              <button
                className="image-mask-editor__save"
                type="button"
                disabled={submitting || saveDisabled}
                onClick={onSaveDraft}
              >
                <span>
                  {savingDraft && submitting ? (copy.savingDraft ?? copy.submitting) : (copy.saveDraft ?? '保存草稿')}
                </span>
              </button>
            ) : null}
            {/* The help remains keyboard reachable even when the generation button is disabled. */}
            <span
              className="image-mask-editor__submit-help"
              tabIndex={submitDisabled && submitDisabledReason ? 0 : undefined}
              aria-describedby={submitDisabled && submitDisabledReason ? reasonId : undefined}
              title={submitDisabledReason}
            >
              <button
                className="image-mask-editor__generate"
                type="button"
                disabled={submitting || submitDisabled}
                aria-busy={submitting && !savingDraft}
                aria-describedby={submitDisabledReason ? reasonId : undefined}
                onClick={onSubmit}
              >
                <span>{submitting && !savingDraft ? copy.submitting : copy.submit}</span>
              </button>
              {submitDisabledReason ? (
                <span className="sr-only" id={reasonId}>
                  {submitDisabledReason}
                </span>
              ) : null}
            </span>
          </div>
        }
      />
    </div>
  )
}
