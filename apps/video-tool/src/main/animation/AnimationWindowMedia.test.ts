import { describe, expect, it } from 'vitest'
import { animationPreviewSize } from '../../shared/animation/limits'
import { animationPageUrl, animationWindowMedia } from './AnimationWindowMedia'

describe('isolated animation surfaces', () => {
  it('keeps the aspect ratio without enlarging smaller scenes', () => {
    expect(animationPreviewSize({ width: 3840, height: 2160 })).toEqual({ width: 960, height: 540 })
    expect(animationPreviewSize({ width: 2160, height: 3840 })).toEqual({ width: 540, height: 960 })
    expect(animationPreviewSize({ width: 640, height: 360 })).toEqual({ width: 640, height: 360 })
  })
  it('streams only checked media within the active disposable session', async () => {
    const bytes = new Uint8Array(600_000)
    bytes.set([1, 2, 3, 4], bytes.length - 4)
    const media = animationWindowMedia([{ id: 'asset', mimeType: 'video/mp4', bytes }])
    const url = media.sources[0]!.dataUrl
    expect(media.allows(animationPageUrl)).toBe(true)
    expect(media.allows(url)).toBe(true)
    for (const other of [url + '?other', 'file:///private', 'https://outside.invalid/', animationPageUrl + 'original/1']) {
      expect(media.allows(other)).toBe(false)
      expect(media.serve(new Request(other)).status).toBe(403)
    }
    const read = (range: string) => media.serve(new Request(url, { headers: { range } }))
    const full = media.serve(new Request(url))
    expect(Buffer.from(await full.arrayBuffer()).equals(bytes)).toBe(true)
    const tail = read('bytes=599997-')
    expect(tail.status).toBe(206)
    expect(tail.headers.get('content-range')).toBe('bytes 599997-599999/600000')
    expect([...new Uint8Array(await tail.arrayBuffer())]).toEqual([2, 3, 4])
    expect(read('bytes=600000-').status).toBe(416)
    expect(read('bytes=1-0').status).toBe(416)
    expect(read('bytes=0-1,9-').status).toBe(416)
    media.release()
    expect(media.allows(url)).toBe(false)
    expect(read('bytes=0-').status).toBe(403)
  })
})
