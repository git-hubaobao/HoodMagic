import { lookup as dnsLookup } from 'node:dns/promises'

import type { ObjectStorageConfig, TemporaryCredentials } from '@hoodmagic/video-core'
import ipaddr from 'ipaddr.js'
import { Agent } from 'undici'

import type { MainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { decodeTemporaryCredentials, expirationTime } from './objectStorageStsDecoder'

const parseHeaders = (headersText: string | undefined): Record<string, string> => {
  if (!headersText?.trim()) return {}

  try {
    const parsed = JSON.parse(headersText) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('STS request headers must be a JSON object.')
    }
    const entries = Object.entries(parsed as Record<string, unknown>)
    if (entries.length > 32) throw new Error('STS request headers exceed the supported limit.')

    const headers: Record<string, string> = {}
    for (const [name, value] of entries) {
      if (
        typeof value !== 'string' ||
        !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) ||
        /[\r\n]/.test(value) ||
        value.length > 8_192
      ) {
        throw new Error('STS request headers contain an invalid entry.')
      }
      if (['connection', 'content-length', 'host', 'transfer-encoding'].includes(name.toLowerCase())) {
        throw new Error('STS request headers contain a forbidden transport header.')
      }
      headers[name] = value
    }
    return headers
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'STS request headers are invalid.')
  }
}

const redirectStatuses = new Set([301, 302, 303, 307, 308])
const jsonContentType = (value: string | null): boolean =>
  value !== null && /^(?:application\/json|[^;/\s]+\/[^;/\s]+\+json)(?:\s*;|$)/i.test(value)

const isPublicAddress = (value: string): boolean => {
  try {
    return ipaddr.process(value.replace(/^\[|\]$/g, '')).range() === 'unicast'
  } catch {
    return false
  }
}

export type StsRequestOptions = Readonly<{
  fetchImpl?: typeof fetch
  /**
   * Main's shared external transport. When present, local DNS and a pinned
   * direct dispatcher are deliberately skipped; the Main transport owns the
   * current direct/proxy/system route.
   */
  networkTransport?: MainExternalNetworkTransport
  lookup?: (hostname: string, signal: AbortSignal) => Promise<readonly string[]>
  signal?: AbortSignal
  timeoutMs?: number
  maxResponseBytes?: number
  maxRedirects?: number
  now?: () => number
}>

type ValidatedEndpoint = Readonly<{ url: URL; addresses: readonly string[] }>

const abortable = async <T>(operation: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) throw new Error('object_storage_sts_aborted')
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(new Error('object_storage_sts_aborted'))
    signal.addEventListener('abort', abort, { once: true })
    operation.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })
}

const resolveAddresses = async (hostname: string, signal: AbortSignal): Promise<readonly string[]> => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true })
  if (signal.aborted) throw new Error('object_storage_sts_aborted')
  return records.map((record) => record.address)
}

const validateStsEndpoint = async (
  value: string,
  lookup: NonNullable<StsRequestOptions['lookup']>,
  signal: AbortSignal,
  useNetworkTransport: boolean,
): Promise<ValidatedEndpoint> => {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('object_storage_sts_url_invalid')
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !parsed.hostname
  ) {
    throw new Error('object_storage_sts_url_invalid')
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '')
  if (useNetworkTransport) {
    if (hostname === 'localhost' || hostname.endsWith('.localhost') ||
        (ipaddr.isValid(hostname) && !isPublicAddress(hostname))) {
      throw new Error('object_storage_sts_host_forbidden')
    }
    return { url: parsed, addresses: [] }
  }
  const literal = ipaddr.isValid(hostname)
  let addresses: readonly string[]
  try {
    addresses = literal ? [hostname] : await abortable(lookup(parsed.hostname, signal), signal)
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.message === 'object_storage_sts_aborted')) throw error
    throw new Error('object_storage_sts_host_unavailable')
  }
  if (addresses.length === 0 || addresses.some((address) => !isPublicAddress(address))) {
    throw new Error('object_storage_sts_host_forbidden')
  }
  return { url: parsed, addresses }
}

const cancelBody = (response: Response): void => {
  void response.body?.cancel().catch(() => undefined)
}

const readBoundedText = async (response: Response, maximumBytes: number, signal: AbortSignal): Promise<string> => {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    cancelBody(response)
    throw new Error('object_storage_sts_response_too_large')
  }
  if (!response.body) return ''

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const next = await abortable(reader.read(), signal)
      if (next.done) break
      total += next.value.byteLength
      if (total > maximumBytes) {
        void reader.cancel().catch(() => undefined)
        throw new Error('object_storage_sts_response_too_large')
      }
      chunks.push(next.value)
    }
  } finally {
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(combined)
  } catch {
    throw new Error('object_storage_sts_response_invalid')
  }
}

