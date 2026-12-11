import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react'
import type { WindowFrame } from '../../../shared/windowAppearance'
import { useWindowBackdrop } from './useWindowBackdrop'

export function desktopWindowFrame(): WindowFrame | undefined {
  return (window as Window & { hoodmagic?: { windowFrame?: WindowFrame } }).hoodmagic?.windowFrame
}

type ControlsOverlay = EventTarget & { visible: boolean }

export function DesktopWindowFrame({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const frame = desktopWindowFrame()
  const overlay = (navigator as Navigator & { windowControlsOverlay?: ControlsOverlay }).windowControlsOverlay
  const [visible, setVisible] = useState(overlay?.visible ?? true)
  const [fullScreen, setFullScreen] = useState(frame?.isFullScreen() ?? false)
  const host = useRef<HTMLDivElement | null>(null)
  useWindowBackdrop(frame, host)
  useEffect(() => {
    if (!frame?.titleBarOverlay) return
    const remove = frame.onFullScreenChanged(setFullScreen)
    setFullScreen(frame.isFullScreen())
    return remove
  }, [frame])
  useEffect(() => {
    if (!frame?.titleBarOverlay || !overlay) return
    const changed = () => setVisible(overlay.visible)
    overlay.addEventListener('geometrychange', changed)
    changed()
    return () => overlay.removeEventListener('geometrychange', changed)
  }, [frame?.titleBarOverlay, overlay])
  if (!frame?.titleBarOverlay) return <>{children}</>
  return (
    <div className="desktop-window" ref={host}>
      {visible && !fullScreen ? (
        // biome-ignore lint/a11y/noAriaHiddenOnFocusable: Empty drag surface has no focusable content or controls.
        <header className="desktop-window-titlebar" aria-hidden="true" />
      ) : null}
      <div className="desktop-window-content">{children}</div>
    </div>
  )
}
