import type { VideoTaskEvent } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TaskEventBus } from './taskEventBus'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('TaskEventBus', () => {
  it('redacts an unknown subscriber error before writing the console fallback', () => {
    const bus = new TaskEventBus()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const apiKey = 'very-secret-api-key'
    const bearer = 'very-secret-bearer-token'
    const url = `https://api.example.test/v1/tasks?apiKey=${apiKey}`
    bus.subscribe(() => {
      throw new Error(`Authorization: Bearer ${bearer}; request=${url}; apiKey=${apiKey}`)
    })

    bus.emit({} as VideoTaskEvent)

    expect(consoleError).toHaveBeenCalledWith(
      '[video-tool main] task event subscriber failed',
      expect.objectContaining({
        name: 'Error',
        message: expect.stringContaining('[REDACTED_URL]'),
      }),
    )
    const written = JSON.stringify(consoleError.mock.calls)
    expect(written).toContain('Bearer [REDACTED]')
    expect(written).toContain('apiKey=[REDACTED]')
    expect(written).not.toContain(apiKey)
    expect(written).not.toContain(bearer)
    expect(written).not.toContain(url)
  })
})
