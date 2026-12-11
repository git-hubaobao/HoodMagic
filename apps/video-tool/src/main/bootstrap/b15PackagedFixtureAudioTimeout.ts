const B15_PACKAGED_E2E_FLAG = 'B15_PACKAGED_E2E'
const B15_AUDIO_PROVIDER_TIMEOUT_FLAG = 'B15_AUDIO_PROVIDER_TIMEOUT_MS'
const B15_AUDIO_PROVIDER_TIMEOUT_MS = 30_000

type Environment = Readonly<Record<string, string | undefined>>

/**
 * The packaged B15 fixture needs the same bounded audio timeout as Text so it
 * can validate ambiguity handling. This is deliberately not a runtime setting.
 */
export const resolveB15PackagedFixtureAudioTimeout = (environment: Environment = process.env): number | undefined =>
  environment[B15_PACKAGED_E2E_FLAG] === '1' && environment[B15_AUDIO_PROVIDER_TIMEOUT_FLAG] === '30000'
    ? B15_AUDIO_PROVIDER_TIMEOUT_MS
    : undefined
