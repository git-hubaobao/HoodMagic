import { expect, it } from 'vitest'
import { audioRunControls } from './audioRunControls'

it('keeps all preparation and submission stages busy and old failures out of a later successful composer', () => {
  for (const status of [
    'accepted',
    'preparing',
    'prepared',
    'submitting',
    'queued',
    'running',
    'finalizing',
  ] as const) {
    expect(audioRunControls([status, 'failed'])).toEqual({ active: true, unknown: false, retryable: false })
  }
  expect(audioRunControls(['succeeded', 'failed'])).toEqual({ active: false, unknown: false, retryable: false })
  expect(audioRunControls(['failed', 'succeeded']).retryable).toBe(true)
  expect(audioRunControls(['submission_unknown', 'failed'])).toEqual({ active: false, unknown: true, retryable: false })
})
