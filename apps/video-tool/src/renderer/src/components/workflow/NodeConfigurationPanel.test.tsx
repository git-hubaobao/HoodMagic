import type { WorkflowNode } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NodeConfigurationPanel } from './NodeConfigurationPanel'

const renderNode = (node: WorkflowNode, language: 'zh' | 'en' = 'en'): string =>
  renderToStaticMarkup(createElement(NodeConfigurationPanel, { language, node }))

describe('NodeConfigurationPanel', () => {
  it('shows the complete current text generation configuration', () => {
    const markup = renderNode({
      id: 'text-1',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Text node',
        prompt: 'Write a launch script',
        providerId: 'provider-text',
        model: 'text-model',
        temperature: 0.4,
        maxTokens: 2048,
      },
    })

    expect(markup).toContain('Prompt')
    expect(markup).toContain('Write a launch script')
    expect(markup).toContain('Provider')
    expect(markup).toContain('provider-text')
    expect(markup).toContain('Model')
    expect(markup).toContain('text-model')
    expect(markup).toContain('Temperature')
    expect(markup).toContain('0.4')
    expect(markup).toContain('Max tokens')
    expect(markup).toContain('2048')
  })

  it('shows the complete current video generation configuration', () => {
    const markup = renderNode({
      id: 'video-1',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video node',
        prompt: 'Animate the scene',
        provider: 'volcengine',
        modelConfigId: 'video-config',
        model: 'legacy-model',
        resolution: '1080p',
        ratio: '16:9',
        duration: 10,
        generateAudio: true,
        enableWebSearch: true,
        watermark: false,
        returnLastFrame: true,
        generationMode: 'first_last_frame',
        functionMode: 'video_editor',
      },
    })

    for (const value of [
      'Animate the scene',
      'volcengine',
      'video-config',
      'legacy-model',
      '1080p',
      '16:9',
      '10',
      'first_last_frame',
      'video_editor',
    ]) {
      expect(markup).toContain(value)
    }
    for (const label of [
      'Prompt',
      'Provider',
      'Model configuration',
      'Model',
      'Resolution',
      'Ratio',
      'Duration (seconds)',
      'Generate audio',
      'Web search',
      'Watermark',
      'Return last frame',
      'Generation mode',
      'Function mode',
    ]) {
      expect(markup).toContain(label)
    }
  })

  it('shows the complete current image and audio generation configurations', () => {
    const imageMarkup = renderNode({
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image node',
        prompt: 'Create a poster',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-config',
        size: '1536x1024',
        quality: 'high',
        outputFormat: 'webp',
        count: 3,
        functionMode: 'image_editor',
      },
    })
    const audioMarkup = renderNode({
      id: 'audio-1',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio node',
        prompt: 'Read the script',
        providerId: 'audio-provider',
        model: 'audio-model',
        voice: 'alloy',
        responseFormat: 'wav',
        speed: 1.25,
      },
    })

    expect(imageMarkup).not.toContain('1536x1024')
    for (const value of [
      'Create a poster',
      'image-provider',
      'image-config',
      '3:2',
      'high',
      'webp',
      '3',
      'image_editor',
    ]) {
      expect(imageMarkup).toContain(value)
    }
    for (const label of [
      'Provider profile',
      'Model configuration',
      'Size',
      'Quality',
      'Format',
      'Count',
      'Function mode',
    ]) {
      expect(imageMarkup).toContain(label)
    }
    for (const value of ['Read the script', 'audio-provider', 'audio-model', 'alloy', 'wav', '1.25']) {
      expect(audioMarkup).toContain(value)
    }
    for (const label of ['Provider', 'Model', 'Voice', 'Format', 'Speed']) {
      expect(audioMarkup).toContain(label)
    }
  })

  it('uses the localized unavailable label for missing legacy configuration', () => {
    const markup = renderNode(
      {
        id: 'video-legacy',
        type: 'video_generation',
        position: { x: 0, y: 0 },
        data: {
          label: '旧视频节点',
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          enableWebSearch: false,
          watermark: false,
          returnLastFrame: false,
        },
      },
      'zh',
    )

    expect(markup).toContain('不可用')
    expect(markup).not.toContain('—')
  })
})
