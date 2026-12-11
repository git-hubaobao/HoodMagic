import { describe, expect, it } from 'vitest'

import type { ImageUsageRecord, UsageRecord, VideoUsageRecord } from '@hoodmagic/storage'

import {
  IMAGE_USAGE_CSV_HEADERS,
  MIXED_USAGE_CSV_HEADERS,
  VIDEO_USAGE_CSV_HEADERS,
  formatUsageCsv,
} from '../../../shared/usageCsv'

const imageRecord = (overrides: Partial<ImageUsageRecord> = {}): ImageUsageRecord => ({
  id: 'usage-image-1',
  taskId: 'image-task-1',
  mediaKind: 'image',
  operation: 'text_to_image',
  providerProfileId: 'image-provider',
  providerNameSnapshot: 'Image Provider',
  modelConfigId: 'image-model',
  upstreamModelSnapshot: 'image-model-v1',
  status: 'succeeded',
  createdAt: '2026-07-17T00:00:00.000Z',
  completedAt: '2026-07-17T00:00:10.000Z',
  requestedImages: 2,
  successfulImages: 1,
  billingUnit: 'image',
  unitPrice: 0.12,
  estimatedCost: 0.24,
  actualCost: 0.12,
  currency: 'CNY',
  ...overrides,
})

const videoRecord = (overrides: Partial<VideoUsageRecord> = {}): VideoUsageRecord => ({
  id: 'usage-video-1',
  taskId: 'video-task-1',
  mediaKind: 'video',
  operation: 'text_to_video',
  providerProfileId: 'video-provider',
  providerNameSnapshot: 'Volcengine',
  modelConfigId: 'video-model',
  upstreamModelSnapshot: 'seedance-custom-name',
  status: 'succeeded',
  createdAt: '2026-07-17T01:00:00.000Z',
  completedAt: '2026-07-17T01:00:05.000Z',
  completionTokens: 108900,
  totalTokens: 109000,
  estimatedTokens: 108000,
  tokenSource: 'provider_usage',
  tokenAccuracy: 'exact',
  reconciliationWarnings: ['total_completion_tokens_mismatch'],
  tokenEstimateSnapshot: {
    policy: {
      formulaVersion: 'volcengine-video-token-v1',
      denominator: 1024,
      supportedOutputSizes: { '720p': { width: 1280, height: 720 } },
      defaultFramesPerSecond: 24,
      draft: { noAudioFactor: 0.7, audioFactor: 0.6 },
      minimumFloorRequiredWhenInputVideo: true,
      minimumFloors: [],
    },
    inputVideoDurationSeconds: 2,
    outputVideoDurationSeconds: 5,
    outputWidth: 1280,
    outputHeight: 720,
    framesPerSecond: 24,
    draftMode: 'no_audio',
    minimumFloorRequired: true,
    minimumTokenFloor: 1000,
  },
  ...overrides,
})

