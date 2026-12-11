import { Check, LoaderCircle } from 'lucide-react'
import './version-adoption-button.css'

export function VersionAdoptionButton({ language, adopted = false, disabled = false, pending = false, onClick }: Readonly<{
  language: 'zh' | 'en'
  adopted?: boolean
  disabled?: boolean
  pending?: boolean
  onClick(): void
}>) {
  const label = language === 'zh' ? adopted ? '已采用' : '采用' : adopted ? 'Adopted' : 'Adopt'
  return (
    <button
      type="button"
      className="primary-button generation-version-adoption"
      aria-pressed={adopted}
      aria-busy={pending || undefined}
      disabled={disabled || adopted || pending}
      onClick={onClick}
    >
      <span className="action-label">
        {pending ? <LoaderCircle aria-hidden="true" size={13} className="generation-version-adoption__pending" />
          : adopted ? <Check aria-hidden="true" size={13} /> : null}
        <span>{label}</span>
      </span>
    </button>
  )
}
