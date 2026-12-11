import { describe, expect, it } from 'vitest'

import { textGenerationInputLimits } from './shared/types/workflow'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'

const identifier = (value: number): string => value.toString(16).padStart(64, '0')

const imageAttachment = (ordinal: number) => {
  const inputId = identifier(ordinal)
  return {
    kind: 'image' as const,
    inputId,
    contentHash: inputId,
    contentIdentity: `sha256:${inputId}`,
    name: `reference-${ordinal}.png`,
    mimeType: 'image/png' as const,
    width: 1,
    height: 1,
    sizeBytes: 1,
  }
}

const markdownAttachment = (ordinal: number, characterCount: number) => {
  const inputId = identifier(ordinal)
  return {
    kind: 'markdown' as const,
    inputId,
    contentHash: inputId,
    contentIdentity: `sha256:${inputId}`,
    name: `context-${ordinal}.md`,
    sizeBytes: 1,
    characterCount,
  }
}

const textNode = (attachments: readonly object[]) => ({
  id: 'text-node',
  type: 'text_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Generate a concise revision.',
    providerId: 'provider-1',
    model: 'model-1',
    temperature: 0.5,
    maxTokens: 256,
    attachments,
  },
})

const audioNode = (overrides: Record<string, unknown> = {}) => ({
  id: 'audio-node',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio',
    labelMode: 'default',
    prompt: 'Read this scene.',
    providerId: 'provider-audio',
    model: 'model-audio',
    voice: 'alloy',
    responseFormat: 'mp3',
    speed: 1.25,
    ...overrides,
  },
})

describe('sanitizeWorkflowNodeValue text attachments', () => {
  it('accepts sixteen attachments but rejects a seventeenth attachment', () => {
    const supported = Array.from({ length: textGenerationInputLimits.maxAttachments }, (_value, index) =>
      imageAttachment(index + 1),
    )
    expect(sanitizeWorkflowNodeValue(textNode(supported))).toMatchObject({
      node: { type: 'text_generation', data: { attachments: supported } },
    })

    expect(sanitizeWorkflowNodeValue(textNode([...supported, imageAttachment(17)]))).toEqual({ code: 'invalid_node' })
  })

  it('enforces Markdown count and cumulative character limits before workflow persistence', () => {
    const allowed = Array.from({ length: textGenerationInputLimits.maxMarkdownAttachments }, (_value, index) =>
      markdownAttachment(index + 1, 250_000),
    )
    expect(sanitizeWorkflowNodeValue(textNode(allowed))).toMatchObject({
      node: { type: 'text_generation', data: { attachments: allowed } },
    })

    expect(sanitizeWorkflowNodeValue(textNode([...allowed, markdownAttachment(9, 1)]))).toEqual({
      code: 'invalid_node',
    })
    expect(
      sanitizeWorkflowNodeValue(
        textNode(
          Array.from({ length: textGenerationInputLimits.maxMarkdownAttachments }, (_value, index) =>
            markdownAttachment(index + 20, 250_001),
          ),
        ),
      ),
    ).toEqual({ code: 'invalid_node' })
  })
})

