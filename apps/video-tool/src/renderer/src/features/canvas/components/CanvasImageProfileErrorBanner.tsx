import type { JSX } from 'react'

export const CanvasImageProfileErrorBanner = ({
  message,
  visible,
}: Readonly<{ message: string | undefined; visible: boolean }>): JSX.Element | null =>
  visible && message ? (
    <div className="canvas-conflict-banner canvas-image-profile-error" role="alert">
      <span>{message}</span>
    </div>
  ) : null
