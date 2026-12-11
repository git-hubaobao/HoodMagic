const B15_PACKAGED_E2E_FLAG = 'B15_PACKAGED_E2E'
const B15_IMAGE_PROVIDER_TIMEOUT_FLAG = 'B15_IMAGE_PROVIDER_TIMEOUT_MS'
const B15_IMAGE_PROVIDER_TIMEOUT_MS = 30_000

type Environment = Readonly<Record<string, string | undefined>>

/**
 * The packaged B15 fixture shortens the unified image request only to validate
 * ambiguous submission handling. It is deliberately not a runtime setting.
 */
export const resolveB15PackagedFixtureImageTimeout = (environment: Environment = process.env): number | undefined =>
  environment[B15_PACKAGED_E2E_FLAG] === '1' && environment[B15_IMAGE_PROVIDER_TIMEOUT_FLAG] === '30000'
    ? B15_IMAGE_PROVIDER_TIMEOUT_MS
    : undefined
