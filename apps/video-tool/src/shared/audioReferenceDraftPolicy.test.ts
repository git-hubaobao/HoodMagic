import { describe, expect, it } from 'vitest'
import { audioReferenceDraftPolicy } from './audioReferenceDraftPolicy'

describe('audio reference draft admission', () => {
  it('keeps exactly one video editable before a model is selected', () => {
    expect(audioReferenceDraftPolicy('video_to_sound')).toEqual({ acceptedMedia: ['video'], maxTotal: 1, maxByMedia: { video: 1 } })
  })

  it('does not let a mismatched model change the explicit video draft type or count', () => {
    expect(audioReferenceDraftPolicy('video_to_sound', { acceptedMedia: ['audio'], maxTotal: 8, maxByMedia: { audio: 8 } })).toEqual(audioReferenceDraftPolicy('video_to_sound'))
  })

  it.each(['speech', 'music', 'text_to_sound', 'unknown'])('does not unlock references for unconfigured %s', (mode) => {
    expect(audioReferenceDraftPolicy(mode)).toEqual({ acceptedMedia: [], maxTotal: 0, maxByMedia: {} })
  })

  it('keeps the configured speech/music policy', () => {
    const selected = { acceptedMedia: ['audio'], maxTotal: 2, maxByMedia: { audio: 2 } }
    expect(audioReferenceDraftPolicy('music', selected)).toEqual(selected)
  })
})
