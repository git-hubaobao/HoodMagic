import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import type { OpenAiDiscoveryTransportResolver } from './OpenAiModelDiscoveryAdapter'
import { createRemoteProviderModelDiscoveryAdapter, ProviderModelDiscoveryError, sanitizeDiscoveryFailure, type ProviderModelDiscoveryAdapter } from './ProviderModelDiscoveryAdapterRegistry'
import { readDiscoveryJsonPage } from './readDiscoveryJsonPage'
import { classifyBailianDirectoryModel } from './BailianDirectoryClassification'

const invalid = (): never => { throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid') }
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Official DashScope GET /api/v1/models: page_no/page_size and output.total.
 * https://help.aliyun.com/zh/model-studio/list-models (reviewed 2026-09-13).
 * Names are candidates only; generation admission remains in ModelSupportRegistry.
 */
export const createBailianModelDiscoveryAdapters = (
  fetch: ProviderFetch,
  resolveTransport: OpenAiDiscoveryTransportResolver,
): readonly ProviderModelDiscoveryAdapter[] => [
  'bailian.chat-completions', 'bailian.wan',
  'bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music',
].map(adapterId =>
  createRemoteProviderModelDiscoveryAdapter(`remote.${adapterId}.models.v1`, async request => {
    const binding = await resolveTransport(request, adapterId)
    const endpoint = new URL(binding.endpoint)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !['', '/', '/api/v1', '/compatible-mode/v1'].includes(endpoint.pathname.replace(/\/$/u, '')))
      throw new ProviderModelDiscoveryError('provider_model_discovery_request_incompatible')
    const pageNo = request.cursor === undefined ? 1 : Number(request.cursor)
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) invalid()
    endpoint.pathname = '/api/v1/models'
    endpoint.searchParams.set('page_no', String(pageNo))
    endpoint.searchParams.set('page_size', '100')
    let response: Response
    try {
      response = await fetch(endpoint, { method: 'GET', headers: { ...binding.headers, Accept: 'application/json' }, redirect: 'error', ...(request.signal ? { signal: request.signal } : {}) })
    } catch (error) {
      throw sanitizeDiscoveryFailure(error, request.signal)
    }
    const body = await readDiscoveryJsonPage(response, request.signal)
    const output = body.output
    if (!record(output) || !Array.isArray(output.models) || !Number.isSafeInteger(output.total) || (output.total as number) < 0 ||
      output.page_no !== pageNo || !Number.isSafeInteger(output.page_size) || (output.page_size as number) < 1 || (output.page_size as number) > 100) return invalid()
    const models = output.models.map(model => {
      if (!record(model) || typeof model.model !== 'string' || !model.model.trim()) return invalid()
      return {
        upstreamModel: model.model,
        displayLabel: typeof model.name === 'string' && model.name.trim() ? model.name : model.model,
        directory: classifyBailianDirectoryModel(model),
      }
    })
    const size = output.page_size as number
    if (models.length > size || (!models.length && (pageNo - 1) * size < (output.total as number))) return invalid()
    return { models, ...(pageNo * size < (output.total as number) ? { nextCursor: String(pageNo + 1) } : {}) }
  }),
)
