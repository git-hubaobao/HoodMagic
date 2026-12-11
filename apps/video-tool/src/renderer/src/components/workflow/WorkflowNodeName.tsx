import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useWorkflowNodeActions } from './workflowNodeActions'

/** Shared inline name editor; only the existing display-name field is committed. */
export function WorkflowNodeName({ nodeId, label }: { nodeId: string; label: string }) {
  const actions = useWorkflowNodeActions(nodeId)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(label)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const composing = useRef(false)
  const finished = useRef(false)
  const attemptedDraft = useRef<string | undefined>(undefined)
  const restoreFocus = useRef(false)
  const errorId = useId()
  const disabled = actions.mutationsDisabled || !actions.onRenameNode
  const chinese = actions.language === 'zh'
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus({ preventScroll: true })
      input.current?.select()
    } else if (restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus({ preventScroll: true })
    }
  }, [editing])
  const finish = (save: boolean, returnFocus = false) => {
    if (finished.current || (save && composing.current)) return
    if (save && !returnFocus && attemptedDraft.current === draft) return
    if (save) attemptedDraft.current = draft
    const name = draft.trim()
    if (save && (!name || name.length > 500)) {
      setError(chinese ? '节点名称不能为空，且不能超过 500 个字符。' : 'Node name must contain 1–500 characters.')
      return
    }
    // Lock before invoking the callback, including any synchronous blur it causes.
    finished.current = true
    if (save && !disabled && name !== label) {
      try {
        if (actions.onRenameNode?.(nodeId, name) === false) throw new Error('Rename rejected')
      } catch {
        finished.current = false
        setError(chinese ? '未能保存，请重试' : 'Could not save; please retry')
        return
      }
    }
    composing.current = false
    restoreFocus.current = returnFocus
    setError(undefined)
    if (!save) setDraft(label)
    setEditing(false)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Isolates descendant native controls from Canvas gestures.
    <span
      className="workflow-node-name nodrag nopan nowheel"
      data-editing={editing ? 'true' : 'false'}
      data-node-id={nodeId}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {editing ? (
        <input
          ref={input}
          className="workflow-node-name__input"
          data-focus-surface="content"
          value={draft}
          maxLength={500}
          aria-label={chinese ? '节点名称' : 'Node name'}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? errorId : undefined}
          title={error}
          disabled={disabled}
          onChange={(event) => {
            setError(undefined)
            setDraft(event.currentTarget.value)
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
          }}
          onBlur={() => finish(true)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault()
              finish(event.key === 'Enter', true)
            }
          }}
        />
      ) : (
        <button
          ref={trigger}
          type="button"
          className="workflow-node-name__button"
          data-focus-surface="content"
          disabled={disabled}
          title={chinese ? `${label} · 点击重命名` : `${label} · Click to rename`}
          aria-label={chinese ? `重命名节点：${label}` : `Rename node: ${label}`}
          onClick={() => {
            finished.current = false
            composing.current = false
            attemptedDraft.current = undefined
            setError(undefined)
            setDraft(label)
            setEditing(true)
          }}
        >
          <strong>{label}</strong>
        </button>
      )}
      {error ? (
        <span className="workflow-node-name__error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </span>
  )
}
