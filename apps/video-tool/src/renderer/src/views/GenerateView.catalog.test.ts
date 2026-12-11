import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import * as generateModule from './GenerateView'
import { buildVideoGenerationRequest, resolveRuntimeVideoDraft } from './GenerateView'

const runtimeCatalog = (): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'video-config-id',
      mediaKind: 'video',
      display: { groupLabel: 'Video', modelLabel: 'Visible video model' },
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
      modelConfigId: 'video-unavailable',
      mediaKind: 'video',
      display: { groupLabel: 'Video', modelLabel: 'Unavailable video model' },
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
  retiredModels: [{ modelConfigId: 'retired-video', mediaKind: 'video', label: 'Retired video', state: 'retired' }],
  defaults: { video: 'video-config-id' },
})

const generationSourceFiles = [
  './GenerateView.tsx',
  './generation/useGenerateViewController.tsx',
  './generation/useVideoComposerState.ts',
  './generation/videoGenerationActions.ts',
  './generation/videoGenerationModel.ts',
  './generation/generateViewContracts.ts',
] as const

describe('GenerateView V5 runtime catalog routing', () => {
  it('normalizes legacy video parameters against the newly selected Main capability contract', () => {
    const result = resolveRuntimeVideoDraft(
      {
        modelConfigId: 'video-config-id',
        model: 'old-model',
        resolution: '1080p',
        ratio: '21:9',
        duration: -1,
        generateAudio: true,
        useWebSearch: true,
        returnLastFrame: true,
      },
      runtimeCatalog(),
    )
    expect(result).toMatchObject({
      modelConfigId: 'video-config-id',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      useWebSearch: false,
      returnLastFrame: false,
    })
    expect(resolveRuntimeVideoDraft({ ...result, duration: 99 }, runtimeCatalog()).duration).toBe(8)
  })

  it('builds a request with only the V5 selected model identity and user intent', () => {
    const request = buildVideoGenerationRequest({
      workspaceItemId: 'chat-1',
      videoGenerationMode: 'text_only',
      modelConfigId: 'video-config-id',
      model: 'vendor-video-upstream',
      prompt: 'animate this',
      selectedMedia: [],
      resolution: '720p',
      ratio: '16:9',
      duration: '6',
      generateAudio: false,
      seed: '',
      watermark: false,
      returnLastFrame: false,
      useWebSearch: false,
    })

    expect(request).toMatchObject({
      modelConfigId: 'video-config-id',
      model: 'vendor-video-upstream',
    })
    expect(request).not.toHaveProperty('provider')
  })

  it('preserves an unavailable or retired explicit selection rather than switching providers', () => {
    const current = {
      modelConfigId: 'deleted-model',
      model: 'deleted-upstream',
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: 6,
      generateAudio: false,
      useWebSearch: false,
      returnLastFrame: false,
    }
    expect(resolveRuntimeVideoDraft(current, runtimeCatalog())).toEqual(current)

    const unavailableDefault: ProviderRuntimeCatalogPublicDto = {
      ...runtimeCatalog(),
      defaults: { video: 'video-unavailable' },
    }
    expect(resolveRuntimeVideoDraft(current, unavailableDefault)).toEqual(current)
    expect(resolveRuntimeVideoDraft({ ...current, modelConfigId: 'retired-video' }, runtimeCatalog())).toMatchObject({
      modelConfigId: 'retired-video',
    })
  })

  it('exports complete fixed video option lists', () => {
    const fixedOptions = generateModule as unknown as {
      FIXED_VIDEO_RATIOS?: readonly string[]
      FIXED_VIDEO_RESOLUTIONS?: readonly string[]
      FIXED_VIDEO_DURATIONS?: readonly number[]
    }

    expect(fixedOptions.FIXED_VIDEO_RATIOS).toEqual(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])
    expect(fixedOptions.FIXED_VIDEO_RESOLUTIONS).toEqual(['360p', '540p', '480p', '512p', '720p', '768p', '1080p', '2k', '4k'])
    expect(fixedOptions.FIXED_VIDEO_DURATIONS).toEqual([-1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  })

  it('contains no V4 catalog, profile DTO, connection URL, or retired protocol selection path', () => {
    const source = generationSourceFiles.map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
    expect(source).not.toMatch(
      /MediaCatalogPublicDto|ImageProviderProfilePublicDto|hasApiKey|baseUrl|hoodmagic-openai-video|openai-speech|hoodmagic-speech/iu,
    )
    expect(source).toContain("flattenReadyRuntimeCatalogModels(runtimeCatalog, 'video', 'chat')")
  })
})
