import { RefreshCw } from 'lucide-react'
import type { JSX } from 'react'

import { getCopy } from '../../../i18n'

export const CanvasSurfaceConflictBanner = ({
  language,
  onReload,
  visible,
  busy = false,
}: Readonly<{
  language: Parameters<typeof getCopy>[0]
  onReload: () => Promise<void>
  visible: boolean
  busy?: boolean
}>): JSX.Element | null => {
  if (!visible) return null
  const { canvas } = getCopy(language)
  return (
    <div className="canvas-conflict-banner" role="alert">
      <div>
        <strong>{canvas.conflictTitle}</strong>
        <span>{canvas.conflictBody}</span>
      </div>
      <button onClick={() => void onReload()} type="button" disabled={busy} aria-busy={busy}>
        <RefreshCw aria-hidden="true" size={14} />
        <span>{busy ? canvas.reloading : canvas.reload}</span>
      </button>
    </div>
  )
}
