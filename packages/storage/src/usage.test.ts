import { describe, expect, it } from 'vitest'

import type { ImageProviderProfile, ImageTask } from '@hoodmagic/image-core'
import {
  VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY,
  createVideoTokenEstimateSnapshot,
  type VideoTask,
} from '@hoodmagic/video-core'

import {
  backfillUsageRecords,
  estimateVolcengineVideoTokens,
  filterUsageRecords,
  sanitizeUsageRecord,
  summarizeUsage,
  upsertUsageRecord,
  type VideoTokenEstimatePolicy,
  type VideoUsageRecord,
} from './usage'

const policy: VideoTokenEstimatePolicy = VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY

const createVideoTask = (overrides: Partial<VideoTask> = {}): VideoTask => ({
  id: 'video-1',
  provider: 'volcengine',
  status: 'succeeded',
  model: 'doubao-seedance-2-0-260128',
  prompt: 'prompt',
  mode: 'text_only',
  request: {
    provider: 'volcengine',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'prompt',
    mode: 'text_only',
    content: [{ type: 'text', text: 'prompt' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  tokenEstimateSnapshot: createVideoTokenEstimateSnapshot({
    policy,
    resolution: '720p',
    ratio: '16:9',
    outputDurationSeconds: 5,
    hasInputVideo: false,
  }),
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:05.000Z',
  completedAt: '2026-07-17T00:00:05.000Z',
  ...overrides,
})

const imageProfile: ImageProviderProfile = {
  id: 'image-provider-1',
  name: 'OpenAI Images Compatible',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example.test/v1',
  credentialId: 'credential-1',
  defaultModelConfigId: 'image-model-1',
  modelConfigs: [],
  timeoutMs: 30_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: true,
  enabled: true,
}

const imageTask: ImageTask = {
  id: 'image-1',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: imageProfile.id,
    modelConfigId: 'image-model-1',
    upstreamModelSnapshot: 'opaque-image-model',
    configurationFingerprint: 'fingerprint-1',
    prompt: 'image prompt',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 2,
    origin: { kind: 'chat', workspaceItemId: 'chat-1' },
  },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:05.000Z',
  finishedAt: '2026-07-17T00:00:05.000Z',
  result: { artifactIds: ['artifact-1'], outputCount: 1, failedOutputCount: 1 },
}

describe('video token snapshots and estimation', () => {
  it('uses the raw Volcengine formula without rounding or an extra frame', () => {
    const snapshot = createVideoTokenEstimateSnapshot({
      policy,
      resolution: '720p',
      ratio: '16:9',
      outputDurationSeconds: 5,
      hasInputVideo: false,
    })

    expect(snapshot).toMatchObject({
      draftMode: 'off',
      outputVideoDurationSeconds: 5,
      outputWidth: 1280,
      outputHeight: 720,
      framesPerSecond: 24,
      minimumFloorRequired: false,
    })
    expect(estimateVolcengineVideoTokens(snapshot)).toEqual({
      accuracy: 'estimated',
      tokens: 108000,
    })

    const fractional = estimateVolcengineVideoTokens({
      ...snapshot,
      outputWidth: 3,
      outputHeight: 3,
      framesPerSecond: 1,
      outputVideoDurationSeconds: 1,
    })
    expect(fractional).toEqual({ accuracy: 'estimated', tokens: 9 / 1024 })
  })

  it('keeps policy-less and incomplete snapshots unavailable', () => {
    expect(
      createVideoTokenEstimateSnapshot({
        resolution: '720p',
        ratio: '16:9',
        outputDurationSeconds: 5,
        hasInputVideo: false,
      }),
    ).toEqual({ draftMode: 'off', minimumFloorRequired: false })
    expect(
      estimateVolcengineVideoTokens({
        draftMode: 'off',
        minimumFloorRequired: false,
      }),
    ).toEqual({ accuracy: 'unavailable', reason: 'policy_missing' })
    expect(
      estimateVolcengineVideoTokens({
        policy,
        draftMode: 'off',
        outputVideoDurationSeconds: 5,
        framesPerSecond: 24,
        minimumFloorRequired: false,
      }),
    ).toEqual({ accuracy: 'unavailable', reason: 'adaptive_output_size' })
  })
})

describe('usage derivation and summaries', () => {
  it('keeps provider completion 108900 exact and separate from the 108000 estimate', () => {
    const exactTask = createVideoTask({ usage: { completionTokens: 108900, totalTokens: 109000 } })
    const [record] = backfillUsageRecords({
      tasks: [exactTask],
      imageTasks: [],
      imageProviderProfiles: [],
      usageRecords: [],
    })

    expect(record).toMatchObject({
      id: 'usage:video:video-1',
      taskId: 'video-1',
      tokenAccuracy: 'exact',
      tokenSource: 'provider_usage',
      completionTokens: 108900,
      totalTokens: 109000,
      reconciliationWarnings: ['total_completion_tokens_mismatch'],
    })
    expect(record).not.toHaveProperty('estimatedTokens')
  })

  it('only applies formula fallback to authoritative Volcengine tasks', () => {
    const volcengine = createVideoTask({ id: 'video-volcengine', usage: { totalTokens: 999 } })
    const hoodmagic = createVideoTask({
      id: 'video-hoodmagic',
      provider: 'hoodmagic',
      request: {
        ...createVideoTask().request!,
        provider: 'hoodmagic',
      },
      usage: { totalTokens: 999 },
    })
    const records = backfillUsageRecords({
      tasks: [volcengine, hoodmagic],
      imageTasks: [],
      imageProviderProfiles: [],
      usageRecords: [],
    }) as VideoUsageRecord[]

    expect(records[0]).toMatchObject({
      taskId: 'video-volcengine',
      tokenAccuracy: 'exact',
      tokenSource: 'provider_usage',
      totalTokens: 999,
    })
    expect(records[1]).toMatchObject({
      taskId: 'video-hoodmagic',
      tokenAccuracy: 'exact',
      totalTokens: 999,
    })
  })

  it('upserts by task ID, preserves the first record ID, and summarizes separate buckets', () => {
    const initial = backfillUsageRecords({
      tasks: [createVideoTask({ id: 'video-estimated', usage: { totalTokens: 108000 } })],
      imageTasks: [imageTask],
      imageProviderProfiles: [imageProfile],
      usageRecords: [],
    })
    const { estimatedTokens: _estimatedTokens, ...initialRecord } = initial[0] as VideoUsageRecord
    const updated = upsertUsageRecord(initial, {
      ...initialRecord,
      id: 'replacement-id-is-ignored',
      completionTokens: 108900,
      tokenAccuracy: 'exact',
      tokenSource: 'provider_usage',
      reconciliationWarnings: [],
    })

    expect(updated[0]?.id).toBe('usage:video:video-estimated')
    expect(summarizeUsage(updated)).toMatchObject({
      totalTasks: 2,
      succeededTasks: 2,
      successfulImages: 1,
      successfulVideos: 1,
      exactVideoTokens: 108000,
      estimatedVideoTokens: 0,
      unavailableSucceededVideos: 0,
      imageCurrency: 'CNY',
    })
    expect(filterUsageRecords(updated, { mediaKind: 'video', tokenAccuracy: 'exact' })).toHaveLength(1)
  })
})

describe('usage sanitization', () => {
  it('rejects contradictory video token records and accepts the canonical exact form', () => {
    const canonical = backfillUsageRecords({
      tasks: [createVideoTask({ usage: { completionTokens: 108900 } })],
      imageTasks: [],
      imageProviderProfiles: [],
      usageRecords: [],
    })[0]

    expect(sanitizeUsageRecord(canonical)).toEqual(canonical)
    expect(
      sanitizeUsageRecord({
        ...canonical,
        tokenAccuracy: 'exact',
        tokenSource: 'volcengine_formula',
        estimatedTokens: 108000,
      }),
    ).toBeUndefined()
    expect(sanitizeUsageRecord({ ...canonical, completionTokens: -1 })).toBeUndefined()
  })
})