describe('sanitizeWorkflowNodeValue audio generation parameters', () => {
  it('retains legacy OpenAI Speech fields without destructive migration', () => {
    const node = audioNode()

    expect(sanitizeWorkflowNodeValue(node)).toEqual({ node })
  })

  it('accepts a provider-neutral primitive parameterState without legacy fields', () => {
    const node = audioNode({
      parameterState: {
        schemaId: 'volcengine_audio_generation_v1',
        values: {
          format: 'mp3',
          sampleRate: 44_100,
          speechRate: 1.25,
          enableSubtitle: true,
        },
      },
    })
    const { voice: _voice, responseFormat: _responseFormat, speed: _speed, ...genericData } = node.data
    const genericNode = { ...node, data: genericData }

    expect(sanitizeWorkflowNodeValue(genericNode)).toEqual({ node: genericNode })
  })

  it('round-trips independent music lyrics and per-mode drafts without putting lyrics in parameterState', () => {
    const node = audioNode({
      audioIntent: 'music',
      audioContent: {
        lyrics: '[Verse]\n' + '夜色里的旋律\n'.repeat(420),
        instrumental: false,
        musicInputMode: 'lyrics',
        modePrompts: { speech: '朗读旧稿', sound: '雨夜环境声', music: '温柔的爵士' },
      },
    })
    expect(sanitizeWorkflowNodeValue(node)).toEqual({ node })
    expect(sanitizeWorkflowNodeValue(audioNode({
      audioIntent: 'music',
      audioContent: { lyrics: 'a'.repeat(12_001), instrumental: false, musicInputMode: 'lyrics' },
    }))).toEqual({ code: 'invalid_node' })
  })

  it.each([
    ['unknown state field', { parameterState: { schemaId: 'openai_speech_v1', values: {}, provider: 'unsafe' } }],
    ['invalid schema key', { parameterState: { schemaId: 'openai-speech-v1', values: {} } }],
    ['invalid parameter key', { parameterState: { schemaId: 'openai_speech_v1', values: { 'bad-key': 'mp3' } } }],
    ['nested object value', { parameterState: { schemaId: 'openai_speech_v1', values: { format: { value: 'mp3' } } } }],
    ['array value', { parameterState: { schemaId: 'openai_speech_v1', values: { format: ['mp3'] } } }],
    ['URL value', { parameterState: { schemaId: 'openai_speech_v1', values: { format: 'https://provider.invalid' } } }],
    ['path value', { parameterState: { schemaId: 'openai_speech_v1', values: { format: 'C:\\secret\\audio.mp3' } } }],
    ['credential key', { parameterState: { schemaId: 'openai_speech_v1', values: { token: 'provider-secret' } } }],
    ['Base64-looking value', { parameterState: { schemaId: 'openai_speech_v1', values: { blob: 'A'.repeat(64) } } }],
    [
      'too many values',
      {
        parameterState: {
          schemaId: 'openai_speech_v1',
          values: Object.fromEntries(Array.from({ length: 17 }, (_value, index) => [`value${index}`, index])),
        },
      },
    ],
    ['overlong string', { parameterState: { schemaId: 'openai_speech_v1', values: { format: 'm'.repeat(257) } } }],
    [
      'oversized serialized state',
      {
        parameterState: {
          schemaId: 'openai_speech_v1',
          values: Object.fromEntries(Array.from({ length: 16 }, (_value, index) => [`value${index}`, 'm'.repeat(256)])),
        },
      },
    ],
    ['non-finite number', { parameterState: { schemaId: 'openai_speech_v1', values: { speechRate: Number.NaN } } }],
  ])('rejects %s', (_label, override) => {
    expect(sanitizeWorkflowNodeValue(audioNode(override))).toEqual({ code: 'invalid_node' })
  })

  it('rejects partial legacy state instead of treating it as generic parameters', () => {
    const node = audioNode()
    const { responseFormat: _responseFormat, ...withoutResponseFormat } = node.data

    expect(sanitizeWorkflowNodeValue({ ...node, data: withoutResponseFormat })).toEqual({ code: 'invalid_node' })
    expect(sanitizeWorkflowNodeValue(audioNode({ voice: undefined, responseFormat: undefined, speed: 1 }))).toEqual({
      code: 'invalid_node',
    })
  })
})

