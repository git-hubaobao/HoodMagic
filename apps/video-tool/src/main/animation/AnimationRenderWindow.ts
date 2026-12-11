import { randomUUID } from 'node:crypto'
import { BrowserWindow, session } from 'electron'
import type { AnimationContent } from '../../shared/animation/contracts'
import { AnimationError, parseAnimationContent } from '../../shared/animation/model'
import { animationPage, type AnimationPreparedAsset } from './animationPage'

export interface AnimationFrameProducer { frame(index: number): Promise<{ rgba: Uint8Array; png: Uint8Array }>; dispose(): Promise<void> }
/** A generated scene owns a Chromium sandbox with zero preload/IPC authority.
 * Main issues a numeric frame request and obtains pixels via capturePage. */
export class AnimationRenderWindow implements AnimationFrameProducer {
  private readonly window: BrowserWindow
  private closed = false
  private pending = false
  private abort: () => void
  private constructor(private readonly content: AnimationContent, private readonly signal?: AbortSignal) {
    const isolated = session.fromPartition(`animation-${randomUUID()}`, { cache: false })
    isolated.setPermissionRequestHandler((_web, _permission, done) => done(false))
    isolated.setPermissionCheckHandler(() => false)
    isolated.on('will-download', (event) => event.preventDefault())
    isolated.webRequest.onBeforeRequest((details, done) => done({ cancel: !details.url.startsWith('data:') }))
    this.window = new BrowserWindow({ width: content.width, height: content.height, show: false, useContentSize: true, backgroundColor: content.background, webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webSecurity: true, backgroundThrottling: false, spellcheck: false, offscreen: true } })
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.webContents.on('will-navigate', (event) => event.preventDefault())
    this.window.webContents.on('will-attach-webview', (event) => event.preventDefault())
    this.window.webContents.on('render-process-gone', () => { this.closed = true })
    this.abort = () => { void this.dispose() }
    signal?.addEventListener('abort', this.abort, { once: true })
  }
  static async open(content: AnimationContent, javascript: string, assets: readonly AnimationPreparedAsset[], signal?: AbortSignal): Promise<AnimationRenderWindow> {
    signal?.throwIfAborted()
    const instance = new AnimationRenderWindow(parseAnimationContent(content), signal)
    try {
      const page = animationPage(content, javascript, assets)
      await instance.bounded(instance.window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`), 20000)
      await instance.bounded(instance.window.webContents.executeJavaScript('globalThis.__hoodAnimationReady.then(() => true)'), 15000)
      return instance
    } catch (error) { await instance.dispose(); throw error }
  }
  async frame(index: number): Promise<{ rgba: Uint8Array; png: Uint8Array }> {
    this.signal?.throwIfAborted()
    if (this.pending || this.closed || this.window.isDestroyed() || !Number.isSafeInteger(index) || index < 0 || index >= this.content.frameCount) throw new AnimationError('animation_frame_invalid', 'The isolated frame request is invalid or unavailable.')
    this.pending = true
    try {
      const result = await this.bounded(this.window.webContents.executeJavaScript(`globalThis.__hoodAnimationFrame(${index})`), 10000) as { frame: number; width: number; height: number }
      if (result.frame !== index || result.width !== this.content.width || result.height !== this.content.height) throw new AnimationError('animation_frame_invalid', 'The renderer returned a different frame identity.')
      const image = await this.bounded(this.window.webContents.capturePage({ x: 0, y: 0, width: this.content.width, height: this.content.height }, { stayHidden: true, stayAwake: true }), 10000)
      const size = image.getSize(), bytes = image.toBitmap()
      if (size.width !== this.content.width || size.height !== this.content.height || bytes.byteLength !== this.content.width * this.content.height * 4) throw new AnimationError('animation_frame_invalid', 'The renderer returned incomplete pixels.')
      for (let i = 0; i < bytes.length; i += 4) { const b = bytes[i]!; bytes[i] = bytes[i + 2]!; bytes[i + 2] = b }
      return { rgba: bytes, png: image.toPNG() }
    } finally { this.pending = false }
  }
  async dispose(): Promise<void> { this.closed = true; this.signal?.removeEventListener('abort', this.abort); if (!this.window.isDestroyed()) this.window.destroy() }
  private async bounded<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    let abort: (() => void) | undefined, crashed: (() => void) | undefined, destroyed: (() => void) | undefined
    const contents = this.window.webContents
    try {
      return await new Promise<T>((resolve, reject) => {
        const fail = (error: AnimationError) => { reject(error); void this.dispose() }
        abort = () => fail(new AnimationError('animation_cancelled', 'The isolated animation job was cancelled. The source is preserved.'))
        crashed = () => fail(new AnimationError('animation_renderer_crashed', 'The isolated animation renderer exited. The source and completed results are preserved.'))
        destroyed = () => fail(new AnimationError(this.signal?.aborted ? 'animation_cancelled' : 'animation_renderer_closed', 'The isolated animation renderer closed. The source is preserved.'))
        contents.once('render-process-gone', crashed)
        contents.once('destroyed', destroyed)
        this.signal?.addEventListener('abort', abort, { once: true })
        timer = setTimeout(() => fail(new AnimationError('animation_render_timeout', 'The animation renderer exceeded its time limit. The source is preserved.')), timeoutMs)
        promise.then(resolve, reject)
        if (this.signal?.aborted) abort()
        else if (this.closed || this.window.isDestroyed()) destroyed()
      })
    } finally {
      if (timer) clearTimeout(timer)
      if (abort) this.signal?.removeEventListener('abort', abort)
      if (crashed) contents.removeListener('render-process-gone', crashed)
      if (destroyed) contents.removeListener('destroyed', destroyed)
    }
  }
}
