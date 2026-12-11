import { DEFAULT_EDIT_SETTINGS, type EditSequence, type EditSequenceClip } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { previewStep, sampleSequencePreview } from './sequencePreviewModel'
import { previewPictureGeometry, wrapPreviewCaption } from './sequencePreviewPainting'

const clip = (id: string, fields: Partial<EditSequenceClip> = {}): EditSequenceClip => ({
  id, muted: false, startMs: 0, inMs: 500, outMs: 3500,
  source: { nodeId: id, assetId: id, contentHash: 'a'.repeat(64), durationMs: 4000 }, ...fields,
})
const main = clip('main')
const overlay = clip('overlay', { startMs: 1000, outMs: 1500, muted: true })
const music = clip('music', { gain: .25, fadeInMs: 1000 })
const sequence: EditSequence = { version: 2, id: 'film', revision: 1, settings: DEFAULT_EDIT_SETTINGS, tracks: [
  { id: 'v1', kind: 'video', clips: [main] }, { id: 'v2', kind: 'video', clips: [overlay] },
  { id: 'a1', kind: 'audio', clips: [music] },
  { id: 'captions', kind: 'subtitle', clips: [], cues: [{ id: 'hello', text: '你好', startMs: 1000, endMs: 2000 }] },
] }
const sources = new Map([['main', 'hoodmagic-media://artifact/main'], ['overlay', 'hoodmagic-image://artifact/overlay'], ['music', 'hoodmagic-media://artifact/music']])
const sample = (ms: number, play = true) => sampleSequencePreview(sequence, sources, ms, 3000, play)

it('composites in track order over half-open frame boundaries and sums overlapping voices', () => {
  expect([967, 1000, 1967, 2000].map(ms => sample(ms).pictures.map(layer => layer.clip.id))).toEqual([
    ['main'], ['main', 'overlay'], ['main', 'overlay'], ['main'],
  ])
  const middle = sample(500)
  expect([...middle.media.values()].map(({ id, gain, sourceTime }) => [id, gain, sourceTime])).toEqual([
    ['main', 1, 1], ['music', .125, 1],
  ])
  expect([...sample(1000).media.keys()]).toEqual(['main', 'overlay', 'music'])
  expect([...sample(1000, false).media.values()].map(({ id, gain }) => [id, gain])).toEqual([['main', 0], ['overlay', 0]])
  expect(sample(1999).captions[0]?.cue.text).toBe('你好')
  expect(sample(2000).captions).toEqual([])
})

it('honors hidden picture, muted tracks, audio-only detachment and missing originals', () => {
  const withChanges: EditSequence = { ...sequence, tracks: [
    { id: 'v1', kind: 'video', hidden: true, clips: [main] },
    { id: 'a1', kind: 'audio', muted: true, clips: [music] },
    { id: 'a2', kind: 'audio', clips: [clip('detached', { audioOnly: true })] },
  ] }
  const state = sampleSequencePreview(withChanges, sources, 500, 3000, true)
  expect(state.pictures).toEqual([])
  expect(state.media.get('main')).toMatchObject({ kind: 'video', gain: 1 })
  expect(state.media.has('music')).toBe(false)
  expect([...state.missing]).toEqual(['detached'])
  expect(state.audioOnly).toBe(true)
})

it('rounds onto representable whole-millisecond positions when stepping fractional frames', () => {
  const rate = { numerator: 30000, denominator: 1001 }
  expect(previewStep(0, 1, 3000, rate)).toBe(34)
  expect(previewStep(34, 1, 3000, rate)).toBe(67)
  expect(previewStep(67, -1, 3000, rate)).toBe(34)
  expect(previewStep(3000, 1, 3000, rate)).toBe(3000)
  expect(previewStep(3000, -1, 3000, rate)).toBe(2970)
})

it('fits cropped pixels before rotation and protects explicit CJK line breaks', () => {
  expect(previewPictureGeometry(320, 180, 80, 80, {
    x: .25, y: -.25, scale: .5, rotation: 90, opacity: .5, crop: { top: 0, bottom: 0, left: .25, right: .25 },
  })).toEqual({ sourceX: 20, sourceY: 0, croppedWidth: 40, croppedHeight: 80, width: 45, height: 90,
    centerX: 240, centerY: 45, radians: Math.PI / 2, opacity: .5 })
  expect(wrapPreviewCaption('天地玄黄宇宙洪荒\n你好', 4, text => [...text].length)).toEqual(['天地玄黄', '宇宙洪荒', '你好'])
})
