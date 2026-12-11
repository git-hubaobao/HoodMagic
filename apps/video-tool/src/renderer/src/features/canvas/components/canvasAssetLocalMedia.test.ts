import { describe, expect, it } from 'vitest'
import type { LocalMediaAsset, LocalMediaFields } from './canvasAssetLocalMedia'
import { buildLocalMediaAction, isLocalMediaAsset, localMediaPreviews } from './canvasAssetLocalMedia'

const video: LocalMediaAsset = { id: 'video', type: 'video_asset', position: { x: 0, y: 0 }, data: {
  name: 'Local video', assetId: 'original', assetUrl: 'hoodmagic-media://artifact/original', namespace: 'hoodmagic',
  status: 'Active', width: 640, height: 480,
} }
const image: LocalMediaAsset = { ...video, type: 'image_asset', data: { ...video.data, assetUrl: 'hoodmagic-image://artifact/original' } }
const fields: LocalMediaFields = { choice: 'crop', atMs: '1234', width: '320', height: '240', useRegion: true,
  x: '10', y: '20', cropWidth: '600', cropHeight: '440' }

describe('Canvas local media actions', () => {
  it('accepts active original bindings and omits placeholders, remote URLs and missing originals', () => {
    expect(isLocalMediaAsset(video)).toBe(true)
    expect(isLocalMediaAsset(image)).toBe(true)
    expect(isLocalMediaAsset({ ...image, data: { ...image.data, placeholder: true } })).toBe(false)
    for (const assetUrl of ['https://fixture.invalid/image.png', 'hoodmagic-project://missing/original', 'hoodmagic-image://artifact/unmatched']) {
      expect(isLocalMediaAsset({ ...image, data: { ...image.data, assetUrl } })).toBe(false)
    }
  })

  it('encodes all frame and separation actions only for video', () => {
    for (const mode of ['first', 'last'] as const) {
      expect(buildLocalMediaAction(video, { ...fields, choice: mode })).toEqual({ kind: 'extract_frame', frame: { mode } })
      expect(buildLocalMediaAction(image, { ...fields, choice: mode })).toBeUndefined()
    }
    expect(buildLocalMediaAction(video, { ...fields, choice: 'at' })).toEqual({ kind: 'extract_frame', frame: { mode: 'at', atMs: 1234 } })
    for (const atMs of ['', '-', '-1', '1.5', '1e3', '9007199254740992']) {
      expect(buildLocalMediaAction(video, { ...fields, choice: 'at', atMs })).toBeUndefined()
    }
    expect(buildLocalMediaAction(video, { ...fields, choice: 'separate' })).toEqual({ kind: 'separate_av' })
    expect(buildLocalMediaAction(image, { ...fields, choice: 'separate' })).toBeUndefined()
  })

  it('validates output dimensions and the optional crop region in source pixels', () => {
    expect(buildLocalMediaAction(video, fields)).toEqual({ kind: 'crop_resize', width: 320, height: 240,
      crop: { x: 10, y: 20, width: 600, height: 440 } })
    expect(buildLocalMediaAction(image, { ...fields, useRegion: false, height: '241' })).toEqual({ kind: 'crop_resize', width: 320, height: 241 })
    for (const patch of [{ width: '319' }, { height: '0' }, { height: '8200' }, { x: '41' }, { y: '-1' }, { cropHeight: '461' }]) {
      expect(buildLocalMediaAction(video, { ...fields, ...patch })).toBeUndefined()
    }
  })

  it('accepts only managed previews whose role, content identity and exact presentation URL agree', () => {
    const id = 'a'.repeat(64)
    const image = { role: 'image', contentId: id + '.png', previewUrl: 'hoodmagic-image://workbench/' + id + '.png' } as const
    const video = { role: 'video', contentId: id + '.mp4', previewUrl: 'hoodmagic-media://workbench/' + id + '.mp4' } as const
    const audio = { role: 'audio', contentId: id + '.m4a', previewUrl: 'hoodmagic-media://workbench/' + id + '.m4a' } as const
    const receipt = { state: 'succeeded', workflowId: 'canvas', operationId: 'op', nodeId: 'video', artifacts: [image, video, audio,
      { ...video, role: 'audio' }, { ...image, contentId: id + '.jpg' }, { ...audio, previewUrl: 'https://fixture.invalid/audio.m4a' },
      { ...video, previewUrl: 'hoodmagic-workbench://content/' + video.contentId }, { ...image, previewUrl: image.previewUrl + '#x' },
    ] } as const
    expect(localMediaPreviews(receipt)).toEqual([image, video, audio])
    expect(localMediaPreviews({ ...receipt, state: 'running' })).toEqual([])
  })
})
