import { describe, expect, it } from 'vitest'
import { canRegenerateHistoricalVideo } from './videoHistoryReplay'
describe('historical video regeneration admission', () => {
  it('blocks active or uncertain upstream acceptance even when locally failed', () => {
    for (const status of ['queued', 'running', 'unknown'] as const) expect(canRegenerateHistoricalVideo({status})).toBe(false)
    for (const code of ['video_task_create_failed','third_party_video_http_error','third_party_video_business_error']) expect(canRegenerateHistoricalVideo({status:'failed',error:{code,message:'unknown'}})).toBe(false)
  })
  it('allows settled outcomes and failures known before submission', () => {
    for (const status of ['succeeded','cancelled','expired'] as const) expect(canRegenerateHistoricalVideo({status})).toBe(true)
    expect(canRegenerateHistoricalVideo({status:'failed',error:{code:'unsupported_model',message:'rejected'}})).toBe(true)
  })
})
