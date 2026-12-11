const B15_PACKAGED_E2E_FLAG = 'B15_PACKAGED_E2E'
const B15_VIDEO_TASK_LIFETIME_FLAG = 'B15_VIDEO_PROVIDER_TASK_LIFETIME_MS'
const B15_VIDEO_TASK_LIFETIME_MS = 3_000

type Environment = Readonly<Record<string, string | undefined>>

/** Test-only lifecycle override; production never accepts an ambient timeout. */
export const resolveB15PackagedFixtureVideoTaskLifetime = (
  environment: Environment = process.env,
): number | undefined =>
  environment[B15_PACKAGED_E2E_FLAG] === '1' && environment[B15_VIDEO_TASK_LIFETIME_FLAG] === '3000'
    ? B15_VIDEO_TASK_LIFETIME_MS
    : undefined
