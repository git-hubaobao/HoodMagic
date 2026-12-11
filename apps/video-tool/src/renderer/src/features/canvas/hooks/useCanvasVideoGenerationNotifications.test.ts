import type { GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'

import { createVideoGenerationNotificationTracker } from './useCanvasVideoGenerationNotifications'

const run = (
  id: string,
  status: GenerationRun['status'],
  revision: number,
  error?: GenerationRun['error'],
): GenerationRun => ({ id, mediaKind: 'video', status, revision, ...(error ? { error } : {}) }) as GenerationRun

describe('video generation terminal notifications', () => {
  it('suppresses terminal history from the initial snapshot', () => {
    const tracker = createVideoGenerationNotificationTracker()

    expect(tracker.collect([run('old-success', 'succeeded', 8), run('old-failure', 'failed', 4)], 'zh')).toEqual([])
  })

  it('notifies terminal transitions once without repeating on later revisions', () => {
    const tracker = createVideoGenerationNotificationTracker()
    expect(tracker.collect([run('run-1', 'running', 2)], 'zh')).toEqual([])
    expect(tracker.collect([run('run-1', 'succeeded', 3)], 'zh')).toEqual([{message:'生成完成',kind:'success',eventId:'run-1:3:succeeded'}])
    expect(tracker.collect([run('run-1', 'succeeded', 4)], 'zh')).toEqual([])
    expect(tracker.collect([run('run-1', 'succeeded', 4)], 'zh')).toEqual([])
  })

  it('notifies a newly observed fast terminal run after initialization', () => {
    const tracker = createVideoGenerationNotificationTracker()
    expect(tracker.collect([], 'en')).toEqual([])
    expect(tracker.collect([run('fast-failure', 'failed', 5)], 'en')).toEqual([
      {message:'Video generation failed',kind:'error',eventId:'fast-failure:5:failed'},
    ])
  })

  it('distinguishes a recoverable provider-result timeout from generation failure', () => {
    const tracker = createVideoGenerationNotificationTracker()
    expect(tracker.collect([run('run-timeout', 'running', 2)], 'zh')).toEqual([])
    expect(
      tracker.collect(
        [
          run('run-timeout', 'failed', 3, {
            code: 'video_provider_reconcile_timeout',
            message: 'Timed out waiting for the video provider result.',
            retryable: true,
          }),
        ],
        'zh',
      ),
    ).toEqual([{message:'服务结果检查超时，可在节点详情中重新检查。',kind:'error',eventId:'run-timeout:3:failed'}])
  })
})
