import { ProviderModelDiscoveryError, sanitizeDiscoveryFailure } from './ProviderModelDiscoveryAdapterRegistry'
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export async function readDiscoveryJsonPage(response: Response, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new ProviderModelDiscoveryError(
      response.status === 401
        ? 'provider_model_discovery_authentication_failed'
        : response.status === 403
          ? 'provider_model_discovery_permission_denied'
        : response.status === 429
          ? 'provider_model_discovery_rate_limited'
          : response.status === 404 || response.status === 405
            ? 'provider_model_discovery_endpoint_not_found'
            : response.status >= 500
              ? 'provider_model_discovery_service_unavailable'
              : 'provider_model_discovery_request_incompatible',
    )
  }
  const limit = 1_048_576
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {})
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_too_large')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      length += next.value.length
      if (length > limit) {
        await reader.cancel().catch(() => {})
        throw new ProviderModelDiscoveryError('provider_model_discovery_response_too_large')
      }
      chunks.push(next.value)
    }
  } catch (error) {
    throw sanitizeDiscoveryFailure(error, signal, 'provider_model_discovery_response_invalid')
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!record(value)) throw new Error()
    return value
  } catch {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
}

