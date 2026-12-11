import { contextBridge, ipcRenderer } from 'electron'
import { DIRECTOR_RENDER_CHANNEL, type DirectorFrameRequest, type DirectorRenderBridge } from '../shared/ipc/directorRender'
import type { DirectorRenderSnapshot } from '../shared/workbench/director'

// Deliberately no filesystem, generic invoke, settings, credentials, clipboard,
// application API, shell, or renderer-selected network endpoint in this preload.
let binding: { jobId: string; token: string; snapshot: DirectorRenderSnapshot } | undefined
let resolveInitialization!: (snapshot: DirectorRenderSnapshot) => void
const initialized = new Promise<DirectorRenderSnapshot>((resolve) => { resolveInitialization = resolve })
let initializationSent = false, frameCallback: ((request: DirectorFrameRequest) => void) | undefined, readySent = false
const textures = new Map<string, Promise<{ bytes: Uint8Array; mimeType: string }>>()
const waiting = new Map<string, { resolve: (value: { bytes: Uint8Array; mimeType: string }) => void; reject: (error: Error) => void }>()
const send = (type: string, fields: Record<string, unknown> = {}) => {
  if (!binding) throw new Error('The export renderer has no job binding.')
  ipcRenderer.send(DIRECTOR_RENDER_CHANNEL, { type, jobId: binding.jobId, token: binding.token, ...fields })
}
ipcRenderer.on(DIRECTOR_RENDER_CHANNEL, (_event, packet: unknown) => {
  if (!packet || typeof packet !== 'object') return
  const message = packet as Record<string, unknown>
  if (message.type === 'initialize' && !binding && typeof message.jobId === 'string' && typeof message.token === 'string' && message.snapshot && typeof message.snapshot === 'object') {
    binding = { jobId: message.jobId, token: message.token, snapshot: message.snapshot as DirectorRenderSnapshot }
    resolveInitialization(binding.snapshot); return
  }
  if (!binding || message.jobId !== binding.jobId || message.token !== binding.token) return
  if (message.type === 'frame' && Number.isSafeInteger(message.index)) frameCallback?.({ index: Number(message.index) })
  if (message.type === 'texture' && typeof message.assetId === 'string') {
    const receiver = waiting.get(message.assetId)
    if (!receiver) return
    waiting.delete(message.assetId)
    if (!(message.bytes instanceof Uint8Array) || typeof message.mimeType !== 'string') receiver.reject(new Error('Invalid render texture response.'))
    else receiver.resolve({ bytes: message.bytes, mimeType: message.mimeType })
  }
})
const bridge: DirectorRenderBridge = Object.freeze({
  initialize: () => { if (!initializationSent) { initializationSent = true; ipcRenderer.send(DIRECTOR_RENDER_CHANNEL, { type: 'hello', version: 1 }) } return initialized },
  readTexture: (assetId) => {
    if (!binding || !binding.snapshot.scene.assetReferences.some((asset) => asset.id === assetId)) return Promise.reject(new Error('Texture is not part of this render job.'))
    const previous = textures.get(assetId)
    if (previous) return previous
    const request = new Promise<{ bytes: Uint8Array; mimeType: string }>((resolve, reject) => { waiting.set(assetId, { resolve, reject }); send('texture', { assetId }) })
    textures.set(assetId, request); return request
  },
  ready: () => { if (!readySent) { readySent = true; send('ready', { webgl: 2 }) } },
  onFrame: (callback) => {
    if (typeof callback !== 'function' || frameCallback) throw new Error('Only one export frame listener may be registered.')
    frameCallback = callback
    return () => { if (frameCallback === callback) frameCallback = undefined }
  },
  submitFrame: (frame) => send('frame', { index: frame.index, width: frame.width, height: frame.height, pixels: frame.pixels, rowOrigin: 'top-left', colorSpace: 'srgb', alpha: 'opaque' }),
  fail: (code) => { if (binding) send('error', { code: /^director_[a-z0-9_]{1,70}$/u.test(code) ? code : 'director_render_failed' }) },
})
contextBridge.exposeInMainWorld('directorRender', bridge)
