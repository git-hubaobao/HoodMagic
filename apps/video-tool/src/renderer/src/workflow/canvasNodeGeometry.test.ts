import { createPrimaryWorkflow, type WorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  resolveCanvasAssetGeometry,
  defaultCanvasNodeSize,
  GENERATOR_CANVAS_NODE_SIZES,
  generatorCanvasNodeGeometry,
  resolveCanvasImageResultGeometry,
  resolveCanvasPreviewGeometry,
} from './canvasNodeGeometry'

const imageNode = (): Extract<WorkflowNode, { type: 'image_generation' }> => ({
  id: 'image-generation',
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Image',
    prompt: '',
    providerProfileId: '',
    modelConfigId: '',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
  },
})

const audioNode = (): Extract<WorkflowNode, { type: 'audio_generation' }> => ({
  id: 'audio-generation',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio',
    prompt: '',
    providerId: '',
    model: '',
    voice: '',
    responseFormat: 'mp3',
  },
})
describe('canvas node geometry', () => {
  it.each(['adaptive', '16:9', '1:1'])(
    'uses historical nested video facts independently of next request %s',
    (requestedRatio) => {
      expect(
        resolveCanvasPreviewGeometry({
          mediaType: 'video',
          artifactMetadata: { videoInputMediaFacts: { width: 768, height: 1024 } },
          requestedRatio,
        }),
      ).toEqual({ width: 192, height: 256, aspectRatio: 3 / 4, source: 'artifact' })
    },
  )
  it('prefers actual display dimensions over encoded dimensions', () => {
    expect(
      resolveCanvasPreviewGeometry({
        mediaType: 'video',
        artifactMetadata: {
          width: 1920,
          height: 1080,
          videoInputMediaFacts: { displayWidth: 1080, displayHeight: 1920 },
        },
      }),
    ).toMatchObject({ width: 144, height: 256 })
  })
  it.each([
    [1, 1],
    [3, 4],
    [4, 3],
    [9, 16],
    [1, 3],
  ])('matches video preview size for %s:%s', (width, height) => {
    const generator = resolveCanvasPreviewGeometry({ mediaType: 'image', requestedRatio: `${width}:${height}` })
    const video = resolveCanvasPreviewGeometry({ mediaType: 'video', requestedRatio: `${width}:${height}` })
    expect(generator).toEqual(video)
    expect(Math.max(generator.width, generator.height)).toBe(256)
  })
  it('bounds extreme tall inputs to the same long edge as videos', () => {
    const preview = resolveCanvasPreviewGeometry({ mediaType: 'image', artifactMetadata: { width: 10, height: 1000 } })
    expect(preview.height).toBe(256)
    expect(preview.width).toBe(3)
  })
  it('sizes pinned result previews from actual pixels rather than a fixed landscape box', () => {
    for (const [width, height] of [
      [1370, 1148],
      [768, 1024],
      [2160, 2160],
    ]) {
      const geometry = resolveCanvasImageResultGeometry({ width, height })
      expect(geometry.preview.width / geometry.preview.height).toBeCloseTo(width! / height!, 12)
      expect(geometry.preview.width).toBe(256)
      expect(geometry.node.width).toBe(geometry.preview.width + 2)
      expect(geometry.node.height).toBe(geometry.preview.height + 81)
    }
  })
  const workflow = createPrimaryWorkflow('geometry', '2026-08-03T00:00:00.000Z')

  it('reserves the PhotoEditor preview and action before the original loads', () => {
    expect(defaultCanvasNodeSize({ id: 'photo', type: 'photocraft_source', position: { x: 0, y: 0 },
      data: { documentId: 'photo', label: 'Poster', sourceRevision: 1 } })).toEqual({ width: 320, height: 344 })
  })

  it('uses compact default preview geometry for every generator node', () => {
    const image = imageNode()
    const video = workflow.nodes.find((node) => node.type === 'video_generation')
    const audio = audioNode()
    if (!video) throw new Error('Expected the primary workflow video node.')

    expect(generatorCanvasNodeGeometry(image)).toEqual(GENERATOR_CANVAS_NODE_SIZES.image_generation)
    expect(defaultCanvasNodeSize(image)).toEqual({ width: 256, height: 256 })
    expect(generatorCanvasNodeGeometry(video)).toEqual(GENERATOR_CANVAS_NODE_SIZES.video_generation)
    expect(defaultCanvasNodeSize(video)).toEqual({ width: 256, height: 144 })
    expect(generatorCanvasNodeGeometry(audio)).toEqual(GENERATOR_CANVAS_NODE_SIZES.audio_generation)
    expect(defaultCanvasNodeSize(audio)).toEqual({ width: 256, height: 132 })
    expect(GENERATOR_CANVAS_NODE_SIZES.image_generation).toEqual({ width: 256, estimatedHeight: 256 })
    expect(GENERATOR_CANVAS_NODE_SIZES.text_generation).toEqual({ width: 360, estimatedHeight: 240 })
    expect(GENERATOR_CANVAS_NODE_SIZES.audio_generation).toEqual({ width: 256, estimatedHeight: 132 })
  })

  it('prefers artifact metadata, then the requested ratio, then media defaults', () => {
    expect(
      resolveCanvasPreviewGeometry({
        mediaType: 'image',
        artifactMetadata: { width: 1600, height: 900 },
        requestedRatio: '1:1',
      }),
    ).toEqual({ width: 256, height: 144, aspectRatio: 16 / 9, source: 'artifact' })

    expect(resolveCanvasPreviewGeometry({ mediaType: 'video', requestedRatio: '9:16' })).toEqual({
      width: 144,
      height: 256,
      aspectRatio: 9 / 16,
      source: 'request',
    })

    expect(resolveCanvasPreviewGeometry({ mediaType: 'audio' })).toEqual({
      width: 256,
      height: 132,
      aspectRatio: 256 / 132,
      source: 'default',
    })
  })

  it('prioritizes image artifact dimensions, then request ratio, then the compact default', () => {
    expect(
      resolveCanvasPreviewGeometry({
        mediaType: 'image',
        artifactMetadata: { width: 1600, height: 800 },
        requestedRatio: '1:1',
      }),
    ).toEqual({ width: 256, height: 128, aspectRatio: 2, source: 'artifact' })

    expect(resolveCanvasPreviewGeometry({ mediaType: 'image', requestedRatio: '16:9' })).toEqual({
      width: 256,
      height: 144,
      aspectRatio: 16 / 9,
      source: 'request',
    })

    expect(resolveCanvasPreviewGeometry({ mediaType: 'image' })).toEqual({
      width: 256,
      height: 256,
      aspectRatio: 1,
      source: 'default',
    })
  })
})


describe('asset original media geometry', () => {
  it.each([[1, 1], [3, 4], [9, 16], [16, 9], [1, 40], [40, 1]])('uses %s:%s for the actual node and media box', (width, height) => {
    const geometry = resolveCanvasAssetGeometry('image', { width, height })
    expect(geometry.preview.width / geometry.preview.height).toBeCloseTo(width / height)
    expect(geometry.node.width).toBe(geometry.preview.width < 80 ? 128 : geometry.preview.width)
    expect(geometry.node.height).toBe(geometry.preview.height + 32 + (geometry.preview.height < 104 ? 48 : 0))
    expect(Math.max(geometry.preview.width, geometry.preview.height)).toBeLessThanOrEqual(512)
  })
  it('prefers rotated display facts and rejects invalid dimensions', () => {
    expect(resolveCanvasAssetGeometry('video', { displayWidth: 1080, displayHeight: 1920, width: 1920, height: 1080 }).preview).toEqual({width: 256, height: 256 * 16 / 9})
    expect(resolveCanvasAssetGeometry('image', { width: NaN, height: 0 }).preview).toEqual({width: 256, height: 256})
  })
})
