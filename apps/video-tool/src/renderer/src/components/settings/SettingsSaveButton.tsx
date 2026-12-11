import { CircleAlert, LoaderCircle, Save } from 'lucide-react'
import type { JSX } from 'react'

export type SettingsSaveState = 'idle' | 'saving' | 'error'

type SettingsSaveButtonProps = {
  busy?: boolean
  label: string
  onClick: () => void
  saveState: SettingsSaveState
}

export function SettingsSaveButton({ busy = false, label, onClick, saveState }: SettingsSaveButtonProps): JSX.Element {
  const Icon =
    saveState === 'saving'
      ? LoaderCircle
      : saveState === 'error'
          ? CircleAlert
          : Save

  return (
    <div className="settings-save-button-slot">
      <button
        aria-busy={saveState === 'saving'}
        className={`primary-button compact-primary settings-save-button save-button-${saveState}`}
        disabled={busy || saveState === 'saving'}
        onClick={onClick}
        type="button"
      >
        <Icon size={15} />
        <span className="action-label">{label}</span>
      </button>
    </div>
  )
}
