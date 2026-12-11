import {
  type ChangeEvent,
  type FocusEvent,
  type JSX,
  type KeyboardEvent,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

export const CANVAS_GROUP_NAME_MAX_LENGTH = 60

export type CanvasGroupNameRenameHandler = (groupId: string, name: string) => boolean | Promise<boolean>

export type CanvasGroupNameValidation = Readonly<{ ok: true; value: string }> | Readonly<{ message: string; ok: false }>

export const validateCanvasGroupName = (value: string): CanvasGroupNameValidation => {
  const normalized = value.trim()
  if (!normalized) return { message: '编组名称不能为空。', ok: false }
  const hasControlCharacter = [...normalized].some((character) => {
    const code = character.charCodeAt(0)
    return code <= 31 || (code >= 127 && code <= 159)
  })
  if (hasControlCharacter) return { message: '编组名称不能包含控制字符。', ok: false }
  if (normalized.length > CANVAS_GROUP_NAME_MAX_LENGTH)
    return { message: `编组名称不能超过 ${CANVAS_GROUP_NAME_MAX_LENGTH} 个字符。`, ok: false }
  return { ok: true, value: normalized }
}

type CanvasGroupNameEditorProps = Readonly<{
  groupId: string
  mutationsDisabled: boolean
  name: string
  onRenameGroup?: CanvasGroupNameRenameHandler
  onSelectGroup: () => void
  selected: boolean
}>

export const CanvasGroupNameEditor = ({
  groupId,
  mutationsDisabled,
  name,
  onRenameGroup,
  onSelectGroup,
  selected,
}: CanvasGroupNameEditorProps): JSX.Element => {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const committingRef = useRef(false)
  const composingRef = useRef(false)
  const sessionRef = useRef(0)
  const attemptedDraftRef = useRef<string | undefined>(undefined)
  const restoreFocusRef = useRef(false)
  const errorId = useId()
  const canRename = !mutationsDisabled && Boolean(onRenameGroup)

  useLayoutEffect(() => {
    if (editing) {
      inputRef.current?.focus({ preventScroll: true })
      inputRef.current?.select()
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      triggerRef.current?.focus({ preventScroll: true })
    }
  }, [editing])

  const stopPointerPropagation = (event: SyntheticEvent): void => {
    event.stopPropagation()
  }

  const beginEditing = useCallback((): void => {
    if (!canRename) return
    ++sessionRef.current
    committingRef.current = false
    composingRef.current = false
    attemptedDraftRef.current = undefined
    setDraft(name)
    setSaving(false)
    setError(undefined)
    setEditing(true)
  }, [canRename, name])

  const cancelEditing = useCallback(
    (restoreFocus = false): void => {
      ++sessionRef.current
      committingRef.current = false
      composingRef.current = false
      restoreFocusRef.current = restoreFocus
      setDraft(name)
      setSaving(false)
      setError(undefined)
      setEditing(false)
    },
    [name],
  )

  useEffect(() => {
    if (!canRename && editing) cancelEditing()
  }, [canRename, cancelEditing, editing])

  const commitEditing = useCallback(
    (restoreFocus = false): void => {
      if (committingRef.current || composingRef.current) return
      // A blur after a rejected Enter must not repeat the same mutation.
      if (!restoreFocus && attemptedDraftRef.current === draft) return
      attemptedDraftRef.current = draft
      const validation = validateCanvasGroupName(draft)
      if (!validation.ok) {
        setError(validation.message)
        return
      }
      if (validation.value === name) {
        cancelEditing(restoreFocus)
        return
      }
      if (!onRenameGroup || mutationsDisabled) return

      committingRef.current = true
      setSaving(true)
      const session = sessionRef.current
      void Promise.resolve()
        .then(() => onRenameGroup(groupId, validation.value))
        .then((accepted) => {
          if (session !== sessionRef.current) return
          if (accepted === false) {
            setError('无法保存编组名称。')
            return
          }
          restoreFocusRef.current = restoreFocus && document.activeElement === inputRef.current
          setError(undefined)
          setEditing(false)
        })
        .catch(() => {
          if (session === sessionRef.current) setError('无法保存编组名称。')
        })
        .finally(() => {
          if (session === sessionRef.current) {
            committingRef.current = false
            setSaving(false)
          }
        })
    },
    [cancelEditing, draft, groupId, mutationsDisabled, name, onRenameGroup],
  )

  const onLabelKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'F2') return
    event.preventDefault()
    event.stopPropagation()
    beginEditing()
  }

  const onInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setDraft(event.currentTarget.value)
    setError(undefined)
  }

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation()
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      commitEditing(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancelEditing(true)
    }
  }

  const onInputBlur = (event: FocusEvent<HTMLInputElement>): void => {
    event.stopPropagation()
    commitEditing()
  }

  return (
    <div
      className="canvas-group-frame__name-shell nodrag nopan nowheel"
      data-editing={editing ? 'true' : 'false'}
      data-group-id={groupId}
      data-selected={selected ? 'true' : 'false'}
      onPointerCancel={stopPointerPropagation}
      onPointerDown={stopPointerPropagation}
      onPointerMove={stopPointerPropagation}
      onPointerUp={stopPointerPropagation}
    >
      {editing ? (
        <input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? 'true' : undefined}
          aria-busy={saving || undefined}
          aria-label="编组名称"
          className="canvas-group-frame__name-input nodrag nopan nowheel"
          data-group-id={groupId}
          data-focus-surface="content"
          onBlur={onInputBlur}
          onChange={onInputChange}
          onCompositionStart={() => {
            composingRef.current = true
          }}
          onCompositionEnd={() => {
            composingRef.current = false
          }}
          onClick={stopPointerPropagation}
          onDoubleClick={stopPointerPropagation}
          onKeyDown={onInputKeyDown}
          onPointerCancel={stopPointerPropagation}
          onPointerDown={stopPointerPropagation}
          onPointerMove={stopPointerPropagation}
          onPointerUp={stopPointerPropagation}
          ref={inputRef}
          readOnly={saving}
          title={error}
          value={draft}
        />
      ) : (
        <button
          aria-label={`${canRename ? '重命名编组' : '选择编组'}：${name}`}
          className="canvas-group-frame__name"
          data-focus-surface="content"
          onClick={(event) => {
            event.stopPropagation()
            if (canRename) beginEditing()
            else onSelectGroup()
          }}
          onKeyDown={onLabelKeyDown}
          ref={triggerRef}
          title={canRename ? `重命名编组：${name}` : name}
          type="button"
        >
          <span>{name}</span>
        </button>
      )}
      {error ? (
        <span className="canvas-group-frame__name-error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
