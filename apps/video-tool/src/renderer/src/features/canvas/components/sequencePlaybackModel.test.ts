import { describe, expect, it } from 'vitest'
import { openingSequence } from '../application/sequenceEditorFixture'
import { controlledSequencePlaybackSources, sequenceAudioAt, sequencePictureClips, sequencePlaybackSegment } from './sequencePlaybackModel'

const sequence = openingSequence.data.sequence
const clips = sequence.tracks[0]!.clips
const source = clips[0]!.source
const url = `hoodmagic-media://artifact/${source.assetId}`

const approved = (value: string, clipId = 'clip-1') => [{ clipId, url: value }]

describe('sequence preview locators approved by Main', () => {
  it('allows exact local picture artifacts or content-addressed originals', () => {
    expect(controlledSequencePlaybackSources(sequence, approved(url))).toEqual(new Map([['clip-1', url]]))
    const managed = `hoodmagic-media://workbench/${source.contentHash}.mp4`
    expect(controlledSequencePlaybackSources(sequence, approved(managed))).toEqual(new Map([['clip-1', managed]]))
    const imageArtifact = `hoodmagic-image://artifact/${source.assetId}`
    const image = `hoodmagic-image://workbench/${source.contentHash}.png`
    expect(controlledSequencePlaybackSources(sequence, approved(imageArtifact))).toEqual(new Map([['clip-1', imageArtifact]]))
    expect(controlledSequencePlaybackSources(sequence, approved(image))).toEqual(new Map([['clip-1', image]]))
  })

  it.each([
    'https://example.invalid/video.mp4', 'file:///C:/video.mp4', 'blob:http://localhost/video',
    `${url}?recovery=anything`, `${url}#anything`, 'hoodmagic-media://artifact/wrong-id',
    `hoodmagic-media://workbench/${'f'.repeat(64)}.mp4`,
    `hoodmagic-image://workbench/${'f'.repeat(64)}.png`, `hoodmagic-media://workbench/${source.contentHash}.mp3`,
    'hoodmagic-image://artifact/wrong-id', `hoodmagic-image://artifact/${source.assetId}?recovery=anything`,
  ])('rejects a mismatched or non-picture locator %s', value => {
    expect(controlledSequencePlaybackSources(sequence, approved(value)).size).toBe(0)
  })

  it('allows independently approved local audio but never a picture, remote URL or unknown clip on the audio track', () => {
    const audio = { ...sequence, tracks: [{ ...sequence.tracks[0]!, kind: 'audio' as const }] }
    expect(controlledSequencePlaybackSources(audio, approved(url, 'other-clip')).size).toBe(0)
    expect(controlledSequencePlaybackSources(audio, approved(`hoodmagic-image://artifact/${source.assetId}`)).size).toBe(0)
    expect(controlledSequencePlaybackSources(audio, approved(`hoodmagic-image://workbench/${source.contentHash}.png`)).size).toBe(0)
    expect(controlledSequencePlaybackSources(audio, approved('https://example.invalid/audio.wav')).size).toBe(0)
    expect(controlledSequencePlaybackSources(audio, approved(url))).toEqual(new Map([['clip-1', url]]))
    const managed = `hoodmagic-media://workbench/${source.contentHash}.wav`
    expect(controlledSequencePlaybackSources(audio, approved(managed))).toEqual(new Map([['clip-1', managed]]))
    expect(controlledSequencePlaybackSources(audio, approved(`hoodmagic-media://workbench/${'f'.repeat(64)}.wav`)).size).toBe(0)
  })
})

it('selects half-open picture intervals and advances through timeline gaps', () => {
  const left = clips[0]!, right = clips[1]!
  const gapped = { ...right, startMs: 2500 }
  expect(sequencePlaybackSegment(clips, 1999, 5000)).toEqual({ clip: left, end: 2000 })
  expect(sequencePlaybackSegment(clips, 2000, 5000)).toEqual({ clip: right, end: 5000 })
  expect(sequencePlaybackSegment([left, gapped], 2000, 5500)).toEqual({ end: 2500 })
  expect(sequencePlaybackSegment([left, gapped], 2500, 5500)).toEqual({ clip: gapped, end: 5500 })
  expect(sequencePlaybackSegment(clips, 5000, 5000)).toEqual({ end: 5000 })
  expect(sequencePictureClips({ ...sequence, tracks: [
    { id: 'sound', kind: 'audio', clips: [left] }, { id: 'picture', kind: 'video', clips: [right, left] },
  ] })).toEqual([left, right])
})

it('selects every approved unmuted independent voice on half-open intervals', () => {
  const first = { ...clips[0]!, startMs: 150, inMs: 500, outMs: 800 }
  const second = { ...clips[1]!, startMs: 400, inMs: 800, outMs: 990 }
  const sources = new Map([[first.id, url], [second.id, url]])
  expect(sequenceAudioAt([first, second], 149, sources).clips).toEqual([])
  expect(sequenceAudioAt([first, second], 150, sources)).toEqual({ clips: [first], unavailable: false })
  expect(sequenceAudioAt([first, second], 400, sources)).toEqual({ clips: [first, second], unavailable: false })
  expect(sequenceAudioAt([{ ...first, muted: true }, second], 400, sources).clips).toEqual([second])
  expect(sequenceAudioAt([first, second], 450, sources).clips).toEqual([second])
  expect(sequenceAudioAt([first, second], 450, undefined).unavailable).toBe(true)
  expect(sequenceAudioAt([first, second], 590, sources).clips).toEqual([])
})

it('binds named previews independently by clip and exact managed original across ports and runs', () => {
  const frozen = (id: string, hash: string, port: 'silentVideo' | 'separatedAudio', operationId: string, startMs: number) => ({
    ...clips[0]!, id, startMs, source: { ...source, nodeId: 'splitter', contentHash: hash.repeat(64),
      assetId: `${hash.repeat(64)}.${port === 'silentVideo' ? 'mp4' : 'wav'}`, output: { port, operationId } },
  })
  const first = frozen('first', 'a', 'silentVideo', 'run-1', 0)
  const second = frozen('second', 'b', 'silentVideo', 'run-2', 2000)
  const audio = frozen('audio', 'c', 'separatedAudio', 'run-1', 0)
  const timeline = { ...sequence, tracks: [{ id: 'picture', kind: 'video' as const, clips: [first, second] },
    { id: 'audio', kind: 'audio' as const, clips: [audio] }] }
  const locator = (clip: typeof first) => `hoodmagic-media://workbench/${clip.source.assetId}`
  expect(controlledSequencePlaybackSources(timeline, [first, second, audio].map(clip => ({ clipId: clip.id, url: locator(clip) }))))
    .toEqual(new Map([['first', locator(first)], ['second', locator(second)], ['audio', locator(audio)]]))
  expect(controlledSequencePlaybackSources(timeline, [
    ...approved(locator(second), 'first'), ...approved(locator(audio), 'second'),
    ...approved(`hoodmagic-media://workbench/${audio.source.contentHash}.mp3`, 'audio'),
  ]).size).toBe(0)
})
