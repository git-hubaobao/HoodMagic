import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { PopoverBoundaryProvider } from '../../components/PopoverBoundaryContext'
import { CanvasMediaWindowApp } from '../canvasMediaWindow/CanvasMediaWindowApp'
import { MediaWindowApp } from '../mediaWindow/MediaWindowApp'
import { mediaWorkspace, type MediaWorkspaceLifecycle } from './MediaWorkspaceCoordinator'
import { MediaWorkspaceAppVideoControls } from './MediaWorkspaceVideoControls'
import './mediaWorkspace.css'

/** Outside the transformed Canvas; the App's theme, notifications and focus root are reused. */
export function MediaWorkspaceDialog() {
  const state = useSyncExternalStore(mediaWorkspace.subscribe, mediaWorkspace.getSnapshot, mediaWorkspace.getSnapshot)
  const titleId = useId()
  const boundaryRef = useRef<HTMLDivElement | null>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  openerRef.current = state?.opener ?? null
  const sessionId = state?.session.sessionId
  const registerLifecycle = useCallback((value: MediaWorkspaceLifecycle) =>
    sessionId ? mediaWorkspace.register(sessionId, value) : () => {}, [sessionId])
  useEffect(() => workspaceLeaveBarrier.register({
    id: 'in-app-media-workspace',
    prepare: () => mediaWorkspace.prepareLeave(),
  }), [])
  if (!state) return null
  const { session } = state
  const requestClose = () => { void mediaWorkspace.prepareLeave().catch(() => {}) }
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      backdropClassName="media-workspace-backdrop"
      surfaceClassName="media-workspace-dialog"
      openerRef={openerRef}
      onClose={requestClose}
      dismissOnBackdrop={session.mode === 'preview'}
    >
      <h2 id={titleId} className="media-workspace-dialog__accessible-title">{session.title}</h2>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: This boundary only stops background shortcuts; ModalSurface owns dialog semantics and focus. */}
      <div ref={boundaryRef} className="media-workspace-dialog__body"
        // Input, editor and player keys cannot reach the background Canvas/window shortcuts.
        onKeyDown={event => event.stopPropagation()}
        onKeyUp={event => event.stopPropagation()}
        onWheel={event => event.stopPropagation()}
      >
        <PopoverBoundaryProvider boundaryRef={boundaryRef}>
          <MediaWorkspaceAppVideoControls.Provider value>
            {state.scope === 'chat'
              ? <MediaWindowApp key={session.sessionId} api={state.api} embedded previewEditAllowed={state.previewEditAllowed} onLifecycleReady={registerLifecycle} />
              : <CanvasMediaWindowApp key={session.sessionId} api={state.api} embedded previewEditAllowed={state.previewEditAllowed} onLifecycleReady={registerLifecycle} />}
          </MediaWorkspaceAppVideoControls.Provider>
        </PopoverBoundaryProvider>
      </div>
    </ModalSurface>
  )
}
