import { describe, expect, it } from 'vitest'

import { resolveB15PackagedFixtureAudioTimeout } from './b15PackagedFixtureAudioTimeout'

describe('resolveB15PackagedFixtureAudioTimeout', () => {
  it('only enables the fixed B15 fixture timeout for the exact opt-in environment', () => {
    expect(resolveB15PackagedFixtureAudioTimeout({})).toBeUndefined()
    expect(
      resolveB15PackagedFixtureAudioTimeout({ B15_PACKAGED_E2E: '0', B15_AUDIO_PROVIDER_TIMEOUT_MS: '30000' }),
    ).toBeUndefined()
    expect(resolveB15PackagedFixtureAudioTimeout({ B15_PACKAGED_E2E: '1' })).toBeUndefined()
    expect(
      resolveB15PackagedFixtureAudioTimeout({ B15_PACKAGED_E2E: '1', B15_AUDIO_PROVIDER_TIMEOUT_MS: '29999' }),
    ).toBeUndefined()
    expect(
      resolveB15PackagedFixtureAudioTimeout({ B15_PACKAGED_E2E: '1', B15_AUDIO_PROVIDER_TIMEOUT_MS: '30001' }),
    ).toBeUndefined()
    expect(
      resolveB15PackagedFixtureAudioTimeout({ B15_PACKAGED_E2E: '1', B15_AUDIO_PROVIDER_TIMEOUT_MS: 'not-a-number' }),
    ).toBeUndefined()
    expect(
      resolveB15PackagedFixtureAudioTimeout({ B15_PACKAGED_E2E: '1', B15_AUDIO_PROVIDER_TIMEOUT_MS: '30000' }),
    ).toBe(30_000)
  })
})
