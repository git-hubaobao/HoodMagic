import { type RefObject, useEffect, useState } from 'react'

export type TextCandidateMode = 'insert' | 'replace'

export type TextDocumentEditorState = Readonly<{ available: boolean; hasSelection: boolean }>

export type CanvasNodeComposerClose = (options?: Readonly<{ restoreFocus?: boolean }>) => void

export type CanvasNodeComposerStageRef = Readonly<{ current: HTMLDivElement | null }>

export const applyTextCandidateToEditor = (nodeId: string, candidate: string, mode: TextCandidateMode): boolean => {
  const editor = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-text-document-node-id]')].find(
    (element) => element.dataset.textDocumentNodeId === nodeId,
  )
  if (!editor) return false
  const start = editor.selectionStart
  const end = editor.selectionEnd
  if (mode === 'replace' && start === end) return false
  const next =
    mode === 'replace'
      ? `${editor.value.slice(0, start)}${candidate}${editor.value.slice(end)}`
      : `${editor.value.slice(0, start)}${candidate}${editor.value.slice(start)}`
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  if (!setter) return false
  setter.call(editor, next)
  editor.dispatchEvent(new Event('input', { bubbles: true }))
  editor.dispatchEvent(new Event('change', { bubbles: true }))
  const caret = start + candidate.length
  editor.setSelectionRange(caret, caret)
  editor.focus({ preventScroll: true })
  return true
}

const readTextDocumentEditorState = (nodeId: string): TextDocumentEditorState => {
  if (typeof document === 'undefined') return { available: false, hasSelection: false }
  const editor = [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-text-document-node-id]')].find(
    (element) => element.dataset.textDocumentNodeId === nodeId,
  )
  return {
    available: editor !== undefined,
    hasSelection: editor !== undefined && editor.selectionStart !== editor.selectionEnd,
  }
}

export const useTextDocumentEditorState = (nodeId: string): TextDocumentEditorState => {
  const [state, setState] = useState<TextDocumentEditorState>(() => readTextDocumentEditorState(nodeId))
  useEffect(() => {
    const sync = (): void => setState(readTextDocumentEditorState(nodeId))
    sync()
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
    document.addEventListener('selectionchange', sync)
    return () => {
      document.removeEventListener('focusin', sync)
      document.removeEventListener('focusout', sync)
      document.removeEventListener('selectionchange', sync)
    }
  }, [nodeId])
  return state
}

const resolveFlowNodeElement = (stage: HTMLElement, nodeId: string): HTMLElement | undefined =>
  [...stage.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')].find(
    (candidate) => candidate.dataset.id === nodeId,
  )

const pointerEventTargetsCanvasComposerPortal = (event: PointerEvent): boolean =>
  event.composedPath().some((entry) => entry instanceof HTMLElement && entry.dataset.canvasComposerPortal === 'true')

export const useCanvasNodeComposerInteraction = ({
  composerRef,
  focusPrimaryControl,
  nodeId,
  nodeTopToolsRef,
  onClose,
  promptRef,
  stageRef,
}: Readonly<{
  composerRef: RefObject<HTMLElement | null>
  focusPrimaryControl: boolean
  nodeId: string
  nodeTopToolsRef: RefObject<HTMLElement | null>
  onClose: CanvasNodeComposerClose
  promptRef: RefObject<HTMLElement | null>
  stageRef: CanvasNodeComposerStageRef
}>): void => {
  useEffect(() => {
    if (!focusPrimaryControl) return
    const frame = window.requestAnimationFrame(() =>
      (
        promptRef.current ?? composerRef.current?.querySelector<HTMLElement>('textarea, [contenteditable=true]')
      )?.focus(),
    )
    return () => window.cancelAnimationFrame(frame)
  }, [focusPrimaryControl, promptRef, composerRef])

  useEffect(() => {
    // A single click intentionally leaves focus on the node so its text can still be selected.
    // Let that node dismiss its composer after child controls have had a chance to consume Escape.
    const closeFromOwningNode = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      const target = event.target
      if (!(target instanceof HTMLElement) || composerRef.current?.contains(target)) return
      const stage = stageRef.current
      if (stage?.dataset.nodePicking === 'true') return
      const nodeElement = stage ? resolveFlowNodeElement(stage, nodeId) : undefined
      if (!nodeElement?.contains(target) && !nodeTopToolsRef.current?.contains(target)) return
      if (target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')) return
      const nestedLayer = [
        ...document.querySelectorAll<HTMLElement>(
          'dialog[open], [role="dialog"], [aria-modal="true"], [data-canvas-composer-portal="true"], [role="menu"], [role="listbox"]',
        ),
      ].some((layer) => layer.getClientRects().length > 0 && getComputedStyle(layer).visibility !== 'hidden')
      if (nestedLayer) return
      event.preventDefault()
      event.stopPropagation()
      onClose({ restoreFocus: false })
    }
    document.addEventListener('keydown', closeFromOwningNode)
    return () => document.removeEventListener('keydown', closeFromOwningNode)
  }, [composerRef, nodeId, nodeTopToolsRef, onClose, stageRef])

  useEffect(() => {
    const closeWhenClickingOutside = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      const stage = stageRef.current
      if (stage?.dataset.nodePicking === 'true') return
      const nodeElement = stage ? resolveFlowNodeElement(stage, nodeId) : undefined
      if (
        pointerEventTargetsCanvasComposerPortal(event) ||
        composerRef.current?.contains(target) ||
        nodeTopToolsRef.current?.contains(target) ||
        nodeElement?.contains(target)
      )
        return
      onClose({ restoreFocus: false })
    }
    window.addEventListener('pointerdown', closeWhenClickingOutside, true)
    return () => window.removeEventListener('pointerdown', closeWhenClickingOutside, true)
  }, [composerRef, nodeId, nodeTopToolsRef, onClose, stageRef])
}

