import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  addAudioGenerationNode,
  addImageGenerationNode,
  addTextGenerationNode,
  addVideoGenerationNode,
} from './canvasModelFactories'

const defaults = {
  providerProfileId: 'provider-image',
  modelConfigId: 'model-image',
  size: '1536x2048',
  quality: 'high' as const,
  outputFormat: 'png' as const,
  count: 1,
}

describe('addImageGenerationNode image intent', () => {
  it('persists intent inferred from the legacy display size for a new Canvas node', () => {
    const workflow = addImageGenerationNode(
      createPrimaryWorkflow('image-intent-defaults', '2026-08-10T00:00:00.000Z'),
      { x: 40, y: 80 },
      defaults,
    )
    const node = workflow.nodes.at(-1)

    expect(node).toMatchObject({
      type: 'image_generation',
      data: {
        size: '1536x2048',
        aspectRatio: '3:4',
        resolutionTier: '2k',
      },
    })
  })

  it('preserves an explicit smart intent instead of reinterpreting its display size', () => {
    const workflow = addImageGenerationNode(
      createPrimaryWorkflow('image-smart-intent', '2026-08-10T00:00:00.000Z'),
      { x: 40, y: 80 },
      { ...defaults, aspectRatio: 'smart', resolutionTier: '4k' },
    )
    const node = workflow.nodes.at(-1)

    expect(node).toMatchObject({
      type: 'image_generation',
      data: {
        size: '1536x2048',
        aspectRatio: 'smart',
        resolutionTier: '4k',
      },
    })
  })
})

describe('Canvas generation default labels', () => {
  it('keeps Canvas authoring available before a model is configured without persisting legacy routing', () => {
    const workflow = createPrimaryWorkflow('unconfigured-model-selection', '2026-09-04T00:00:00.000Z')
    const text = addTextGenerationNode(workflow, { x: 0, y: 0 }, { modelConfigId: ' ', providerId: '', model: '' })
    const image = addImageGenerationNode(
      text,
      { x: 40, y: 80 },
      {
        ...defaults,
        providerProfileId: '',
        modelConfigId: '',
      },
    )
    const video = addVideoGenerationNode(
      image,
      { x: 80, y: 160 },
      {
        duration: 5,
        enableWebSearch: false,
        generateAudio: false,
        modelConfigId: ' ',
        ratio: '16:9',
        resolution: '720p',
      },
    )
    const audio = addAudioGenerationNode(
      video,
      { x: 120, y: 240 },
      {
        modelConfigId: ' ',
        providerId: '',
        model: '',
      },
    )

    expect(text.nodes.at(-1)).toMatchObject({
      type: 'text_generation',
      data: { providerId: '', model: '', modelConfigId: '' },
    })
    expect(image.nodes.at(-1)).toMatchObject({
      type: 'image_generation',
      data: { providerProfileId: '', modelConfigId: '' },
    })
    expect(video.nodes.at(-1)).toMatchObject({
      type: 'video_generation',
      data: { modelConfigId: '' },
    })
    expect(audio.nodes.at(-1)).toMatchObject({
      type: 'audio_generation',
      data: { providerId: '', model: '', modelConfigId: '' },
    })
  })

  it('creates canonical unnumbered labels with explicit default semantics for every generator', () => {
    const workflow = createPrimaryWorkflow('canonical-default-labels', '2026-09-03T00:00:00.000Z')
    const text = addTextGenerationNode(
      workflow,
      { x: 0, y: 0 },
      {
        modelConfigId: 'text-config',
        providerId: 'openai',
        model: 'gpt-5.5',
      },
    )
    const image = addImageGenerationNode(text, { x: 40, y: 80 }, defaults)
    const video = addVideoGenerationNode(
      image,
      { x: 80, y: 160 },
      {
        duration: 5,
        enableWebSearch: false,
        generateAudio: false,
        modelConfigId: 'video-config',
        ratio: '16:9',
        resolution: '720p',
      },
    )
    const audio = addAudioGenerationNode(
      video,
      { x: 120, y: 240 },
      {
        modelConfigId: 'audio-config',
        providerId: 'openai',
        model: 'gpt-4o-mini-tts',
      },
    )

    expect(audio.nodes.map((node) => node.data)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Text', labelMode: 'default' }),
        expect.objectContaining({ label: 'Image', labelMode: 'default' }),
        expect.objectContaining({ label: 'Video', labelMode: 'default' }),
        expect.objectContaining({ label: 'Audio', labelMode: 'default' }),
      ]),
    )
  })

  it('creates every new generator in a draft-only namespace that cannot collide with permanent history', () => {
    const workflow = createPrimaryWorkflow('draft-generator-identities', '2026-09-03T00:00:00.000Z')
    const text = addTextGenerationNode(
      workflow,
      { x: 0, y: 0 },
      {
        modelConfigId: 'text-config',
        providerId: 'openai',
        model: 'gpt-5.5',
      },
    )
    const image = addImageGenerationNode(text, { x: 40, y: 80 }, defaults, new Set(['image-1']))
    const video = addVideoGenerationNode(
      image,
      { x: 80, y: 160 },
      {
        duration: 5,
        enableWebSearch: false,
        generateAudio: false,
        modelConfigId: 'video-config',
        ratio: '16:9',
        resolution: '720p',
      },
      new Set(['video-1']),
    )
    const audio = addAudioGenerationNode(
      video,
      { x: 120, y: 240 },
      {
        modelConfigId: 'audio-config',
        providerId: 'openai',
        model: 'gpt-4o-mini-tts',
      },
    )

    expect(audio.nodes.map((node) => node.id)).toEqual(
      expect.arrayContaining(['draft-text-1', 'draft-image-1', 'draft-video-1', 'draft-audio-1']),
    )
    expect(audio.nodes.map((node) => node.id)).not.toContain('image-1')

    const successor = addImageGenerationNode(audio, { x: 160, y: 320 }, defaults, new Set(['image-1']))
    expect(successor.nodes.at(-1)?.id).toBe('draft-image-2')
  })
})

it('creates an explicit unconfigured speech draft for ordinary audio creation', () => {
  const workflow = addAudioGenerationNode(createPrimaryWorkflow('speech-draft', '2026-09-24T00:00:00Z'),
    { x: 1, y: 2 }, { modelConfigId: '', providerId: '', model: '' })
  expect(workflow.nodes.at(-1)).toMatchObject({ type: 'audio_generation', data: { audioIntent: 'speech', modelConfigId: '' } })
})
