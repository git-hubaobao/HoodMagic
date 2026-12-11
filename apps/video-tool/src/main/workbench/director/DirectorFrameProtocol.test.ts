import { describe, expect, it } from 'vitest'
import { createWorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import { isDirectorRenderSender, isDirectorRenderWebContents, markDirectorRenderWindow, parseDirectorFrame } from './DirectorFrameProtocol'

const binding = { jobId: 'job-A', token: 'a'.repeat(64), width: 8, height: 4, frameCount: 120 }
const packet = () => ({ type: 'frame', ...binding, frameCount: undefined, index: 0, pixels: new Uint8Array(8 * 4 * 4), rowOrigin: 'top-left', colorSpace: 'srgb', alpha: 'opaque' })
function validPacket() { const { frameCount: _count, ...value } = packet(); return value }
function event(url = 'http://localhost:5173/director-render.html', id = 7) { const frame = { url, parent: null }; return { sender: { id, mainFrame: frame }, senderFrame: frame } }

describe('isolated render window role and bounded frame admission', () => {
  it('accepts only the exact top-level owned render entry, not another page on its development origin', () => {
    const entry = 'http://localhost:5173/director-render.html'
    expect(isDirectorRenderSender(event(), 7, entry)).toBe(true)
    expect(isDirectorRenderSender(event('http://localhost:5173/index.html'), 7, entry)).toBe(false)
    expect(isDirectorRenderSender(event('http://localhost:5173/director-render.html?job=stolen'), 7, entry)).toBe(false)
    expect(isDirectorRenderSender(event('http://localhost:5173/director-render.html#frame'), 7, entry)).toBe(false)
    expect(isDirectorRenderSender(event(entry, 8), 7, entry)).toBe(false)
    const nested = event(); expect(isDirectorRenderSender({ ...nested, senderFrame: { url: entry, parent: nested.senderFrame } }, 7, entry)).toBe(false)
  })
  it('does not authorize an export WebContents for ordinary application IPC even on the same origin', () => {
    const remove = markDirectorRenderWindow(7)
    try {
      const normal = createWorkflowRuntimeSenderTrustPolicy({ developmentRendererUrl: 'http://localhost:5173', packagedRendererPath: '/app/index.html', isApplicationWebContents: (sender) => !isDirectorRenderWebContents(sender.id) })
      expect(normal(event())).toBe(false)
      expect(normal(event('http://localhost:5173/index.html', 8))).toBe(true)
    } finally { remove() }
    expect(isDirectorRenderWebContents(7)).toBe(false)
  })
  it('accepts exactly the requested frame with top-down sRGB RGBA dimensions', () => {
    const value = validPacket()
    expect(parseDirectorFrame(value, binding, 0)).toEqual({ index: 0, pixels: value.pixels })
  })
  it.each([{ jobId: 'job-B' }, { token: 'wrong' }, { index: 1 }, { index: -1 }, { index: 0.5 }, { index: NaN }, { width: 4 }, { height: 8 }, { pixels: new Uint8Array(127) }, { pixels: new Array(128).fill(0) }, { rowOrigin: 'bottom-left' }, { colorSpace: 'linear' }, { alpha: 'premultiplied' }, { path: 'C:/not-authorized' }])('rejects a changed frame packet %j', (patch) => {
    expect(() => parseDirectorFrame({ ...validPacket(), ...patch }, binding, 0)).toThrow()
  })
  it('rejects unsolicited, duplicate and out-of-range terminal frames', () => {
    expect(() => parseDirectorFrame(validPacket(), binding, undefined)).toThrow()
    expect(() => parseDirectorFrame(validPacket(), binding, 1)).toThrow()
    expect(() => parseDirectorFrame({ ...validPacket(), index: 120 }, binding, 120)).toThrow()
  })
})
