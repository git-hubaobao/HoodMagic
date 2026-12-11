import { Bookmark } from 'lucide-react'
import { type RefObject, useRef, useState } from 'react'
import { getPromptMentionSerializedSelection, serializePromptMentionEditor, setPromptMentionSerializedCaret } from '../../components/workflow/promptMentionEditorDom'
import type { PromptTemplateOpenRequest } from '../../views/promptTemplateLibraryOperations'
import type { CapturedTemplateTextTarget, TemplateTextSelection } from './TemplateTextTarget'
import { templateCopy, templateError } from './templateUi'

/** This button owns no draft lifecycle: the captured controller belongs to the actual editor. */
export function TemplateTextButton({ target, label, language, inputRef, richEditorRef, onOpen, disabled = false, selection, variant = 'default', displayText }: Readonly<{
  target: { capture(label: string, selection?: TemplateTextSelection): CapturedTemplateTextTarget }; label: string; language: 'zh' | 'en'
  inputRef?: RefObject<HTMLTextAreaElement | null>; richEditorRef?: RefObject<HTMLDivElement | null>; selection?(): TemplateTextSelection | undefined
  onOpen?: ((request: PromptTemplateOpenRequest) => void) | undefined; disabled?: boolean; variant?: 'default' | 'canvas'; displayText?: string
}>) {
  const trigger = useRef<HTMLButtonElement>(null), [error, setError] = useState(''), c = templateCopy(language)
  const remembered = useRef<TemplateTextSelection | undefined>(undefined)
  const pendingReturn = useRef<(() => void) | undefined>(undefined)
  const readSelection = () => selection?.() ?? (inputRef?.current ? { start: inputRef.current.selectionStart, end: inputRef.current.selectionEnd } : richEditorRef?.current ? getPromptMentionSerializedSelection(richEditorRef.current) : undefined)
  if (!onOpen) return null
  const open = () => {
    try {
      const selected = readSelection() ?? remembered.current
      const captured = target.capture(label, selected)
      const opener = trigger.current
      // Return through the stable trigger: rich editor DOM can be replaced or reused by another
      // node while the modal is open. Only this owner-checked callback may focus the live editor.
      opener?.focus({ preventScroll: true })
      const restore: RefObject<HTMLElement | null> = { current: opener }
      let expected = captured, expectedText = captured.originalText, range = captured.selection
      const returnToEditor = () => requestAnimationFrame(() => requestAnimationFrame(() => {
        if (pendingReturn.current !== returnToEditor || !opener?.isConnected || trigger.current !== opener || document.querySelector('.modal-surface-backdrop[data-modal-top="true"]')) return
        pendingReturn.current = undefined
        try {
          const current = target.capture(label)
          if (JSON.stringify(current.owner) !== JSON.stringify(captured.owner) || current.revision !== expected.revision || current.originalText !== expectedText) return
        } catch { return }
        const currentInput = inputRef?.current, currentRichEditor = richEditorRef?.current
        if (currentInput?.isConnected && currentInput.value === expectedText) {
          currentInput.focus({ preventScroll: true }); currentInput.setSelectionRange(range.start, range.end)
        } else if (currentRichEditor?.isConnected && serializePromptMentionEditor(currentRichEditor) === expectedText) {
          currentRichEditor.focus({ preventScroll: true })
          setPromptMentionSerializedCaret(currentRichEditor, range.start)
          const selection = window.getSelection(), restoredRange = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined
          if (range.end !== range.start && restoredRange && selection) {
            setPromptMentionSerializedCaret(currentRichEditor, range.end)
            const end = selection.getRangeAt(0)
            restoredRange.setEnd(end.endContainer, end.endOffset)
            selection.removeAllRanges(); selection.addRange(restoredRange)
          }
        }
      }))
      pendingReturn.current = returnToEditor
      onOpen({ openerRef: restore, target: Object.freeze({ ...captured, apply(text: string, mode: 'insert' | 'replace') {
        captured.apply(text, mode)
        expectedText = mode === 'replace' ? text : captured.originalText.slice(0, captured.selection.start) + text + captured.originalText.slice(captured.selection.end)
        const caret = mode === 'replace' ? text.length : captured.selection.start + text.length
        expected = target.capture(label)
        range = { start: caret, end: caret }
        returnToEditor()
      } }) })
      setError('')
    } catch (failure) { setError(templateError(failure, language)) }
  }
  return <><button ref={trigger} type="button" className={`ghost-button template-text-trigger${variant === 'canvas' ? ' template-text-trigger--canvas' : ''}`} aria-haspopup="dialog" disabled={disabled} aria-label={`${c.prompts} · ${label}`} title={displayText ?? c.prompts} onFocus={() => pendingReturn.current?.()} onPointerDown={() => { remembered.current = readSelection() }} onClick={open}><Bookmark size={14} aria-hidden="true" /><span>{displayText ?? c.prompts}</span></button>{error ? <span role="alert" className="template-help">{error}</span> : null}</>
}
