import { randomBytes, randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BrowserWindow, ipcMain, session, type IpcMainEvent } from 'electron'
import { DIRECTOR_RENDER_CHANNEL } from '../../../shared/ipc/directorRender'
import type { DirectorAssetReference, DirectorRenderSnapshot } from '../../../shared/workbench/director'
import { DirectorInputError, directorRecord } from '../../../shared/workbench/directorValidation'
import { isDirectorRenderSender, markDirectorRenderWindow, parseDirectorFrame, type DirectorFrameBinding } from './DirectorFrameProtocol'
import { parseDirectorRenderSnapshot } from './DirectorSnapshots'

export type DirectorFrameProducer = Readonly<{ requestFrame(index: number): Promise<Uint8Array>; dispose(): Promise<void> }>
export type DirectorRenderWindowOptions = Readonly<{
  jobId: string; snapshot: DirectorRenderSnapshot; mainModuleDirectory: string
  developmentRendererUrl?: string
  readTexture(asset: DirectorAssetReference): Promise<{ bytes: Uint8Array; mimeType: string }>
  signal?: AbortSignal
}>
type PendingFrame = { index: number; timer: ReturnType<typeof setTimeout>; resolve(pixels: Uint8Array): void; reject(error: Error): void }
const inside = (root: string, candidate: string): boolean => { const child = relative(root, candidate); return child !== '' && !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`) }

/** A job owns exactly one isolated WebContents, capability token and pending frame.
 * This object cannot load arbitrary source pages and exposes no generic application IPC. */
export class DirectorRenderWindow implements DirectorFrameProducer {
  private readonly window: BrowserWindow
  private readonly binding: DirectorFrameBinding
  private readonly entryUrl: string
  private readonly snapshot: DirectorRenderSnapshot
  private readonly unmark: () => void
  private readonly ready: Promise<void>
  private readyResolve!: () => void
  private readyReject!: (error: Error) => void
  private readonly closed: Promise<void>
  private readonly initialDeadline: ReturnType<typeof setTimeout>
  private hello = false
  private initialized = false
  private nextIndex = 0
  private pending: PendingFrame | undefined
  private failure: Error | undefined
  private disposing: Promise<void> | undefined
  private readonly textureRequests = new Set<string>()
  private readonly textureWork = new Set<Promise<void>>()
  private readonly abort: () => void

  private constructor(private readonly options: DirectorRenderWindowOptions) {
    const snapshot = parseDirectorRenderSnapshot(options.snapshot)
    this.snapshot = snapshot
    const entry = resolve(options.mainModuleDirectory, '../renderer/director-render.html')
    this.entryUrl = options.developmentRendererUrl ? new URL('director-render.html', options.developmentRendererUrl.endsWith('/') ? options.developmentRendererUrl : `${options.developmentRendererUrl}/`).href : pathToFileURL(entry).href
    const url = new URL(this.entryUrl)
    if (url.search || url.hash || url.username || url.password || !['file:', 'http:', 'https:'].includes(url.protocol)) throw new DirectorInputError('director_render_entry_invalid', 'The application render entry is invalid.')
    this.binding = { jobId: options.jobId, token: randomBytes(32).toString('hex'), width: snapshot.width, height: snapshot.height, frameCount: snapshot.frameCount }
    const ownedSession = session.fromPartition(`director-render-${randomUUID()}`, { cache: false })
    ownedSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    ownedSession.setPermissionCheckHandler(() => false)
    ownedSession.on('will-download', (event) => event.preventDefault())
    ownedSession.webRequest.onBeforeRequest((details, callback) => {
      let allowed = false
      try {
        const requested = new URL(details.url)
        if (requested.protocol === 'blob:') allowed = true
        else if (requested.protocol === 'file:' && url.protocol === 'file:') allowed = inside(dirname(entry), resolve(fileURLToPath(requested)))
        else if (requested.protocol === url.protocol && requested.origin === url.origin && (url.protocol === 'http:' || url.protocol === 'https:')) allowed = details.method === 'GET'
      } catch { /* Malformed and remote locators are not render resources. */ }
      callback({ cancel: !allowed })
    })
    this.window = new BrowserWindow({
      width: Math.min(snapshot.width, 1280), height: Math.min(snapshot.height, 900), show: false, useContentSize: true, backgroundColor: '#000000',
      webPreferences: { session: ownedSession, preload: join(options.mainModuleDirectory, '../preload/directorRender.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webSecurity: true, backgroundThrottling: false, spellcheck: false },
    })
    this.unmark = markDirectorRenderWindow(this.window.webContents.id)
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.webContents.on('will-navigate', (event) => event.preventDefault())
    this.window.webContents.on('will-attach-webview', (event) => event.preventDefault())
    this.window.webContents.on('render-process-gone', () => this.fail(new DirectorInputError('director_render_context_lost', 'The export renderer exited before the frame sequence completed.')))
    this.window.webContents.on('preload-error', () => this.fail(new DirectorInputError('director_render_bridge_failed', 'The isolated render bridge could not be loaded.')))
    this.ready = new Promise((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject })
    void this.ready.catch(() => {})
    this.closed = new Promise((resolve) => this.window.once('closed', () => { this.unmark(); if (!this.disposing) this.fail(new DirectorInputError('director_render_window_closed', 'The export renderer was closed.')); resolve() }))
    this.initialDeadline = setTimeout(() => this.fail(new DirectorInputError('director_render_ready_timeout', 'The export renderer did not become ready. The saved scene is preserved.')), 30_000)
    this.abort = () => { this.fail(new DirectorInputError('director_export_cancelled', 'The export was cancelled.')); void this.dispose() }
    options.signal?.addEventListener('abort', this.abort, { once: true })
    ipcMain.on(DIRECTOR_RENDER_CHANNEL, this.receive)
  }

  static async open(options: DirectorRenderWindowOptions): Promise<DirectorRenderWindow> {
    options.signal?.throwIfAborted()
    const producer = new DirectorRenderWindow(options)
    try {
      // A stalled load must not bypass the same bounded readiness deadline.
      await Promise.race([producer.window.loadURL(producer.entryUrl), producer.ready])
      options.signal?.throwIfAborted()
      await producer.ready
      return producer
    } catch (error) { await producer.dispose(); throw error }
  }
  requestFrame(index: number): Promise<Uint8Array> {
    if (this.failure || this.disposing || !this.initialized) return Promise.reject(this.failure ?? new DirectorInputError('director_render_not_ready', 'The export renderer is not ready.'))
    if (this.options.signal?.aborted) return Promise.reject(new DirectorInputError('director_export_cancelled', 'The export was cancelled.'))
    if (this.pending || index !== this.nextIndex || !Number.isSafeInteger(index) || index < 0 || index >= this.binding.frameCount) return Promise.reject(new DirectorInputError('director_frame_identity_invalid', 'Only the next unacknowledged frame may be requested.'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new DirectorInputError('director_render_frame_timeout', 'The renderer did not deliver the requested frame.')), 30_000)
      this.pending = { index, timer, resolve, reject }
      try { this.send('frame', { index }) } catch { this.fail(new DirectorInputError('director_render_window_closed', 'The renderer is no longer available.')) }
    })
  }
  dispose(): Promise<void> {
    if (this.disposing) return this.disposing
    this.disposing = Promise.resolve().then(async () => {
      clearTimeout(this.initialDeadline)
      this.options.signal?.removeEventListener('abort', this.abort)
      ipcMain.removeListener(DIRECTOR_RENDER_CHANNEL, this.receive)
      this.fail(new DirectorInputError('director_export_cancelled', 'The export renderer was disposed.'))
      if (!this.window.isDestroyed()) this.window.destroy()
      await this.closed
      await Promise.allSettled([...this.textureWork])
      this.textureRequests.clear()
    })
    return this.disposing
  }

  private readonly receive = (event: IpcMainEvent, packet: unknown): void => {
    if (this.disposing || this.failure || !isDirectorRenderSender(event, this.window.webContents.id, this.entryUrl)) return
    try {
      if (!packet || typeof packet !== 'object' || Array.isArray(packet)) throw new DirectorInputError('director_render_packet_invalid', 'Invalid render message.')
      const value = packet as Record<string, unknown>
      if (value.type === 'hello') {
        directorRecord(value, ['type', 'version'])
        if (this.hello || value.version !== 1) throw new DirectorInputError('director_render_handshake_invalid', 'The render handshake was repeated or unsupported.')
        this.hello = true; this.send('initialize', { snapshot: this.snapshot }); return
      }
      if (!this.hello || value.jobId !== this.binding.jobId || value.token !== this.binding.token) throw new DirectorInputError('director_frame_identity_invalid', 'The render message belongs to a different job.')
      if (value.type === 'ready') {
        directorRecord(value, ['type', 'jobId', 'token', 'webgl'])
        if (this.initialized || value.webgl !== 2 || this.textureWork.size) throw new DirectorInputError('director_render_not_ready', 'The render resources have not completed preparation.')
        this.initialized = true; clearTimeout(this.initialDeadline); this.readyResolve(); return
      }
      if (value.type === 'texture') {
        directorRecord(value, ['type', 'jobId', 'token', 'assetId'])
        const asset = this.snapshot.scene.assetReferences.find((asset) => asset.id === value.assetId)
        if (this.initialized || !asset || this.textureRequests.has(asset.id)) throw new DirectorInputError('director_asset_unavailable', 'The requested texture is not authorized for this frozen scene.')
        this.textureRequests.add(asset.id)
        const work = this.options.readTexture(asset).then((data) => {
          if (this.disposing || this.failure) return
          if (!(data.bytes instanceof Uint8Array) || data.bytes.byteLength !== asset.sizeBytes || data.mimeType !== asset.mimeType) throw new DirectorInputError('director_asset_unavailable', 'The texture bytes do not match the frozen original.')
          this.send('texture', { assetId: asset.id, bytes: data.bytes, mimeType: data.mimeType })
        }).catch(() => this.fail(new DirectorInputError('director_asset_unavailable', 'The frozen scene texture could not be read.'))).finally(() => { this.textureWork.delete(work) })
        this.textureWork.add(work); return
      }
      if (value.type === 'frame') {
        const frame = parseDirectorFrame(value, this.binding, this.pending?.index)
        const pending = this.pending!
        this.pending = undefined; this.nextIndex += 1; clearTimeout(pending.timer); pending.resolve(frame.pixels); return
      }
      if (value.type === 'error') {
        directorRecord(value, ['type', 'jobId', 'token', 'code'])
        const allowed = new Set(['director_webgl_unavailable', 'director_render_context_lost', 'director_frame_read_failed', 'director_frame_identity_invalid'])
        this.fail(new DirectorInputError(allowed.has(String(value.code)) ? String(value.code) : 'director_render_failed', 'The scene could not be rendered. Saved scene data and prior exports are preserved.')); return
      }
      throw new DirectorInputError('director_render_packet_invalid', 'The render message type is unsupported.')
    } catch (error) { this.fail(error instanceof Error ? error : new DirectorInputError('director_render_failed', 'The render message could not be accepted.')) }
  }
  private send(type: string, values: Record<string, unknown> = {}): void { this.window.webContents.send(DIRECTOR_RENDER_CHANNEL, { type, jobId: this.binding.jobId, token: this.binding.token, ...values }) }
  private fail(error: Error): void {
    this.failure ??= error
    clearTimeout(this.initialDeadline); this.readyReject(this.failure)
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(this.failure); this.pending = undefined }
  }
}
