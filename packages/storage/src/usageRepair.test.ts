import { createVideoTokenEstimateSnapshot, VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY, type VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { backfillUsageRecords, sanitizeUsageRecord } from './usage'
import { estimateReviewedVideoUsage } from './reviewedVideoUsage'

const task = (usage?: VideoTask['usage']): VideoTask => ({
  id: 'task-8', provider: 'volcengine', model: 'doubao-seedance-2-0-260128', status: 'succeeded',
  createdAt: '2026-10-10T00:00:00.000Z', updatedAt: '2026-10-10T00:00:05.000Z', ...(usage ? { usage } : {}),
  tokenEstimateSnapshot: createVideoTokenEstimateSnapshot({ policy: VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY, resolution: '720p', ratio: '16:9', outputDurationSeconds: 5, hasInputVideo: false }),
})
const project = (value: VideoTask) => backfillUsageRecords({ tasks: [value], imageTasks: [], imageProviderProfiles: [], usageRecords: [] })[0]!

describe('item 8 storage regressions', () => {
  it.each([0, 123])('keeps total-only API usage %s as exact without making up an output field', totalTokens => {
    const record = project(task({ totalTokens }))
    expect(record).toMatchObject({ totalTokens, tokenAccuracy: 'exact', tokenSource: 'provider_usage' })
    expect(record).not.toHaveProperty('completionTokens')
    expect(record).not.toHaveProperty('estimatedTokens')
    expect(sanitizeUsageRecord(record)).toEqual(record)
  })
  it('never applies an old Draft discount to Seedance 2.5', () => {
    const value = task()
    value.model = 'doubao-seedance-2-5-260628'
    value.tokenEstimateSnapshot = { ...value.tokenEstimateSnapshot!, draftMode: 'no_audio', policy: { ...VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY, draft: { noAudioFactor: 0.7, audioFactor: 0.6 } } }
    expect(project(value)).toMatchObject({ tokenAccuracy: 'unavailable' })
  })
  it('does not trust a caller-supplied floor or disabled floor flag for an input video', () => {
    const value = task()
    value.request = { provider: 'volcengine', model: value.model, prompt: 'fixture', mode: 'reference', content: [{ type: 'video_url', video_url: { url: 'https://media.example.test/input.mp4' }, role: 'reference_video' }], resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false }
    expect(estimateReviewedVideoUsage(value, { ...value.tokenEstimateSnapshot!, minimumFloorRequired: false, minimumTokenFloor: 1 })).toEqual({ accuracy: 'unavailable', reason: 'minimum_token_policy_missing' })
  })
  it('does not promote a fractional formula result to an invented token integer', () => {
    const value = task()
    expect(estimateReviewedVideoUsage(value, { ...value.tokenEstimateSnapshot!, outputWidth: 853, outputHeight: 480, framesPerSecond: 23.976 })).toEqual({ accuracy: 'unavailable', reason: 'formula_rounding_rule_missing' })
  })
  it('retains a reviewed source version and exact calculation inputs for eligible generation', () => {
    const value = task()
    expect(estimateReviewedVideoUsage(value, value.tokenEstimateSnapshot!)).toMatchObject({ accuracy: 'estimated', tokens: 108000, inputs: { model: value.model, inputDurationSeconds: 0, outputDurationSeconds: 5, width: 1280, height: 720, framesPerSecond: 24, denominator: 1024 } })
  })
  it('retains persisted receipts through usage-free polling and preserves a later reported zero', () => {
    const first = project(task({ totalTokens: 12 }))
    const polled = backfillUsageRecords({ tasks: [task()], imageTasks: [], imageProviderProfiles: [], usageRecords: [first] })
    expect(polled[0]).toMatchObject({ totalTokens: 12, tokenAccuracy: 'exact' })
    const zero = backfillUsageRecords({ tasks: [task({ totalTokens: 0 })], imageTasks: [], imageProviderProfiles: [], usageRecords: polled })
    expect(zero[0]).toMatchObject({ totalTokens: 0, tokenAccuracy: 'exact' })
  })
})
