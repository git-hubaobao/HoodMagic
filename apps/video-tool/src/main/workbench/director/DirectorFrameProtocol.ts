import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DirectorInputError, directorRecord } from '../../../shared/workbench/directorValidation'

export type DirectorFrameBinding = Readonly<{ jobId: string; token: string; width: number; height: number; frameCount: number }>
export type DirectorSenderFrame = Readonly<{ url: string; parent: unknown; isDestroyed?: () => boolean }>
export type DirectorSenderEvent = Readonly<{ sender: { id: number; mainFrame?: DirectorSenderFrame }; senderFrame?: DirectorSenderFrame | null }>

/** Unlike the application development-origin policy, a render job trusts exactly
 * one window, its top-level frame and its exact HTML entry, not an entire origin. */
export function isDirectorRenderSender(event: DirectorSenderEvent, webContentsId: number, entryUrl: string): boolean {
  const frame = event.senderFrame
  if (event.sender.id !== webContentsId || !frame || frame !== event.sender.mainFrame || frame.parent !== null || frame.isDestroyed?.()) return false
  try {
    const actual = new URL(frame.url), expected = new URL(entryUrl)
    if (actual.username || actual.password || actual.search || actual.hash) return false
    if (actual.protocol === 'file:' && expected.protocol === 'file:') return resolve(fileURLToPath(actual)) === resolve(fileURLToPath(expected))
    return (actual.protocol === 'http:' || actual.protocol === 'https:') && actual.href === expected.href
  } catch { return false }
}
export function parseDirectorFrame(packet: unknown, binding: DirectorFrameBinding, requestedIndex: number | undefined): Readonly<{ index: number; pixels: Uint8Array }> {
  const value = directorRecord(packet, ['type', 'jobId', 'token', 'index', 'width', 'height', 'pixels', 'rowOrigin', 'colorSpace', 'alpha'])
  if (value.type !== 'frame' || value.jobId !== binding.jobId || value.token !== binding.token || requestedIndex === undefined || value.index !== requestedIndex || !Number.isSafeInteger(value.index) || requestedIndex < 0 || requestedIndex >= binding.frameCount) throw new DirectorInputError('director_frame_identity_invalid', 'The export frame was unsolicited, duplicated or belongs to another job.')
  if (value.width !== binding.width || value.height !== binding.height || value.rowOrigin !== 'top-left' || value.colorSpace !== 'srgb' || value.alpha !== 'opaque' || !(value.pixels instanceof Uint8Array) || value.pixels.byteLength !== binding.width * binding.height * 4) throw new DirectorInputError('director_frame_invalid', 'The export frame does not match its frozen dimensions or RGBA convention.')
  return { index: requestedIndex, pixels: value.pixels }
}

// Main process registry. A dedicated render page is never an application window,
// even when it shares the development server's origin with the application.
const renderWindows = new Set<number>()
export const markDirectorRenderWindow = (id: number): (() => void) => { renderWindows.add(id); return () => { renderWindows.delete(id) } }
export const isDirectorRenderWebContents = (id: number): boolean => renderWindows.has(id)
