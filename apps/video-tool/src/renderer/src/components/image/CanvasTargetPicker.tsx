import type { InterfaceLanguage, WorkspaceItem } from '@hoodmagic/storage'
import { type JSX, useEffect, useId, useRef, useState } from 'react'
import { getCopy } from '../../i18n'
import { ModalSurface } from '../ModalSurface'
import { X } from 'lucide-react'

export type CanvasTargetPickerProps = Readonly<{
  language: InterfaceLanguage
  open: boolean
  workspaceItems: readonly WorkspaceItem[]
  busy: boolean
  onCancel: () => void
  onConfirm: (canvasItemId: string) => Promise<void>
  onCreate?: () => Promise<void>
}>

export const eligibleCanvasTargets = (
  workspaceItems: readonly WorkspaceItem[],
): readonly Extract<WorkspaceItem, { kind: 'canvas' }>[] =>
  workspaceItems.filter((item): item is Extract<WorkspaceItem, { kind: 'canvas' }> => item.kind === 'canvas')

/** Legacy-only compatibility. The real App uses features/canvasTransfer for all three media. */
export function CanvasTargetPicker({
  language,
  open,
  workspaceItems,
  busy,
  onCancel,
  onConfirm,
  onCreate,
}: CanvasTargetPickerProps): JSX.Element | null {
  const [selectedId, setSelectedId] = useState<string>()
  const confirmingRef = useRef(false)
  const titleId = useId()
  const targets = eligibleCanvasTargets(workspaceItems)
  const copy = getCopy(language)

  useEffect(() => {
    if (open) setSelectedId(undefined)
  }, [open])

  if (!open) return null

  const confirm = async (): Promise<void> => {
    if (!selectedId || busy || confirmingRef.current) return
    confirmingRef.current = true
    try {
      await onConfirm(selectedId)
    } finally {
      confirmingRef.current = false
    }
  }

  return (
    <ModalSurface
      open={open}
      labelledBy={titleId}
      backdropClassName="modal-backdrop"
      surfaceClassName="modal-surface canvas-target-picker"
      onClose={() => {
        if (!busy) onCancel()
      }}
    >
      <header className="settings-dialog-header"><h2 id={titleId}>{copy.canvasTargetPicker.title}</h2><button className="icon-button" type="button" aria-label={copy.common.close} disabled={busy} onClick={onCancel}><X size={18} aria-hidden="true" /></button></header>
      {targets.length === 0 ? (
        <p>{copy.canvasTargetPicker.empty}</p>
      ) : (
        <fieldset disabled={busy}>
          <legend>{copy.canvasTargetPicker.target}</legend>
          {targets.map((item) => (
            <label key={item.id}>
              <input
                checked={selectedId === item.id}
                name="canvas-target"
                onChange={() => setSelectedId(item.id)}
                type="radio"
                value={item.id}
              />
              <span>{item.title}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="modal-actions">
        <button disabled={busy} onClick={onCancel} type="button">
          {copy.common.cancel}
        </button>
        {targets.length > 0 ? (
          <button disabled={busy || !selectedId} onClick={() => void confirm()} type="button">
            {busy ? copy.canvasTargetPicker.busy : copy.common.confirm}
          </button>
        ) : onCreate ? (
          <button
            disabled={busy}
            onClick={() => {
              if (busy || confirmingRef.current) return
              confirmingRef.current = true
              void onCreate().finally(() => {
                confirmingRef.current = false
              })
            }}
            type="button"
          >
            {busy ? copy.canvasTargetPicker.busy : language === 'zh' ? '新建画板并添加' : 'Create Canvas and add'}
          </button>
        ) : null}
      </div>
    </ModalSurface>
  )
}
