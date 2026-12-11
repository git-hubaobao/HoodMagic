const B12_PACKAGED_E2E_FLAG = 'B12_PACKAGED_E2E'
const B12_DOUBAO_AUDIO_ENDPOINT_FLAG = 'B12_DOUBAO_AUDIO_ENDPOINT'
const DOUBAO_AUDIO_CREATE_PATH = '/api/v3/tts/create'
const B12_FIXTURE_HOSTNAMES = new Set(['localhost', '127.0.0.1'])

type Environment = Readonly<Record<string, string | undefined>>

/**
 * B12 alone may route the fixed Doubao transport through its local TLS fixture.
 * This is intentionally not catalog configuration and is ignored outside the
 * explicit packaged acceptance process.
 */
export const resolveB12PackagedFixtureDoubaoEndpoint = (environment: Environment = process.env): string | undefined => {
  if (environment[B12_PACKAGED_E2E_FLAG] !== '1') return undefined
  const value = environment[B12_DOUBAO_AUDIO_ENDPOINT_FLAG]
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const endpoint = new URL(value)
    if (
      endpoint.protocol !== 'https:' ||
      !B12_FIXTURE_HOSTNAMES.has(endpoint.hostname) ||
      !endpoint.port ||
      endpoint.pathname !== DOUBAO_AUDIO_CREATE_PATH ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      return undefined
    }
    const port = Number(endpoint.port)
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) return undefined
    return endpoint.toString()
  } catch {
    return undefined
  }
}
