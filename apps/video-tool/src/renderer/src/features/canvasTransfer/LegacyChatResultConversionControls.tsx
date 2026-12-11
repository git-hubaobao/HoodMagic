import type { ReactNode, SyntheticEvent } from 'react'
import { ActionMenu } from '../../components/ActionMenu'
import { legacyCanvasConversionError } from '../../i18n/features/legacyCanvasConversion'
import { useLegacyChatResultConversion } from './useLegacyChatResultConversion'
import './legacyChatResultConversion.css'

const stop = (event: SyntheticEvent) => event.stopPropagation()

export function LegacyChatResultConversionMenu({
  nodeId,
  disabled = false,
}: Readonly<{ nodeId: string; disabled?: boolean }>) {
  const conversion = useLegacyChatResultConversion(nodeId, disabled)
  if (!conversion.menuItem) return null
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Isolates descendant menu controls from Canvas gestures.
    <span
      className="legacy-chat-conversion-menu nodrag nopan nowheel"
      data-legacy-conversion-node-id={nodeId}
      onClick={stop}
      onPointerDown={stop}
      onDoubleClick={stop}
      onKeyDown={stop}
    >
      <ActionMenu iconOnly label={conversion.copy.menu} items={[conversion.menuItem]} />
    </span>
  )
}

/** A right-click command and the node menu share this node-local feedback/recovery. */
export function LegacyChatResultConversionFeedback({
  nodeId,
  disabled = false,
  idleContent = null,
}: Readonly<{
  nodeId: string
  disabled?: boolean
  idleContent?: ReactNode
}>) {
  const { current, pending, busy, blocked, activate, language, copy } = useLegacyChatResultConversion(nodeId, disabled)
  if (current.status === 'idle') return idleContent
  const error = current.status === 'failed' || current.status === 'uncertain'
  const text = busy
    ? current.status === 'recovering'
      ? copy.recovering
      : copy.converting
    : current.status === 'published'
      ? copy.published
      : current.error
        ? legacyCanvasConversionError(current.error, language)
        : copy.uncertain
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Keeps recovery controls separate from Canvas gestures.
    <span
      className="legacy-chat-conversion-feedback nodrag nopan nowheel"
      data-legacy-conversion-status={current.status}
      data-legacy-conversion-node-id={nodeId}
      onClick={stop}
      onPointerDown={stop}
      onKeyDown={stop}
    >
      <span role={error ? 'alert' : 'status'}>{text}</span>
      {pending ? (
        <button type="button" className="secondary-button" disabled={disabled || busy || blocked} onClick={activate}>
          {current.error?.retryable === false ? copy.check : copy.recover}
        </button>
      ) : null}
    </span>
  )
}
