import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app, BrowserWindow, screen, session } from 'electron'
import sharp from 'sharp'
import type { AnimationContent } from '../../shared/animation/contracts'
import { scenePage, titlePage } from './remotion/TrustedTitle'
import { isRemotionSource, REMOTION_TITLE, AnimationError, parseAnimationContent } from '../../shared/animation/model'
import { animationPage } from './animationPage'
import { animationPreviewSize } from '../../shared/animation/limits'
import { animationPageUrl, animationWindowMedia, type AnimationMedia } from './AnimationWindowMedia'

export interface AnimationFrameProducer {
  frame(index: number): Promise<{ rgba: Uint8Array; png: Uint8Array }>
  rawFrame?(index: number): Promise<Uint8Array>
  dispose(): Promise<void>
}
/** A generated scene owns a Chromium sandbox with zero preload/IPC authority.
 * Canvas returns a raw frame. Only the trusted Remotion page requires a window capture. */
export class AnimationRenderWindow implements AnimationFrameProducer {
  private readonly window: BrowserWindow
  private closed = false
  private pending = false
  private abort: () => void
  private readonly surface: { width: number; height: number }
  private readonly viewport: { width: number; height: number }
  private readonly pixelRatio: number
  private cleanup?: () => void
  private constructor(private readonly content: AnimationContent, private readonly signal: AbortSignal | undefined, preview: boolean) {
    this.surface = preview ? animationPreviewSize(content) : { width: content.width, height: content.height }
    const isolated = session.fromPartition(`animation-${randomUUID()}`, { cache: false })
    isolated.setPermissionRequestHandler((_web, _permission, done) => done(false))
    isolated.setPermissionCheckHandler(() => false)
    isolated.on('will-download', (event) => event.preventDefault())
    // BrowserWindow uses logical display units. Offscreen capture returns physical pixels.
    this.pixelRatio = screen.getPrimaryDisplay().scaleFactor
    this.viewport = { width: Math.ceil(this.surface.width / this.pixelRatio), height: Math.ceil(this.surface.height / this.pixelRatio) }
    this.window = new BrowserWindow({ ...this.viewport, show: false, useContentSize: true, backgroundColor: content.background, webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webSecurity: true, backgroundThrottling: false, spellcheck: false, offscreen: true } })
    // Two animation-frame callbacks are needed before each compositor capture.
    if (preview && (content.source === REMOTION_TITLE || isRemotionSource(content.source))) this.window.webContents.setFrameRate(120)
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.webContents.on('will-navigate', (event) => event.preventDefault())
    this.window.webContents.on('will-attach-webview', (event) => event.preventDefault())
    this.window.webContents.on('render-process-gone', () => { this.closed = true })
    this.abort = () => { void this.dispose() }
    signal?.addEventListener('abort', this.abort, { once: true })
  }
  static async open(content: AnimationContent, javascript: string, assets: readonly AnimationMedia[], signal?: AbortSignal, preview = false): Promise<AnimationRenderWindow> {
    signal?.throwIfAborted()
    const instance = new AnimationRenderWindow(parseAnimationContent(content), signal, preview)
    try {
      // Shared archive validators can move this module under out/main/chunks.
      // Resolve the fixed build asset from the application, never the project.
      const bundle = join(app.getAppPath(), 'out', 'main', 'remotion-title.js')
      const media = animationWindowMedia(assets)
      let page = instance.content.source === REMOTION_TITLE
        ? await titlePage(instance.content, bundle)
        : isRemotionSource(instance.content.source) ? await scenePage(instance.content,bundle,javascript,media.sources)
        : animationPage(instance.content, javascript, media.sources, instance.surface)
      signal?.throwIfAborted()
      const { width, height } = instance.surface
      if (width !== content.width || height !== content.height || instance.pixelRatio !== 1) {
        const style = `<style>#stage{transform-origin:0 0;transform:scale(${width / content.width / instance.pixelRatio},${height / content.height / instance.pixelRatio})}</style>`
        page = page.replace('</head>', style + '</head>')
      }
      const isolated = instance.window.webContents.session
      isolated.webRequest.onBeforeRequest((details, done) => done({ cancel: !media.allows(details.url) }))
      isolated.protocol.handle('https', request => {
        if (request.url !== animationPageUrl) return media.serve(request)
        if (!page || request.method !== 'GET') return new Response(null, { status: 403 })
        const response = new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
        page = ''
        return response
      })
      instance.cleanup = () => {
        isolated.protocol.unhandle('https')
        media.release()
      }
      await instance.bounded(instance.window.loadURL(animationPageUrl), 20000)
      await instance.bounded(instance.window.webContents.executeJavaScript('globalThis.__hoodAnimationReady.then(() => true)'), 15000)
      return instance
    } catch (error) {
      await instance.dispose()
      if (error instanceof Error && 'url' in error)
        throw new AnimationError('animation_renderer_load_failed', 'The isolated animation page could not load. Check the scene and its assets.')
      throw error
    }
  }
  async frame(index: number): Promise<{ rgba: Uint8Array; png: Uint8Array }> {
    const rgba = await this.rawFrame(index)
    const { width, height } = this.surface
    const png = await sharp(rgba, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 1 }).toBuffer()
    return { rgba, png }
  }
  async rawFrame(index: number): Promise<Uint8Array> {
    this.signal?.throwIfAborted()
    if (this.pending || this.closed || this.window.isDestroyed() || !Number.isSafeInteger(index) || index < 0 || index >= this.content.frameCount) throw new AnimationError('animation_frame_invalid', 'The isolated frame request is invalid or unavailable.')
    this.pending = true
    try {
      const result = await this.bounded(this.window.webContents.executeJavaScript(`globalThis.__hoodAnimationFrame(${index})`), 10000) as { frame: number; width: number; height: number; rgba?: ArrayBuffer }
      if (result.frame !== index || result.width !== this.content.width || result.height !== this.content.height) throw new AnimationError('animation_frame_invalid', 'The renderer returned a different frame identity.')
      if (this.content.source !== REMOTION_TITLE && !isRemotionSource(this.content.source)) {
        // A hidden Chromium surface may still be displaying the previous frame.
        // Read the completed drawing buffer without waiting for the compositor.
        const { width, height } = this.surface, { rgba } = result
        if (!(rgba instanceof ArrayBuffer) || rgba.byteLength !== width * height * 4)
          throw new AnimationError('animation_frame_invalid', 'The canvas returned incomplete pixels.')
        this.signal?.throwIfAborted()
        return Buffer.from(rgba)
      }
      const capture = await this.bounded(this.window.webContents.capturePage({ x: 0, y: 0, ...this.viewport }, { stayHidden: true, stayAwake: true }), 10000)
      const physical = capture.getSize()
      const image = physical.width > this.surface.width || physical.height > this.surface.height
        ? capture.crop({ x: 0, y: 0, ...this.surface }) : capture
      const size = image.getSize(), bytes = image.toBitmap({ scaleFactor: 1 })
      if (size.width !== this.surface.width || size.height !== this.surface.height || bytes.byteLength !== this.surface.width * this.surface.height * 4) throw new AnimationError('animation_frame_invalid', 'The renderer returned incomplete pixels.')
      for (let i = 0; i < bytes.length; i += 4) { const b = bytes[i]!; bytes[i] = bytes[i + 2]!; bytes[i + 2] = b }
      return bytes
    } finally { this.pending = false }
  }
  async dispose(): Promise<void> {
    this.closed = true
    this.signal?.removeEventListener('abort', this.abort)
    if (!this.window.isDestroyed()) this.window.destroy()
    const release = this.cleanup
    delete this.cleanup
    release?.()
  }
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
  async compositions(): Promise<unknown> {
    return this.bounded(this.window.webContents.executeJavaScript('JSON.stringify(globalThis.__hoodCompositions ?? []).slice(0,65536)'), 5000)
  }
}
