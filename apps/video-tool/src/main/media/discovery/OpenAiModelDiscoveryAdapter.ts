import { createHash } from 'node:crypto'

import type { ProviderFetch } from '@hoodmagic/provider-adapters'

import {
  createRemoteProviderModelDiscoveryAdapter,
  type ProviderModelDiscoveryAdapter,
  type ProviderModelDiscoveryCandidate,
  ProviderModelDiscoveryError,
  sanitizeDiscoveryFailure,
  type ProviderModelDiscoveryRequest,
} from './ProviderModelDiscoveryAdapterRegistry'

const MAX_RESPONSE_BYTES = 1_048_576

export type OpenAiDiscoveryTransportResolver = (
  request: ProviderModelDiscoveryRequest,
  adapterId: string,
) => Promise<Readonly<{ endpoint: string; headers: Readonly<Record<string, string>> }>>

type ResolvedTransport = Awaited<ReturnType<OpenAiDiscoveryTransportResolver>>

type SharedModelDiscoveryConsumer = Readonly<{
  release(): void
}>

type SharedModelDiscoveryRequest = {
  controller: AbortController
  consumers: Set<SharedModelDiscoveryConsumer>
  settled: boolean
  promise: Promise<readonly ProviderModelDiscoveryCandidate[]>
}

/**
 * Preserves a reverse-proxy prefix while accepting either a service root or
 * an OpenAI `/v1` API root. The endpoint itself has already passed the
 * Main-only endpoint and SSRF policy before this adapter sees it.
 */
export const openAiModelsUrl = (endpoint: string): URL => {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
  const basePath = url.pathname.replace(/\/+$/u, '')
  url.pathname = /\/v1$/iu.test(basePath) ? `${basePath}/models` : `${basePath}/v1/models`
  url.search = ''
  url.hash = ''
  return url
}

/** Optional directory declarations are bounded negative/classification evidence, never an executable contract. */
const directoryEvidence = (entry: Readonly<Record<string, unknown>>): ProviderModelDiscoveryCandidate['directory'] => {
  const modalities = (value: unknown): ('Text' | 'Image' | 'Audio' | 'Video')[] => {
    if (!Array.isArray(value)) return []
    const names: Record<string, 'Text' | 'Image' | 'Audio' | 'Video'> = {
      text: 'Text',
      image: 'Image',
      audio: 'Audio',
      video: 'Video',
    }
    return [
      ...new Set(
        value.flatMap((item) =>
          typeof item === 'string' && names[item.toLowerCase()] ? [names[item.toLowerCase()]!] : [],
        ),
      ),
    ]
  }
  const responseModalities = modalities(entry.output_modalities ?? entry.response_modalities)
  const requestModalities = modalities(entry.input_modalities ?? entry.request_modalities)
  const operations: Record<string, string> = {
    embedding: 'ME',
    embeddings: 'ME',
    rerank: 'TR',
    asr: 'ASR',
    transcription: 'ASR',
    speech: 'TTS',
    music: 'Music',
    image_generation: 'IG',
    video_generation: 'VG',
    text_generation: 'TG',
    text: 'TG',
    image: 'IG',
    video: 'VG',
    audio: 'audio_output',
    audio_generation: 'audio_output',
    reranking: 'TR',
  }
  const supplied = Array.isArray(entry.capabilities) ? entry.capabilities : []
  const capabilities = [
    ...new Set(supplied.flatMap((item) => (typeof item === 'string' && operations[item.toLowerCase().trim()] ? [operations[item.toLowerCase().trim()]!] : []))),
  ]
  if (typeof entry.type === 'string' && operations[entry.type.toLowerCase().trim()]) capabilities.push(operations[entry.type.toLowerCase().trim()]!)
  if (!responseModalities.length && !requestModalities.length && !capabilities.length) return undefined
  const mediaKind =
    responseModalities.length === 1
      ? ({ Text: 'text', Image: 'image', Video: 'video', Audio: 'audio' } as const)[responseModalities[0]!]
      : capabilities.includes('IG')
        ? 'image'
        : capabilities.includes('VG')
          ? 'video'
           : capabilities.some((value) => ['TTS', 'Music', 'audio_output'].includes(value))
            ? 'audio'
             : capabilities.includes('TG') ? 'text' : 'unclassified'
  return {
    mediaKind,
    ...(capabilities.includes('audio_output') ? { audioCategory: 'audio_output' as const } : {}),
    capabilities: [...new Set(capabilities)].filter(value => value !== 'audio_output'),
    requestModalities,
    responseModalities,
  }
}

const parseModels = (value: unknown): readonly ProviderModelDiscoveryCandidate[] => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
  const data = (value as Readonly<Record<string, unknown>>).data
  if (!Array.isArray(data)) throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  return data.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
    }
    const id = (entry as Readonly<Record<string, unknown>>).id
    if (typeof id !== 'string' || !id.trim()) {
      throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
    }
    const directory = directoryEvidence(entry as Readonly<Record<string, unknown>>)
    return { upstreamModel: id.trim(), displayLabel: id.trim(), ...(directory ? { directory } : {}) }
  })
}

