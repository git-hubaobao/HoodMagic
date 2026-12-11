import type { VideoToolApi } from '../../../../shared/video'
import type { ChatMediaWindowApi, ChatMediaWindowSession, OpenChatMediaWindowRequest } from '../../../../shared/ipc/chatMediaWindow'
import type { CanvasMediaWindowApi, CanvasMediaWindowSession, OpenCanvasMediaWindowRequest } from '../../../../shared/ipc/canvasMediaWindow'

/** UI adapters bind an explicit Main session, not the identity of a native child window. */
export type ScopedMediaApi<T> = {
  [K in keyof T]: K extends 'onSessionChanged' | 'onPlaybackChanged'
    ? T[K]
    : T[K] extends (...args: infer A) => infer R
      ? (sessionId: string, ...args: A) => R
      : never
}
export type MediaWorkspaceDesktopApi = VideoToolApi & {
  chatMediaSessions?: ScopedMediaApi<ChatMediaWindowApi>
  canvasMediaSessions?: ScopedMediaApi<CanvasMediaWindowApi>
}
export type MediaWorkspaceLifecycle = { prepareLeave(): Promise<void> }
/** Renderer presentation only; never part of a Main request or saved draft. */
export type MediaWorkspacePresentation = Readonly<{ previewEditAllowed?: boolean }>
export type MediaWorkspaceState =
  | { scope: 'chat'; session: ChatMediaWindowSession; api: ChatMediaWindowApi; opener: HTMLElement | null; previewEditAllowed: boolean }
  | { scope: 'canvas'; session: CanvasMediaWindowSession; api: CanvasMediaWindowApi; opener: HTMLElement | null; previewEditAllowed: boolean }

// DOM ownership stays in this renderer; the request sent through Preload keeps
// exactly its public identity fields. The coordinator consumes the final object.
const requestOpeners = new WeakMap<object, { opener: HTMLElement | null; previewEditAllowed: boolean }>()
export function registerMediaWorkspaceOpener(
  intent: OpenChatMediaWindowRequest | OpenCanvasMediaWindowRequest,
  opener: HTMLElement | null,
  presentation: MediaWorkspacePresentation = {},
): () => void {
  requestOpeners.set(intent, { opener, previewEditAllowed: presentation.previewEditAllowed !== false })
  return () => { requestOpeners.delete(intent) }
}

function sourceKey(scope: 'chat' | 'canvas', value: OpenChatMediaWindowRequest | OpenCanvasMediaWindowRequest | ChatMediaWindowSession | CanvasMediaWindowSession): string {
  if (scope === 'canvas') {
    const canvas = value as OpenCanvasMediaWindowRequest
    return JSON.stringify([scope, canvas.workspaceItemId, canvas.workflowId, canvas.nodeId, canvas.source, canvas.target])
  }
  return JSON.stringify([scope, value.workspaceItemId, value.source])
}

function bindSession<T extends ChatMediaWindowApi | CanvasMediaWindowApi>(
  scoped: ScopedMediaApi<T>,
  sessionId: string,
  onSession: (session: ChatMediaWindowSession | CanvasMediaWindowSession) => void,
  onClosed: () => void,
): T {
  const bound: Record<string, unknown> = {}
  // Only the scoped namespace supplied by Preload is bound. No general IPC invoke
  // or other surface's business submission interface is made available to editors.
  for (const [name, method] of Object.entries(scoped)) {
    if (typeof method !== 'function') continue
    const call = method as (...args: unknown[]) => unknown
    if (name === 'onSessionChanged') {
      bound[name] = (callback: (session: ChatMediaWindowSession | CanvasMediaWindowSession) => void) =>
        call((session: ChatMediaWindowSession | CanvasMediaWindowSession) => {
          if (session.sessionId !== sessionId) return
          onSession(session)
          callback(session)
        })
    } else if (name === 'onPlaybackChanged') bound[name] = method
    else if (name === 'close') {
      bound[name] = async () => {
        await call(sessionId)
        onClosed()
      }
    } else if (name === 'setMode' || name === 'readSession' || name === 'saveDraft') {
      bound[name] = async (...args: unknown[]) => {
        const session = await call(sessionId, ...args) as ChatMediaWindowSession | CanvasMediaWindowSession
        onSession(session)
        return session
      }
    } else bound[name] = (...args: unknown[]) => call(sessionId, ...args)
  }
  return bound as T
}

