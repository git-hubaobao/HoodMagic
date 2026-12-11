import { expect, it } from 'vitest'
import { claimGenerationNotification } from './generationNotificationDedup'

it('deduplicates a task stage across remounts with bounded Renderer memory', () => {
  const first = 'dedup-test-first'
  expect(claimGenerationNotification(first)).toBe(true)
  expect(claimGenerationNotification(first)).toBe(false)
  expect(claimGenerationNotification(first + ':new-stage')).toBe(true)
  for (let index = 0; index < 512; index++) claimGenerationNotification('dedup-test-' + index)
  expect(claimGenerationNotification(first)).toBe(true)
})