describe('usage CSV formatter', () => {
  it('owns three exact fixed header schemas', () => {
    expect(IMAGE_USAGE_CSV_HEADERS).toEqual([
      'id',
      'taskId',
      'mediaKind',
      'operation',
      'providerProfileId',
      'providerNameSnapshot',
      'modelConfigId',
      'upstreamModelSnapshot',
      'status',
      'createdAt',
      'completedAt',
      'requestedImages',
      'successfulImages',
      'billingUnit',
      'unitPrice',
      'estimatedCost',
      'actualCost',
      'currency',
    ])
    expect(VIDEO_USAGE_CSV_HEADERS).toEqual([
      'id',
      'taskId',
      'mediaKind',
      'operation',
      'providerProfileId',
      'providerNameSnapshot',
      'modelConfigId',
      'upstreamModelSnapshot',
      'status',
      'createdAt',
      'completedAt',
      'completionTokens',
      'totalTokens',
      'estimatedTokens',
      'tokenSource',
      'tokenAccuracy',
      'reconciliationWarnings',
      'formulaVersion',
      'inputVideoDurationSeconds',
      'outputVideoDurationSeconds',
      'outputWidth',
      'outputHeight',
      'framesPerSecond',
      'draftMode',
      'draftFactor',
      'minimumTokenFloor',
    ])
    expect(MIXED_USAGE_CSV_HEADERS).toEqual([
      'id',
      'taskId',
      'mediaKind',
      'operation',
      'providerProfileId',
      'providerNameSnapshot',
      'modelConfigId',
      'upstreamModelSnapshot',
      'status',
      'createdAt',
      'completedAt',
    ])
  })

  it('projects image fields including the four image-only money fields', () => {
    const output = formatUsageCsv('image', [videoRecord(), imageRecord()])
    const [header, row] = output.split('\r\n')

    expect(header).toBe(IMAGE_USAGE_CSV_HEADERS.join(','))
    expect(row).toContain('usage-image-1,image-task-1,image,text_to_image')
    expect(row).toContain(',2,1,image,0.12,0.24,0.12,CNY')
    expect(output).not.toContain('usage-video-1')
  })

  it('projects video Token and immutable policy snapshot fields without combining values', () => {
    const output = formatUsageCsv('video', [imageRecord(), videoRecord()])
    const [header, row] = output.split('\r\n')

    expect(header).toBe(VIDEO_USAGE_CSV_HEADERS.join(','))
    expect(row).toContain(',108900,109000,108000,provider_usage,exact,total_completion_tokens_mismatch,')
    expect(row).toContain('volcengine-video-token-v1,2,5,1280,720,24,no_audio,0.7,1000')
    expect(output).not.toContain('216900')
    expect(output).not.toContain('usage-image-1')
    expect(VIDEO_USAGE_CSV_HEADERS.join(',')).not.toMatch(/price|cost|amount|currency/i)
  })

  it('uses one for draft off, the snapshotted factor for draft modes, and empty for a missing factor', () => {
    const off = videoRecord({ tokenEstimateSnapshot: { draftMode: 'off', minimumFloorRequired: false } })
    const policy = videoRecord().tokenEstimateSnapshot.policy
    if (!policy) throw new Error('fixture policy is required')
    const audio = videoRecord({
      id: 'audio',
      tokenEstimateSnapshot: {
        policy,
        draftMode: 'audio',
        minimumFloorRequired: false,
      },
    })
    const missing = videoRecord({
      id: 'missing',
      tokenEstimateSnapshot: { draftMode: 'no_audio', minimumFloorRequired: false },
    })
    const rows = formatUsageCsv('video', [off, audio, missing]).split('\r\n')
    const draftIndex = VIDEO_USAGE_CSV_HEADERS.indexOf('draftFactor')

    expect(rows.slice(1).map((row) => row.split(',')[draftIndex])).toEqual(['1', '0.6', ''])
  })

  it('keeps mixed exports to eleven shared fields in stable input order', () => {
    const records: readonly UsageRecord[] = [videoRecord(), imageRecord()]
    const frozen = structuredClone(records)
    const output = formatUsageCsv('mixed', records)

    expect(output.split('\r\n')[0]).toBe(MIXED_USAGE_CSV_HEADERS.join(','))
    expect(output.split('\r\n')[1]).toContain('usage-video-1,video-task-1,video')
    expect(output.split('\r\n')[2]).toContain('usage-image-1,image-task-1,image')
    expect(MIXED_USAGE_CSV_HEADERS).toHaveLength(11)
    expect(MIXED_USAGE_CSV_HEADERS.join(',')).not.toMatch(/price|cost|amount|currency/i)
    expect(records).toEqual(frozen)
  })

  it('returns a header-only file for no matching records with no BOM or trailing row break', () => {
    expect(formatUsageCsv('image', [])).toBe(IMAGE_USAGE_CSV_HEADERS.join(','))
    expect(formatUsageCsv('video', [imageRecord()])).toBe(VIDEO_USAGE_CSV_HEADERS.join(','))
    expect(formatUsageCsv('mixed', [])).toBe(MIXED_USAGE_CSV_HEADERS.join(','))
    expect(formatUsageCsv('mixed', [])).not.toMatch(/^\uFEFF|\r\n$/)
  })

  it.each(['=cmd', '+cmd', '-cmd', '@cmd', '  =cmd', '\t+cmd'])(
    'neutralizes spreadsheet input %j before CSV escaping',
    (providerNameSnapshot) => {
      const output = formatUsageCsv('mixed', [imageRecord({ providerNameSnapshot })])
      const providerCell = output.split('\r\n')[1]!.split(',')[5]
      expect(providerCell).toBe(`'${providerNameSnapshot}`)
    },
  )

  it('escapes commas, quotes and all newline forms while preserving Unicode and benign apostrophes', () => {
    const output = formatUsageCsv('mixed', [
      imageRecord({ providerNameSnapshot: '中文,"A"\r\nB\nC\rD', upstreamModelSnapshot: "'safe" }),
    ])

    expect(output).toContain('"中文,""A""\r\nB\nC\rD"')
    expect(output).toContain("'safe")
    expect(output.startsWith('\uFEFF')).toBe(false)
    expect(output.endsWith('\r\n')).toBe(false)
  })

  it('never discovers extra enumerable, inherited, or symbol fields', () => {
    const inherited = Object.create({ leaked: 'inherited-secret' }) as ImageUsageRecord &
      Record<string | symbol, unknown>
    Object.assign(inherited, imageRecord(), { arbitraryCost: 'enumerable-secret' })
    inherited[Symbol('hidden')] = 'symbol-secret'

    const output = formatUsageCsv('mixed', [inherited])
    expect(output).not.toContain('inherited-secret')
    expect(output).not.toContain('enumerable-secret')
    expect(output).not.toContain('symbol-secret')
  })
})