const createPinnedDispatcher = (endpoint: ValidatedEndpoint): Agent => {
  const address = endpoint.addresses[0]
  if (!address) throw new Error('object_storage_sts_host_unavailable')
  const family = ipaddr.process(address).kind() === 'ipv6' ? 6 : 4
  return new Agent({
    connect: {
      lookup: (_hostname, _options, callback) => callback(null, address, family),
    },
  })
}

export const getTemporaryCredentials = async (
  config: ObjectStorageConfig,
  options: StsRequestOptions = {},
): Promise<TemporaryCredentials> => {
  if (!config.stsEndpointUrl?.trim()) throw new Error('STS mode requires a credential endpoint URL.')

  const timeoutMs = Math.max(1_000, Math.min(60_000, options.timeoutMs ?? 10_000))
  const maximumBytes = Math.max(1_024, Math.min(1_048_576, options.maxResponseBytes ?? 262_144))
  const maximumRedirects = Math.max(0, Math.min(5, options.maxRedirects ?? 3))
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const cancel = (): void => controller.abort()
  options.signal?.addEventListener('abort', cancel, { once: true })
  const fetchImpl = options.fetchImpl ?? fetch
  const lookup = options.lookup ?? resolveAddresses
  const requestHeaders = parseHeaders(config.stsRequestHeaders)
  let headers = requestHeaders

  try {
    if (options.signal?.aborted) throw new Error('object_storage_sts_cancelled')
    let current = await validateStsEndpoint(
      config.stsEndpointUrl.trim(),
      lookup,
      controller.signal,
      Boolean(options.networkTransport),
    )
    for (let redirects = 0; ; redirects += 1) {
      let response: Response
      const dispatcher = options.networkTransport || options.fetchImpl ? undefined : createPinnedDispatcher(current)
      try {
        const requestInit: RequestInit & { dispatcher?: Agent } = {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: controller.signal,
          ...(dispatcher ? { dispatcher } : {}),
        }
        const pending = options.networkTransport
          ? options.networkTransport.fetch(
              current.url,
              requestInit,
              { purpose: 'object-storage-sts' },
            )
          : fetchImpl(current.url.toString(), requestInit)
        void pending.then(value => { if (controller.signal.aborted) cancelBody(value) }, () => undefined)
        response = await abortable(pending, controller.signal)

        if (redirectStatuses.has(response.status)) {
          const location = response.headers.get('location')
          cancelBody(response)
          if (redirects >= maximumRedirects) throw new Error('object_storage_sts_redirect_limit')
          if (!location) throw new Error('object_storage_sts_redirect_invalid')
          let next: URL
          try {
            next = new URL(location, current.url)
          } catch {
            throw new Error('object_storage_sts_redirect_invalid')
          }
          const nextEndpoint = await validateStsEndpoint(
            next.toString(),
            lookup,
            controller.signal,
            Boolean(options.networkTransport),
          )
          headers = nextEndpoint.url.origin === current.url.origin ? requestHeaders : {}
          current = nextEndpoint
          continue
        }

        if (!response.ok) {
          cancelBody(response)
          throw new Error(`object_storage_sts_http_${response.status}`)
        }
        if (!jsonContentType(response.headers.get('content-type'))) {
          cancelBody(response)
          throw new Error('object_storage_sts_content_type_invalid')
        }

        const text = await readBoundedText(response, maximumBytes, controller.signal)
        let body: unknown
        try {
          body = text ? JSON.parse(text) : undefined
        } catch {
          throw new Error('object_storage_sts_response_invalid')
        }

        const credentials = decodeTemporaryCredentials(body, config.vendor)
        if (credentials.expiration !== undefined) {
          const expiresAt = expirationTime(credentials.expiration)
          const refreshWindow = Math.max(0, config.credentialRefreshBeforeExpireSeconds) * 1_000
          if (!Number.isFinite(expiresAt) || expiresAt <= (options.now ?? Date.now)() + refreshWindow) {
            throw new Error('object_storage_sts_credentials_expired')
          }
        }
        return credentials
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(timedOut ? 'object_storage_sts_timeout' : 'object_storage_sts_cancelled')
        }
        if (error instanceof Error && (error.message.startsWith('object_storage_') ||
            'messageKey' in error)) throw error
        throw new Error('object_storage_sts_request_failed')
      } finally {
        await dispatcher?.close()
      }
    }
  } catch (error) {
    if (controller.signal.aborted || (error instanceof Error && error.message === 'object_storage_sts_aborted')) {
      throw new Error(timedOut ? 'object_storage_sts_timeout' : 'object_storage_sts_cancelled')
    }
    throw error
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', cancel)
  }
}
