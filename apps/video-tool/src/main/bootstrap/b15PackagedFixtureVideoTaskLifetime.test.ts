import { describe, expect, it } from 'vitest'

import { resolveB15PackagedFixtureVideoTaskLifetime } from './b15PackagedFixtureVideoTaskLifetime'

describe('resolveB15PackagedFixtureVideoTaskLifetime', () => {
  it('only enables the fixed B15 lifecycle for the exact opt-in environment', () => {
    expect(resolveB15PackagedFixtureVideoTaskLifetime({})).toBeUndefined()
    expect(
      resolveB15PackagedFixtureVideoTaskLifetime({
        B15_PACKAGED_E2E: '0',
        B15_VIDEO_PROVIDER_TASK_LIFETIME_MS: '3000',
      }),
    ).toBeUndefined()
    expect(resolveB15PackagedFixtureVideoTaskLifetime({ B15_PACKAGED_E2E: '1' })).toBeUndefined()
    expect(
      resolveB15PackagedFixtureVideoTaskLifetime({
        B15_PACKAGED_E2E: '1',
        B15_VIDEO_PROVIDER_TASK_LIFETIME_MS: '3001',
      }),
    ).toBeUndefined()
    expect(
      resolveB15PackagedFixtureVideoTaskLifetime({
        B15_PACKAGED_E2E: '1',
        B15_VIDEO_PROVIDER_TASK_LIFETIME_MS: '3000',
      }),
    ).toBe(3_000)
  })
})