describe('sanitizeWorkflowNodeValue unconfigured generators', () => {
  it('preserves an explicit empty modelConfigId only for unconfigured new generators', () => {
    const text = {
      id: 'text-unconfigured',
      type: 'text_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Text',
        labelMode: 'default',
        prompt: '',
        providerId: '',
        model: '',
        modelConfigId: '',
        temperature: 0.7,
        maxTokens: 256,
      },
    }
    const audio = {
      id: 'audio-unconfigured',
      type: 'audio_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Audio',
        labelMode: 'default',
        prompt: '',
        providerId: '',
        model: '',
        modelConfigId: '',
      },
    }
    const video = {
      id: 'video-unconfigured',
      type: 'video_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Video',
        labelMode: 'default',
        modelConfigId: '',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    }

    expect(sanitizeWorkflowNodeValue(text)).toEqual({ node: text })
    expect(sanitizeWorkflowNodeValue(audio)).toEqual({ node: audio })
    expect(sanitizeWorkflowNodeValue(video)).toEqual({ node: video })
    expect(
      sanitizeWorkflowNodeValue({
        ...text,
        data: { ...text.data, providerId: 'legacy-provider', model: 'legacy-model' },
      }),
    ).toEqual({ code: 'invalid_node' })
    expect(
      sanitizeWorkflowNodeValue({
        ...audio,
        data: { ...audio.data, providerId: 'legacy-provider', model: 'legacy-model' },
      }),
    ).toEqual({ code: 'invalid_node' })
    expect(
      sanitizeWorkflowNodeValue({
        ...video,
        data: { ...video.data, provider: 'volcengine', model: 'legacy-model' },
      }),
    ).toEqual({ code: 'invalid_node' })
  })

  it('canonicalizes missing legacy text and audio routing fields for configured V5 nodes', () => {
    const text = {
      id: 'text-configured',
      type: 'text_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Text',
        prompt: 'Use the configured text model.',
        modelConfigId: 'text-model-config',
        temperature: 0.7,
        maxTokens: 256,
      },
    }
    const audio = {
      id: 'audio-configured',
      type: 'audio_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Audio',
        prompt: 'Use the configured audio model.',
        modelConfigId: 'audio-model-config',
      },
    }

    expect(sanitizeWorkflowNodeValue(text)).toMatchObject({
      node: {
        type: 'text_generation',
        data: { providerId: '', model: '', modelConfigId: 'text-model-config' },
      },
    })
    expect(sanitizeWorkflowNodeValue(audio)).toMatchObject({
      node: {
        type: 'audio_generation',
        data: { providerId: '', model: '', modelConfigId: 'audio-model-config' },
      },
    })
  })

  it('canonicalizes a missing legacy image profile identity while preserving the V5 modelConfigId identity', () => {
    const node = {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Image 1',
        prompt: '',
        providerProfileId: '',
        modelConfigId: '',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
    }

    expect(sanitizeWorkflowNodeValue(node)).toEqual({
      node: {
        ...node,
        data: { ...node.data, label: 'Image', labelMode: 'default' },
      },
    })
    expect(
      sanitizeWorkflowNodeValue({
        ...node,
        data: { ...node.data, providerProfileId: 'provider-1' },
      }),
    ).toEqual({ code: 'invalid_image_node' })
    expect(
      sanitizeWorkflowNodeValue({
        ...node,
        data: (() => {
          const { providerProfileId: _legacyProviderProfileId, ...data } = node.data
          return { ...data, modelConfigId: 'image-model-config' }
        })(),
      }),
    ).toEqual({
      node: {
        ...node,
        data: {
          ...node.data,
          label: 'Image',
          labelMode: 'default',
          modelConfigId: 'image-model-config',
        },
      },
    })
  })

  it('persists paired image aspect-ratio and resolution-tier intent', () => {
    const node = {
      id: 'image-intent',
      type: 'image_generation',
      position: { x: 20, y: 40 },
      data: {
        label: 'Image intent',
        prompt: '',
        providerProfileId: 'provider-1',
        modelConfigId: 'model-1',
        aspectRatio: '3:4',
        resolutionTier: '2k',
        size: '1536x2048',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
    }

    expect(sanitizeWorkflowNodeValue(node)).toEqual({
      node: {
        ...node,
        data: { ...node.data, labelMode: 'custom' },
      },
    })
    expect(sanitizeWorkflowNodeValue({ ...node, data: { ...node.data, aspectRatio: 'wide' } })).toEqual({
      code: 'invalid_image_node',
    })
    const { resolutionTier: _resolutionTier, ...unpairedData } = node.data
    expect(sanitizeWorkflowNodeValue({ ...node, data: unpairedData })).toEqual({ code: 'invalid_image_node' })
  })
})