const readModels = async (
  endpoint: URL,
  headers: ResolvedTransport['headers'],
  fetch: ProviderFetch,
  signal: AbortSignal | undefined,
): Promise<readonly ProviderModelDiscoveryCandidate[]> => {
  if (signal?.aborted) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_cancelled')
  }
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        ...headers,
        Accept: 'application/json',
      },
      // Discovery must not follow an unreviewed redirect target.
      redirect: 'error',
      ...(signal === undefined ? {} : { signal }),
    })
  } catch (error) {
    throw sanitizeDiscoveryFailure(error, signal)
  }
  if (!response.ok) {
    // Status-only classification. Provider response text can contain secrets
    // and must never cross the Main boundary as a catalog error.
    const status = response.status
    const reason =
      status === 401
        ? 'provider_model_discovery_authentication_failed'
        : status === 403
          ? 'provider_model_discovery_permission_denied'
        : status === 404 || status === 405
          ? 'provider_model_discovery_endpoint_not_found'
          : status === 429
            ? 'provider_model_discovery_rate_limited'
            : status >= 500
              ? 'provider_model_discovery_service_unavailable'
              : status === 400 || status === 422
                ? 'provider_model_discovery_request_incompatible'
                : 'provider_model_discovery_response_invalid'
    await response.body?.cancel().catch(() => {})
    throw new ProviderModelDiscoveryError(reason)
  }
  const contentLength = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_too_large')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    while (true) {
      const read = await reader.read()
      if (read.done) break
      const chunk = read.value
      byteLength += chunk.byteLength
      if (byteLength > MAX_RESPONSE_BYTES) {
        try {
          await reader.cancel()
        } catch {
          // The known size violation must not be reclassified by cleanup.
        }
        throw new ProviderModelDiscoveryError('provider_model_discovery_response_too_large')
      }
      chunks.push(chunk)
    }
  } catch (error) {
    throw sanitizeDiscoveryFailure(error, signal, 'provider_model_discovery_response_invalid')
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new ProviderModelDiscoveryError('provider_model_discovery_response_invalid')
  }
  return parseModels(decoded)
}

/**
 * Keeps the dedupe key Main-only. It is a one-way process-local fingerprint
 * of the resolved endpoint and headers, so paired OpenAI slots created from
 * one URL/key input make one `/models` request without merging distinct
 * legacy URL/key bindings.
 */
const transportScopeKey = (endpoint: URL, headers: ResolvedTransport['headers']): string =>
  createHash('sha256')
    .update(endpoint.toString())
    .update('\u0000')
    .update(
      JSON.stringify(
        Object.entries(headers)
          .map(([key, value]) => [key.toLowerCase(), value] as const)
          .sort(([left], [right]) => left.localeCompare(right, 'en')),
      ),
    )
    .digest('base64url')

export const createOpenAiModelDiscoveryAdapters = (
  fetch: ProviderFetch,
  resolveTransport: OpenAiDiscoveryTransportResolver,
  generationAdapterIds: readonly string[] = ['openai.chat-completions', 'openai.images'],
): readonly ProviderModelDiscoveryAdapter[] => {
  const inFlight = new Map<string, SharedModelDiscoveryRequest>()

  const abortUnusedSharedRequest = (scope: string, shared: SharedModelDiscoveryRequest): void => {
    if (shared.settled || shared.consumers.size !== 0 || shared.controller.signal.aborted) return
    shared.controller.abort()
    if (inFlight.get(scope) === shared) inFlight.delete(scope)
  }

  const createSharedRequest = (
    scope: string,
    endpoint: URL,
    binding: ResolvedTransport,
  ): SharedModelDiscoveryRequest => {
    const controller = new AbortController()
    let shared: SharedModelDiscoveryRequest | undefined
    const promise = Promise.resolve()
      .then(() => readModels(endpoint, binding.headers, fetch, controller.signal))
      .finally(() => {
        if (!shared) return
        shared.settled = true
        if (inFlight.get(scope) === shared) inFlight.delete(scope)
        for (const consumer of [...shared.consumers]) consumer.release()
      })
    shared = {
      controller,
      consumers: new Set<SharedModelDiscoveryConsumer>(),
      settled: false,
      promise,
    }
    return shared
  }

  const subscribeToSharedRequest = (
    scope: string,
    shared: SharedModelDiscoveryRequest,
    signal: AbortSignal | undefined,
  ): Promise<readonly ProviderModelDiscoveryCandidate[]> => {
    if (signal?.aborted) {
      abortUnusedSharedRequest(scope, shared)
      return Promise.reject(new ProviderModelDiscoveryError('provider_model_discovery_cancelled'))
    }
    return new Promise((resolve, reject) => {
      let released = false
      let consumer!: SharedModelDiscoveryConsumer
      const onAbort = () => {
        consumer.release()
        reject(new ProviderModelDiscoveryError('provider_model_discovery_cancelled'))
      }
      consumer = {
        release: () => {
          if (released) return
          released = true
          signal?.removeEventListener('abort', onAbort)
          shared.consumers.delete(consumer)
          abortUnusedSharedRequest(scope, shared)
        },
      }
      shared.consumers.add(consumer)
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) {
        onAbort()
        return
      }
      void shared.promise.then(
        (models) => {
          consumer.release()
          resolve(models)
        },
        (error: unknown) => {
          consumer.release()
          reject(error)
        },
      )
    })
  }

  const discover = async (
    request: ProviderModelDiscoveryRequest,
    adapterId: string,
  ): Promise<readonly ProviderModelDiscoveryCandidate[]> => {
    const binding = await resolveTransport(request, adapterId)
    const endpoint = openAiModelsUrl(binding.endpoint)
    const scope = transportScopeKey(endpoint, binding.headers)
    let shared = inFlight.get(scope)
    if (!shared) {
      shared = createSharedRequest(scope, endpoint, binding)
      inFlight.set(scope, shared)
    }
    return subscribeToSharedRequest(scope, shared, request.signal)
  }

  return generationAdapterIds.map((adapterId) =>
    createRemoteProviderModelDiscoveryAdapter(`remote.${adapterId}.models.v1`, (request) =>
      discover(request, adapterId).then((models) => ({ models })),
    ),
  )
}
