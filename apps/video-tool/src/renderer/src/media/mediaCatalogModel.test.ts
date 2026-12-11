import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import {
  findReadyRuntimeCatalogModel,
  flattenReadyRuntimeCatalogModels,
  runtimeCatalogDefaultModelId,
  runtimeCatalogVideoCapabilities,
} from './mediaCatalogModel'

const runtimeCatalog = (): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'video-a',
      mediaKind: 'video',
      display: { groupLabel: 'Video', modelLabel: 'Video A' },
      capabilities: {
        supportedResolutions: ['720p'],
        supportedRatios: ['16:9'],
        durationMin: 4,
        durationMax: 8,
        allowSmartDuration: false,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: false,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
    {
      modelConfigId: 'image-unavailable',
      mediaKind: 'image',
      display: { groupLabel: 'Image', modelLabel: 'Image A' },
      capabilities: {
        textToImage: true,
        referenceImage: false,
        maskedEdit: false,
        maxReferenceImages: 0,
        supportedSizes: ['1024x1024'],
        supportedQualities: ['auto'],
        supportedFormats: ['png'],
        maxOutputCount: 1,
      },
      readiness: 'unavailable',
      surfaces: { chat: 'unavailable', canvas: 'unavailable' },
    },
    {
      modelConfigId: 'video-runtime-unavailable',
      mediaKind: 'video',
      display: { groupLabel: 'Video', modelLabel: 'Unavailable video' },
      capabilities: {
        supportedResolutions: [],
        supportedRatios: [],
        durationMin: 5,
        durationMax: 5,
        allowSmartDuration: false,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: false,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
      readiness: 'unavailable',
      surfaces: { chat: 'unavailable', canvas: 'unavailable' },
    },
  ],
  retiredModels: [{ modelConfigId: 'retired-audio', mediaKind: 'audio', label: 'Retired Audio', state: 'retired' }],
  defaults: { video: 'video-a' },
})

describe('renderer runtime catalog model', () => {
  it('selects only Main-ready models for the requested surface', () => {
    const catalog = runtimeCatalog()

    expect(flattenReadyRuntimeCatalogModels(catalog, 'video').map(({ model }) => model.modelConfigId)).toEqual([
      'video-a',
    ])
    expect(flattenReadyRuntimeCatalogModels(catalog, 'image')).toEqual([])
    expect(findReadyRuntimeCatalogModel(catalog, 'video-a', 'video')?.model.modelConfigId).toBe('video-a')
    expect(findReadyRuntimeCatalogModel(catalog, 'retired-audio', 'audio')).toBeUndefined()
  })

  it('reads the explicit default without selecting an unavailable replacement', () => {
    const catalog = runtimeCatalog()
    expect(runtimeCatalogDefaultModelId(catalog, 'video')).toBe('video-a')

    const unavailableDefault: ProviderRuntimeCatalogPublicDto = {
      ...catalog,
      defaults: { video: 'video-runtime-unavailable' },
    }
    expect(
      findReadyRuntimeCatalogModel(
        unavailableDefault,
        runtimeCatalogDefaultModelId(unavailableDefault, 'video'),
        'video',
      ),
    ).toBeUndefined()
  })

  it('projects ready video capabilities without provider binding material', () => {
    const selected = findReadyRuntimeCatalogModel(runtimeCatalog(), 'video-a', 'video')
    expect(selected).toBeDefined()
    if (!selected) throw new Error('Expected the safe video model.')

    expect(runtimeCatalogVideoCapabilities(selected)).toMatchObject({
      model: 'Video A',
      durationMin: 4,
      durationMax: 8,
    })
  })

  it('contains no provider topology, connection values, or retired protocol executors', () => {
    const source = readFileSync(new URL('./mediaCatalogModel.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(
      /MediaCatalogPublicDto|ImageProviderProfilePublicDto|providerProfiles|providerConnections|providerConnectionId|adapterId|contractVersion|capabilitySchemaId|baseUrl|credentialBindingId|signedUrl|hoodmagic-openai-video|openai-speech|hoodmagic-speech/iu,
    )
  })
})