describe('sanitizeWorkflowNodeValue image editor invocation inputs', () => {
  const contentHash = identifier(700)
  const imageNode = (invocationInputs: unknown, overrides: Record<string, unknown> = {}) => ({
    id: 'image-editor',
    type: 'image_generation',
    position: { x: 20, y: 40 },
    data: {
      label: 'Image editor',
      prompt: 'Remove the background.',
      providerProfileId: 'provider-1',
      modelConfigId: 'model-1',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
      functionMode: 'image_editor',
      invocationInputs,
      ...overrides,
    },
  })
  const managedInput = (role: 'image' | 'mask', order: number, ordinal = 700) => {
    const inputId = identifier(ordinal)
    return {
      kind: 'managed_input' as const,
      role,
      order,
      inputId,
      contentHash: inputId,
      contentIdentity: `sha256:${inputId}`,
      mimeType: 'image/png' as const,
      width: 640,
      height: 480,
      sizeBytes: 1_024,
    }
  }

  it.each([
    [
      'asset',
      {
        kind: 'asset',
        role: 'image',
        order: 0,
        contentIdentity: `sha256:${contentHash}`,
        assetId: 'asset-1',
      },
    ],
    [
      'generation artifact',
      {
        kind: 'generation_artifact',
        role: 'image',
        order: 0,
        contentIdentity: `sha256:${contentHash}`,
        artifactId: 'artifact-1',
        runId: 'run-1',
        contentHash,
      },
    ],
    [
      'legacy artifact',
      {
        kind: 'legacy_artifact',
        role: 'image',
        order: 0,
        contentIdentity: `sha256:${contentHash}`,
        legacyArtifactId: 'legacy-artifact-1',
        contentHash,
      },
    ],
    ['managed input', managedInput('image', 0)],
  ])('persists a durable %s invocation input', (_label, input) => {
    const node = imageNode([input], { editSizeOverride: '1536x1024' })
    const result = sanitizeWorkflowNodeValue(node)

    expect(result).toMatchObject({ node })
    if (!('node' in result) || result.node.type !== 'image_generation') return
    expect(Object.isFrozen(result.node.data.invocationInputs)).toBe(true)
    expect(Object.isFrozen(result.node.data.invocationInputs?.[0])).toBe(true)
  })

  it('accepts an image followed by a final mask', () => {
    const node = imageNode([managedInput('image', 0), managedInput('mask', 1, 701)])

    expect(sanitizeWorkflowNodeValue(node)).toMatchObject({ node })
  })

  it('rejects transport fields, invalid identities, and invalid fixed edit sizes', () => {
    const withUrl = managedInput('image', 0)
    expect(sanitizeWorkflowNodeValue(imageNode([{ ...withUrl, url: 'https://provider.invalid/image' }]))).toEqual({
      code: 'invalid_image_node',
    })
    expect(
      sanitizeWorkflowNodeValue(
        imageNode([{ ...withUrl, contentIdentity: 'https://provider.invalid/image', contentHash: 'b'.repeat(64) }]),
      ),
    ).toEqual({ code: 'invalid_image_node' })
    expect(
      sanitizeWorkflowNodeValue(imageNode([withUrl], { editSizeOverride: 'https://provider.invalid/image' })),
    ).toEqual({
      code: 'invalid_image_node',
    })
  })

  it('requires image order zero and an optional final mask at order one', () => {
    expect(sanitizeWorkflowNodeValue(imageNode([managedInput('mask', 0)]))).toEqual({ code: 'invalid_image_node' })
    expect(
      sanitizeWorkflowNodeValue(
        imageNode([managedInput('image', 0), managedInput('mask', 1), managedInput('image', 2)]),
      ),
    ).toEqual({ code: 'invalid_image_node' })
    expect(sanitizeWorkflowNodeValue(imageNode([managedInput('image', 0), managedInput('mask', 0, 701)]))).toEqual({
      code: 'invalid_image_node',
    })
  })
})


describe('durable material conversion origin', () => {
 const original = { id: 'image', type: 'image_generation', position: {x: 1, y: 2}, data: { label: 'Draft', prompt: 'unsent prompt', providerProfileId: 'provider', modelConfigId: 'model', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 } }
 const material = () => ({id:'image',type:'image_asset',position:{x:1,y:2},data:{assetId:'asset',assetUrl:'asset://asset',name:'Draft',status:'Active',namespace:'public'},materialOrigin:{node:original,incomingEdges:[]}})
 it('round-trips unexecuted parameters with a material node',()=>{expect(sanitizeWorkflowNodeValue(JSON.parse(JSON.stringify(material())))).toMatchObject({node:{materialOrigin:{node:original,incomingEdges:[]}}})})
 it('rejects foreign identity, different media and recursive origin',()=>{
  expect(sanitizeWorkflowNodeValue({...material(),materialOrigin:{node:{...original,id:'foreign'},incomingEdges:[]}})).toHaveProperty('code','invalid_node')
  expect(sanitizeWorkflowNodeValue({...material(),materialOrigin:{node:{...original,materialOrigin:material()},incomingEdges:[]}})).toHaveProperty('code','invalid_node')
  expect(sanitizeWorkflowNodeValue({...material(),materialOrigin:{node:original,incomingEdges:[{id:'edge',sourceNodeId:'source',targetNodeId:'foreign',sourceHandle:'image',targetHandle:'referenceImages',order:0}]}})).toHaveProperty('code','invalid_node')
 })
})
