import type { FormEvent, JSX, RefObject } from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'

import { ModalSurface } from './ModalSurface'

export type SubmitTextInputDialogValueOptions = Readonly<{
  value: string
  initialValue: string
  onSubmit: (value: string) => Promise<void>
  onClose: () => void
}>

export const submitTextInputDialogValue = async ({
  value,
  initialValue,
  onSubmit,
  onClose,
}: SubmitTextInputDialogValueOptions): Promise<boolean> => {
  const trimmedValue = value.trim()
  if (!trimmedValue) return false
  if (trimmedValue !== initialValue.trim()) {
    await onSubmit(trimmedValue)
  }
  onClose()
  return true
}

export type TextInputDialogProps = Readonly<{
  open: boolean
  title: string
  label: string
  initialValue: string
  submitLabel: string
  cancelLabel: string
  closeLabel?: string
  errorMessage: string
  onSubmit: (value: string) => Promise<void>
  onClose: () => void
  openerRef?: RefObject<HTMLElement | null>
}>

export const TextInputDialog = ({
  open,
  title,
  label,
  initialValue,
  submitLabel,
  cancelLabel,
  closeLabel = cancelLabel,
  errorMessage,
  onSubmit,
  onClose,
  openerRef,
}: TextInputDialogProps): JSX.Element | null => {
  const titleId = `text-input-dialog-${useId().replaceAll(':', '')}`
  const inputId = `${titleId}-input`
  const errorId = `${titleId}-error`
  const inputRef = useRef<HTMLInputElement | null>(null)
  const submittingRef = useRef(false)
  const composingRef = useRef(false)
  const restoreInputFocusRef = useRef(false)
  const [value, setValue] = useState(initialValue)
  const [submitting, setSubmitting] = useState(false)
  const [submissionError, setSubmissionError] = useState<string>()

  useEffect(() => {
    if (!open) return
    setValue(initialValue)
    setSubmitting(false)
    setSubmissionError(undefined)
    submittingRef.current = false
    composingRef.current = false
    restoreInputFocusRef.current = false
  }, [initialValue, open])

  useLayoutEffect(() => {
    if (submitting || !restoreInputFocusRef.current) return
    restoreInputFocusRef.current = false
    inputRef.current?.focus({ preventScroll: true })
  }, [submitting])

  const requestClose = (): void => {
    if (submittingRef.current) return
    onClose()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (submittingRef.current || composingRef.current) return
    submittingRef.current = true
    setSubmissionError(undefined)
    setSubmitting(true)
    try {
      await submitTextInputDialogValue({
        value,
        initialValue,
        onSubmit,
        onClose,
      })
    } catch {
      setSubmissionError(errorMessage)
      restoreInputFocusRef.current = true
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <ModalSurface
      backdropClassName="dialog-backdrop text-input-dialog-backdrop"
      initialFocusRef={inputRef}
      labelledBy={titleId}
      onClose={requestClose}
      open={open}
      {...(openerRef ? { openerRef } : {})}
      surfaceClassName="text-input-dialog"
    >
      <form
        aria-busy={submitting ? 'true' : undefined}
        onCompositionStart={() => { composingRef.current = true }}
        onCompositionEnd={() => { composingRef.current = false }}
        onKeyDownCapture={(event) => {
          if ((event.key === 'Enter' || event.key === 'Escape') &&
              (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
        onSubmit={handleSubmit}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <button
            aria-label={closeLabel}
            className="icon-button text-input-dialog-close"
            disabled={submitting}
            onClick={requestClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
        <label className="field" htmlFor={inputId}>
          <span>{label}</span>
          <input
            aria-describedby={submissionError ? errorId : undefined}
            autoComplete="off"
            id={inputId}
            onChange={(event) => {
              setValue(event.target.value)
              setSubmissionError(undefined)
            }}
            readOnly={submitting}
            ref={inputRef}
            required
            type="text"
            value={value}
          />
        </label>
        {submissionError ? (
          <p className="text-input-dialog-error" id={errorId} role="alert">
            {submissionError}
          </p>
        ) : null}
        <footer>
          <button className="secondary-button" disabled={submitting} onClick={requestClose} type="button">
            {cancelLabel}
          </button>
          <button className="primary-button compact-primary" disabled={submitting || !value.trim()} type="submit"><span className="action-label">
            {submitLabel}
          </span></button>
        </footer>
      </form>
    </ModalSurface>
  )
}