/** One visible workspace; Chat and Canvas retain different bound business APIs. */
export class MediaWorkspaceCoordinator {
  private state: MediaWorkspaceState | undefined
  private key: string | undefined
  private lifecycle: MediaWorkspaceLifecycle | undefined
  private listeners = new Set<() => void>()
  private tail: Promise<unknown> = Promise.resolve()
  private cancelFocusReturn: (() => void) | undefined
  getSnapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private publish() { for (const listener of this.listeners) listener() }
  register(sessionId: string, lifecycle: MediaWorkspaceLifecycle) {
    if (this.state?.session.sessionId === sessionId) this.lifecycle = lifecycle
    return () => { if (this.lifecycle === lifecycle) this.lifecycle = undefined }
  }
  prepareLeave = async () => {
    if (!this.state) return
    if (!this.lifecycle) throw Error('The media workspace is still loading.')
    await this.lifecycle.prepareLeave()
  }
  private update = (scope: 'chat' | 'canvas', session: ChatMediaWindowSession | CanvasMediaWindowSession) => {
    const current = this.state
    if (!current || current.scope !== scope || current.session.sessionId !== session.sessionId) return
    // The mounted scope and pinned source never change through a late receipt.
    if (sourceKey(scope, session) !== this.key) return
    this.state = { ...current, session } as MediaWorkspaceState
    this.publish()
  }
  private closed = (scope: 'chat' | 'canvas', sessionId: string) => {
    if (this.state?.scope !== scope || this.state.session.sessionId !== sessionId) return
    const opener = this.state.opener
    this.state = undefined
    this.key = undefined
    this.lifecycle = undefined
    this.publish()
    const view = opener?.ownerDocument.defaultView
    if (!opener || !view) return
    // A disabled async opener leaves body focused when ModalSurface mounts.
    // Return only after its unmount unlocks the background and its own pending
    // focus return has finished; never focus an inert or retired entry.
    let frame = view.requestAnimationFrame(() => {
      frame = view.requestAnimationFrame(() => {
        this.cancelFocusReturn = undefined
        if (this.state || !opener.isConnected || opener.closest('[inert]') || opener.matches(':disabled')
          || opener.ownerDocument.querySelector('.media-workspace-dialog')) return
        opener.focus({ preventScroll: true })
      })
    })
    this.cancelFocusReturn = () => { view.cancelAnimationFrame(frame) }
  }
  open(
    desktop: MediaWorkspaceDesktopApi,
    scope: 'chat' | 'canvas',
    intent: OpenChatMediaWindowRequest | OpenCanvasMediaWindowRequest,
  ): Promise<{ sessionId: string }> {
    this.cancelFocusReturn?.()
    this.cancelFocusReturn = undefined
    const registered = requestOpeners.get(intent)
    const previewEditAllowed = intent.initialMode !== 'preview' || registered?.previewEditAllowed !== false
    const opener = registered ? registered.opener :
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null
    requestOpeners.delete(intent)
    const operation = this.tail.catch(() => {}).then(async () => {
      const nextKey = sourceKey(scope, intent)
      const current = this.state
      // An extension preview cannot silently replace a working editor. Its
      // existing lifecycle decides whether to save, discard or cancel leaving.
      if (current && this.key === nextKey &&
        !(intent.initialMode === 'preview' && !previewEditAllowed && current.session.mode === 'edit')) {
        if ('initialFrameId' in intent && intent.initialFrameId) {
          // A frame chip is a display navigation intent for the same pinned
          // source. Main advances its selection revision without a new draft.
          const repeated = scope === 'chat'
            ? await desktop.openChatMediaWindow(intent as OpenChatMediaWindowRequest)
            : await desktop.openCanvasMediaWindow(intent as OpenCanvasMediaWindowRequest)
          if (repeated.sessionId !== current.session.sessionId) throw Error('The media source session changed.')
          await current.api.readSession()
        }
        if (intent.initialMode === 'edit' && this.state?.session.mode === 'preview') await current.api.setMode({ mode: 'edit' })
        if (this.state?.scope === scope && this.state.session.sessionId === current.session.sessionId) {
          this.state = { ...this.state, previewEditAllowed, opener: opener ?? current.opener }
          this.publish()
        }
        if (typeof document !== 'undefined') document.querySelector<HTMLElement>('.media-workspace-dialog')?.focus({ preventScroll: true })
        return { sessionId: current.session.sessionId }
      }
      await this.prepareLeave()
      if (scope === 'chat') {
        const scoped = desktop.chatMediaSessions
        if (!scoped) throw Error('The Chat media session bridge is unavailable.')
        const { sessionId } = await desktop.openChatMediaWindow(intent as OpenChatMediaWindowRequest)
        let session: ChatMediaWindowSession
        try { session = await scoped.readSession(sessionId) }
        catch (error) { await scoped.close(sessionId).catch(() => {}); throw error }
        const api = bindSession<ChatMediaWindowApi>(scoped, sessionId, value => this.update('chat', value), () => this.closed('chat', sessionId))
        this.key = nextKey
        this.state = { scope, session, api, opener, previewEditAllowed }
      } else {
        const scoped = desktop.canvasMediaSessions
        if (!scoped) throw Error('The Canvas media session bridge is unavailable.')
        const { sessionId } = await desktop.openCanvasMediaWindow(intent as OpenCanvasMediaWindowRequest)
        let session: CanvasMediaWindowSession
        try { session = await scoped.readSession(sessionId) }
        catch (error) { await scoped.close(sessionId).catch(() => {}); throw error }
        const api = bindSession<CanvasMediaWindowApi>(scoped, sessionId, value => this.update('canvas', value), () => this.closed('canvas', sessionId))
        this.key = nextKey
        this.state = { scope, session, api, opener, previewEditAllowed }
      }
      this.publish()
      return { sessionId: this.state!.session.sessionId }
    })
    this.tail = operation
    return operation
  }
}

export const mediaWorkspace = new MediaWorkspaceCoordinator()
const adapters = new WeakMap<VideoToolApi, VideoToolApi>()
export function withMediaWorkspace(api: VideoToolApi): VideoToolApi {
  const desktop = api as MediaWorkspaceDesktopApi
  if (typeof desktop.chatMediaSessions?.readSession !== 'function'
    || typeof desktop.canvasMediaSessions?.readSession !== 'function') return api
  const existing = adapters.get(api)
  if (existing) return existing
  // contextBridge freezes its exposed object. A Proxy cannot replace frozen
  // non-configurable function properties without violating JavaScript invariants.
  const adapter: VideoToolApi = {
    ...api,
    openChatMediaWindow: (intent: OpenChatMediaWindowRequest) => mediaWorkspace.open(api, 'chat', intent),
    openCanvasMediaWindow: (intent: OpenCanvasMediaWindowRequest) => mediaWorkspace.open(api, 'canvas', intent),
  }
  adapters.set(api, adapter)
  return adapter
}
