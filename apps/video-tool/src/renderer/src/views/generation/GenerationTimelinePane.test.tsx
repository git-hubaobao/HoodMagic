import type { ImageTask } from '@hoodmagic/image-core'
import type { VideoTask } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/providerConfigurationV5Contracts'
import { GenerationTimelinePane } from './GenerationTimelinePane'
import type { GenerateViewController } from './useGenerateViewController'

vi.mock('../../features/usage/useChatGenerationSourceFocus', () => ({ useChatGenerationSourceFocus: () => undefined }))

const image: ImageTask = {
  id: 'original-image',
  type: 'image_generation',
  status: 'succeeded',
  createdAt: '2026-10-04T00:00:00Z',
  updatedAt: '2026-10-04T00:00:00Z',
  request: {
    providerProfileId: 'original-profile',
    modelConfigId: 'exact-image-config',
    upstreamModelSnapshot: 'ep-opaque-image-technical-id',
    configurationFingerprint: '',
    prompt: 'Original image prompt',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'original-chat' },
  },
}
const video: VideoTask = {
  id: 'original-video',
  conversationId: 'original-chat',
  provider: 'hoodmagic',
  modelConfigId: 'exact-video-config',
  upstreamModel: 'ep-opaque-video-technical-id',
  model: 'ep-opaque-video-technical-id',
  status: 'succeeded',
  prompt: 'Original video prompt',
  createdAt: '2026-10-04T00:00:01Z',
  updatedAt: '2026-10-04T00:00:01Z',
}
const catalog = (
  rows: Array<{ id: string; kind: 'image' | 'video'; label: string }>,
): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: rows.map((row): ProviderRuntimeCatalogPublicDto['models'][number] => {
    const common = {
      modelConfigId: row.id,
      display: { groupLabel: 'Safe provider display', modelLabel: row.label },
      readiness: 'unavailable' as const,
      surfaces: { chat: 'unavailable' as const, canvas: 'unavailable' as const },
    }
    return row.kind === 'image'
      ? {
          ...common,
          mediaKind: 'image',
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
        }
      : {
          ...common,
          mediaKind: 'video',
          capabilities: {
            operations: { text_only: 'ready', edit: 'unsupported' },
            supportedResolutions: ['720p'],
            supportedRatios: ['16:9'],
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
        }
  }),
  defaults: { image: 'unrelated-image-default', video: 'unrelated-video-default' },
  retiredModels: [],
})

const renderTimeline = (
  configuration: ProviderRuntimeCatalogPublicDto,
  task: VideoTask = video,
  language: 'zh' | 'en' = 'en',
) => {
  const entries = [
    { kind: 'image', id: image.id, createdAt: image.createdAt, task: image },
    { kind: 'video', id: task.id, createdAt: task.createdAt, task },
  ]
  const command = vi.fn()
  const controller = {
    providerRuntimeCatalog: configuration,
    language,
    workspaceItemId: 'original-chat',
    timeline: entries,
    messageGroups: [{ key: 'today', label: 'Today', entries }],
    imageArtifacts: [],
    effectiveImageProfiles: [],
    messageAreaRef: { current: null },
    pinnedToBottomRef: { current: false },
    sharedHistory: { error: undefined, hasMore: false, refresh: command },
    api: { regenerateImageTask: command, regenerateVideoTask: command },
    onError: command,
    onToast: command,
    onCancelImageTask: command,
    downloadImageArtifact: command,
    onAddImageArtifactToCanvas: command,
    stageImageArtifact: command,
    onCopy: command,
    onCancelTask: command,
    onDownloadTask: command,
    onImageTaskCreated: command,
    onRefreshTasks: command,
    updateMessageScrollState: command,
    showBackToBottom: false,
    text: { messageStream: { backToBottom: 'Back to bottom' } },
  } as unknown as GenerateViewController
  const markup = renderToStaticMarkup(<GenerationTimelinePane controller={controller} />)
  expect(command).not.toHaveBeenCalled()
  return markup
}

describe('real Timeline model display props', () => {
  it('uses exact safe catalog labels for historical tasks, including unavailable models, without changing identities', () => {
    const before = JSON.stringify({ image, video })
    const markup = renderTimeline(
      catalog([
        { id: 'exact-image-config', kind: 'image', label: 'Original image model display' },
        { id: 'exact-video-config', kind: 'video', label: 'Original video model display' },
        { id: 'unrelated-image-default', kind: 'image', label: 'Do not select this image' },
        { id: 'unrelated-video-default', kind: 'video', label: 'Do not select this video' },
      ]),
    )
    expect(markup).toContain('Original image model display')
    expect(markup).toContain('Original video model display')
    expect(markup).not.toContain('ep-opaque-image-technical-id')
    expect(markup).not.toContain('ep-opaque-video-technical-id')
    expect(markup).not.toContain('Do not select this')
    expect(JSON.stringify({ image, video })).toBe(before)
  })

  it('prefers the original saved video display snapshot over a renamed current model', () => {
    const markup = renderTimeline(
      catalog([{ id: 'exact-video-config', kind: 'video', label: 'Renamed current model' }]),
      { ...video, model: 'Original saved model display' },
    )
    expect(markup).toContain('Original saved model display')
    expect(markup).not.toContain('Renamed current model')
  })

  it.each(['zh', 'en'] as const)(
    'does not substitute a wrong-kind/default model or expose technical IDs in %s',
    (language) => {
      const markup = renderTimeline(
        catalog([
          { id: 'exact-image-config', kind: 'video', label: 'Wrong image kind' },
          { id: 'exact-video-config', kind: 'image', label: 'Wrong video kind' },
          { id: 'unrelated-image-default', kind: 'image', label: 'Wrong default' },
        ]),
        video,
        language,
      )
      expect(markup).toContain(language === 'zh' ? '原图片模型' : 'Original image model')
      expect(markup).toContain(language === 'zh' ? '原视频模型' : 'Original video model')
      expect(markup).not.toContain('Wrong')
      expect(markup).not.toContain('ep-opaque-')
    },
  )

  it('uses the exact retired video display label without inventing a current execution capability', () => {
    const configuration = catalog([])
    const markup = renderTimeline({
      ...configuration,
      retiredModels: [
        {
          modelConfigId: 'exact-video-config',
          mediaKind: 'video',
          label: 'Saved retired video display',
          state: 'retired',
        },
      ],
    })
    expect(markup).toContain('Saved retired video display')
    expect(markup).not.toContain('ep-opaque-video-technical-id')
  })
})
