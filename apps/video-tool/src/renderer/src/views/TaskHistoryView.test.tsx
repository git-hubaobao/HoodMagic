import { readFileSync } from 'node:fs'
import type { UsageRecord } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import { TaskHistoryView } from './TaskHistoryView'

const source = ['./TaskHistoryView.tsx', './TaskHistoryVideoRow.tsx', './taskHistorySupport.ts']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

const task = (
  id: string,
  status: VideoTask['status'] = 'succeeded',
  overrides: Partial<VideoTask> = {},
): VideoTask => ({
  id,
  provider: 'hoodmagic',
  providerTaskId: `provider-${id}`,
  status,
  model: `historical-task-model-${id}`,
  ...(status === 'succeeded' ? { videoUrl: `https://video.example/${id}.mp4` } : {}),
  createdAt: '2026-07-17T08:00:00.000Z',
  updatedAt: '2026-07-17T08:01:00.000Z',
  ...overrides,
})

const usage = (taskId: string, overrides: Partial<Extract<UsageRecord, { mediaKind: 'video' }>> = {}): UsageRecord => ({
  id: `usage-${taskId}`,
  taskId,
  mediaKind: 'video',
  operation: 'text_to_video',
  providerProfileId: 'private-provider-id',
  providerNameSnapshot: 'Provider Snapshot',
  modelConfigId: 'private-model-config-id',
  upstreamModelSnapshot: 'upstream-model-snapshot',
  status: 'succeeded',
  tokenAccuracy: 'exact',
  completionTokens: 108_900,
  totalTokens: 108_901,
  tokenSource: 'provider_usage',
  reconciliationWarnings: ['total_completion_tokens_mismatch'],
  tokenEstimateSnapshot: { draftMode: 'off', minimumFloorRequired: false },
  createdAt: '2026-07-17T08:00:00.000Z',
  completedAt: '2026-07-17T08:00:12.000Z',
  ...overrides,
})

const render = (
  tasks: readonly VideoTask[],
  usageRecords: readonly UsageRecord[] = [],
  language: 'zh' | 'en' = 'en',
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto = {
    schemaVersion: 1,
    models: [],
    retiredModels: [],
    defaults: {},
  },
): string =>
  renderToStaticMarkup(
    createElement(TaskHistoryView, {
      tasks,
      imageTasks: [],
      imageArtifacts: [],
      usageRecords,
      providerRuntimeCatalog,
      language,
      onRefreshTasks: async () => undefined,
      onCopy: async () => undefined,
      onDownloadTask: async () => undefined,
      onCancelTask: async () => undefined,
      onDeleteTask: async () => undefined,
      onDownloadImageArtifact: async () => ({ cancelled: true }),
      onCancelImageTask: async () => undefined,
      onDeleteImageTask: async () => undefined,
      onToast: () => undefined,
      onError: () => undefined,
    }),
  )

const providerRuntimeCatalog = (
  _providerId: string,
  providerName: string,
  upstreamModel: string,
): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'configured-video-model',
      mediaKind: 'video',
      display: { groupLabel: providerName, modelLabel: upstreamModel },
      capabilities: {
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
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { video: 'configured-video-model' },
})

describe('TaskHistoryView compact video rows', () => {
  it('renders four visible data columns with a labelled action cell', () => {
    const markup = render([task('compact')], [usage('compact')])

    expect(markup.match(/<th\b/gu)).toHaveLength(4)
    expect(markup.match(/<td\b/gu)).toHaveLength(5)
    expect(markup).toContain('class="row-actions task-row-actions"')
    expect(markup).toContain('aria-label="Actions"')
    expect(markup).not.toContain('<th scope="col">Actions</th>')
  })

  it('shows only the provider and upstream model snapshot in the model cell', () => {
    const markup = render([task('snapshot')], [usage('snapshot')])

    expect(markup).toContain('Provider Snapshot')
    expect(markup).toContain('upstream-model-snapshot')
    expect(markup).not.toContain('private-provider-id')
    expect(markup).not.toContain('private-model-config-id')
    expect(markup).not.toContain('Exact completion Tokens')
    expect(markup).not.toContain('Provider total Tokens')
  })

  it('uses the provider name entered in settings instead of stored identifiers', () => {
    const configuredProviderId = 'b2314f11-c7f3-4417-9ab1-59fb4d797cb4'
    const configuredProviderName = 'Configured HoodMagic'
    const upstreamModel = 'doubao-seedance-2-0-260128'
    const currentTask = task('configured-name', 'succeeded', {
      providerProfileId: configuredProviderId,
      modelConfigId: 'configured-video-model',
      upstreamModel,
    })
    const markup = render(
      [currentTask],
      [
        usage(currentTask.id, {
          providerProfileId: configuredProviderId,
          providerNameSnapshot: configuredProviderId,
          modelConfigId: 'configured-video-model',
          upstreamModelSnapshot: upstreamModel,
        }),
      ],
      'en',
      providerRuntimeCatalog(configuredProviderId, configuredProviderName, upstreamModel),
    )

    expect(markup).toContain(configuredProviderName)
    expect(markup).not.toContain(configuredProviderId)
  })

  it('shows one timestamp plus elapsed seconds and localized compact results', () => {
    const en = render([task('en')], [usage('en')])
    const zh = render([task('zh')], [usage('zh')], 'zh')

    expect(en).toContain('Duration: 12s')
    expect(en).toContain('Generated 1 video result(s)')
    expect(en).not.toContain('Completed ')
    expect(zh).toContain('\u8017\u65f6 12 \u79d2')
    expect(zh).toContain('\u751f\u6210 1 \u4e2a\u89c6\u9891\u7ed3\u679c')
  })

  it('reduces active, failed, and cancelled results to one safe summary', () => {
    const markup = render([
      task('running', 'running'),
      task('failed', 'failed', {
        error: { message: 'Provider rejected the prompt.' },
      }),
      task('cancelled', 'cancelled'),
    ])

    expect(markup).toContain('Generating')
    expect(markup).toContain('Generation failed: Provider rejected the prompt.')
    expect(markup).toContain('Generation failed: Task cancelled')
    expect(markup).not.toContain('Token record unavailable')
  })

  it('keeps local-result actions without adding save details back into the result cell', () => {
    const failedSave = task('failed-local-save', 'succeeded', {
      localSaveStatus: 'failed',
      localSaveError: { message: 'private provider URL must not be rendered' },
    })
    const markup = render([failedSave])

    expect(markup).toContain('title="Retry local save"')
    expect(markup).toContain('Generated 1 video result(s)')
    expect(markup).not.toContain('private provider URL')
    expect(source).toContain('task.localFileUrl ?? task.videoUrl')
    expect(source).toMatch(/disabled=\{!task\.videoUrl\s*&&\s*!task\.localFilePath\}/u)
    expect(source).not.toContain('task.localSaveError')
  })

  it('keeps a retired historical task visible while showing the stable non-retry reason', () => {
    const retired = task('retired', 'failed', {
      modelConfigId: 'retired-video-model',
      error: { message: 'obsolete provider response should not replace the stable reason' },
    })
    const catalog: ProviderRuntimeCatalogPublicDto = {
      schemaVersion: 1,
      models: [],
      retiredModels: [
        {
          modelConfigId: 'retired-video-model',
          mediaKind: 'video',
          label: 'Retired video',
          state: 'retired',
        },
      ],
      defaults: {},
    }

    const markup = render([retired], [], 'en', catalog)
    expect(markup).toContain('model_protocol_retired')
    expect(markup).toContain('historical-task-model-retired')
    expect(source).toContain('isTaskHistoryModelRetired')
  })
})
