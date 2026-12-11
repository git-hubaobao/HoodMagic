import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'

import ipaddr from 'ipaddr.js'
import type { MainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'
import { ProviderTransportError } from '@hoodmagic/video-core'

export type RemoteAddress = { address: string; family: 4 | 6 }
export type PinnedRemoteResponse = {
  status: number
  headers: Record<string, string>
  body: AsyncIterable<Uint8Array>
  cancel(): void | Promise<void>
}
export type PinnedRemoteTransport = (
  url: URL,
  address: RemoteAddress,
  options: { signal: AbortSignal },
) => Promise<PinnedRemoteResponse>

export class SafeRemoteImageDownloadError extends Error {
  constructor(
    readonly code:
      | 'invalid_remote_image_url'
      | 'remote_address_not_public'
      | 'remote_dns_failed'
      | 'remote_download_failed'
      | 'remote_download_timeout'
      | 'remote_download_aborted'
      | 'remote_redirect_invalid'
      | 'remote_redirect_limit'
      | 'remote_image_too_large'
      | 'remote_response_rejected',
  ) {
    super(code)
    this.name = 'SafeRemoteImageDownloadError'
  }
}

export type SafeRemoteImageDownloadOptions = {
  lookup?: (hostname: string) => Promise<RemoteAddress[]>
  transport?: PinnedRemoteTransport
  /**
   * Main's shared external route. This path deliberately does not resolve
   * DNS locally: the injected Main transport chooses direct/proxy/system
   * routing and owns the corresponding address policy.
   */
  networkTransport?: MainExternalNetworkTransport
  maxBytes?: number
  timeoutMs?: number
  signal?: AbortSignal
}

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 30_000
const redirectStatuses = new Set([301, 302, 303, 307, 308])

export const isPublicRemoteAddress = (address: string): boolean => {
  const normalized = address.replace(/^\[|\]$/g, '')
  try {
    return ipaddr.process(normalized).range() === 'unicast'
  } catch {
    return false
  }
}

const remoteAddressFamily = (address: string): 4 | 6 | undefined => {
  try {
    return ipaddr.parse(address.replace(/^\[|\]$/g, '')).kind() === 'ipv4' ? 4 : 6
  } catch {
    return undefined
  }
}

const parseSafeUrl = (value: string, base?: URL): URL => {
  let url: URL
  try {
    url = base ? new URL(value, base) : new URL(value)
  } catch {
    throw new SafeRemoteImageDownloadError('invalid_remote_image_url')
  }
  const literalHost = url.hostname.replace(/^\[|\]$/g, '')
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) {
    throw new SafeRemoteImageDownloadError('invalid_remote_image_url')
  }
  if (remoteAddressFamily(literalHost) !== undefined && !isPublicRemoteAddress(literalHost)) {
    throw new SafeRemoteImageDownloadError('remote_address_not_public')
  }
  return url
}

const defaultLookup = async (hostname: string): Promise<RemoteAddress[]> => {
  try {
    const addresses = await dnsLookup(hostname, { all: true, verbatim: true })
    return addresses.map((item) => ({ address: item.address, family: item.family as 4 | 6 }))
  } catch {
    throw new SafeRemoteImageDownloadError('remote_dns_failed')
  }
}

export const createPinnedRemoteLookup =
  (address: RemoteAddress) =>
  (_hostname: string, lookupOptions: Readonly<{ all?: boolean }>, callback: (...args: unknown[]) => void): void => {
    if (lookupOptions.all) {
      callback(null, [{ address: address.address, family: address.family }])
      return
    }
    callback(null, address.address, address.family)
  }

const defaultTransport: PinnedRemoteTransport = (url, address, options) =>
  new Promise((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        method: 'GET',
        signal: options.signal,
        lookup: createPinnedRemoteLookup(address) as never,
      },
      (response) => {
        const headers: Record<string, string> = {}
        for (const [name, value] of Object.entries(response.headers)) {
          if (typeof value === 'string') headers[name.toLowerCase()] = value
          else if (Array.isArray(value)) headers[name.toLowerCase()] = value.join(', ')
        }
        resolve({
          status: response.statusCode ?? 0,
          headers,
          body: response,
          cancel: () => {
            response.destroy()
          },
        })
      },
    )
    request.on('error', reject)
    request.end()
  })

const responseAsPinnedRemoteResponse = (response: Response): PinnedRemoteResponse => {
  const reader = response.body?.getReader()
  const body: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]: () => ({
      next: async (): Promise<IteratorResult<Uint8Array>> => {
        if (!reader) return { done: true, value: undefined }
        const result = await reader.read()
        if (result.done) reader.releaseLock()
        return result.done ? { done: true, value: undefined } : { done: false, value: result.value }
      },
    }),
  }
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body,
    cancel: async () => {
      try {
        if (reader) await reader.cancel()
        else await response.body?.cancel()
      } finally {
        try {
          reader?.releaseLock()
        } catch {
          // The terminal downloader error remains authoritative.
        }
      }
    },
  }
}

const createAbortGate = (
  signal: AbortSignal,
): {
  race<T>(operation: Promise<T>): Promise<T>
  dispose(): void
} => {
  let removeAbortListener: () => void = () => undefined
  const aborted = new Promise<never>((_resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else {
      signal.addEventListener('abort', onAbort, { once: true })
      removeAbortListener = () => signal.removeEventListener('abort', onAbort)
    }
  })
  void aborted.catch(() => undefined)

  return {
    race: <T>(operation: Promise<T>) => Promise.race([operation, aborted]),
    dispose: () => removeAbortListener(),
  }
}

const createRemoteCanceller = (remote: PinnedRemoteResponse): (() => void) => {
  let started = false
  return () => {
    if (started) return
    started = true
    try {
      void Promise.resolve(remote.cancel()).catch(() => undefined)
    } catch {
      // Remote cancellation is best-effort and cannot replace the original terminal cause.
    }
  }
}

export const downloadSafeRemoteImage = async (
  value: string,
  options: SafeRemoteImageDownloadOptions = {},
): Promise<{ bytes: Uint8Array; finalUrl: string }> => {
  const lookup = options.lookup ?? defaultLookup
  const transport = options.transport ?? defaultTransport
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const controller = new AbortController()
  let firstAbort: 'external' | 'timeout' | undefined
  const abort = (cause: 'external' | 'timeout', reason: unknown) => {
    if (firstAbort) return
    firstAbort = cause
    controller.abort(reason)
  }
  const externalAbort = () => abort('external', options.signal?.reason)
  if (options.signal?.aborted) externalAbort()
  else options.signal?.addEventListener('abort', externalAbort, { once: true })
  const timeout = setTimeout(
    () => abort('timeout', new DOMException('Remote image download timed out.', 'TimeoutError')),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  )
  const abortGate = createAbortGate(controller.signal)

  try {
    let url = parseSafeUrl(value)
    let redirects = 0
    while (true) {
      if (controller.signal.aborted) {
        throw new SafeRemoteImageDownloadError(
          firstAbort === 'timeout' ? 'remote_download_timeout' : 'remote_download_aborted',
        )
      }
      let remote: PinnedRemoteResponse | undefined
      if (options.networkTransport) {
        try {
          const pending = options.networkTransport.fetch(
              url,
              {
                method: 'GET',
                redirect: 'manual',
                signal: controller.signal,
              },
              { purpose: 'remote-image-download' },
            )
          void pending.then(value => {
            if (controller.signal.aborted) void value.body?.cancel().catch(() => undefined)
          }, () => undefined)
          const response = await abortGate.race(pending)
          remote = responseAsPinnedRemoteResponse(response)
        } catch (error) {
          if (!firstAbort && error instanceof ProviderTransportError) throw error
          // The shared Main transport has already performed route and address
          // validation. Preserve this downloader's bounded error contract.
        }
      } else {
        const host = url.hostname.replace(/^\[|\]$/g, '')
        const literalFamily = remoteAddressFamily(host)
        let addresses: RemoteAddress[]
        if (literalFamily !== undefined) {
          addresses = [{ address: host, family: literalFamily }]
        } else {
          try {
            addresses = await abortGate.race(Promise.resolve().then(() => lookup(host)))
          } catch (error) {
            if (firstAbort === 'timeout') throw new SafeRemoteImageDownloadError('remote_download_timeout')
            if (firstAbort === 'external') throw new SafeRemoteImageDownloadError('remote_download_aborted')
            if (error instanceof SafeRemoteImageDownloadError) throw error
            throw new SafeRemoteImageDownloadError('remote_dns_failed')
          }
        }
        if (
          !addresses.length ||
          addresses.some(
            (address) =>
              remoteAddressFamily(address.address) !== address.family || !isPublicRemoteAddress(address.address),
          )
        ) {
          throw new SafeRemoteImageDownloadError('remote_address_not_public')
        }
        for (const address of addresses) {
          try {
            remote = await abortGate.race(transport(url, address, { signal: controller.signal }))
            break
          } catch {
            if (firstAbort) break
          }
        }
      }
      if (!remote) {
        if (firstAbort === 'timeout') throw new SafeRemoteImageDownloadError('remote_download_timeout')
        if (firstAbort === 'external') throw new SafeRemoteImageDownloadError('remote_download_aborted')
        throw new SafeRemoteImageDownloadError('remote_download_failed')
      }

      const cancelRemote = createRemoteCanceller(remote)
      if (redirectStatuses.has(remote.status)) {
        cancelRemote()
        if (redirects >= 3) throw new SafeRemoteImageDownloadError('remote_redirect_limit')
        const location = remote.headers.location
        if (!location) throw new SafeRemoteImageDownloadError('remote_redirect_invalid')
        try {
          url = parseSafeUrl(location, url)
        } catch (error) {
          if (error instanceof SafeRemoteImageDownloadError && error.code === 'remote_address_not_public') throw error
          throw new SafeRemoteImageDownloadError('remote_redirect_invalid')
        }
        redirects += 1
        continue
      }
      if (remote.status < 200 || remote.status >= 300) {
        cancelRemote()
        throw new SafeRemoteImageDownloadError('remote_response_rejected')
      }
      const declared = Number(remote.headers['content-length'])
      if (Number.isFinite(declared) && declared > maxBytes) {
        cancelRemote()
        throw new SafeRemoteImageDownloadError('remote_image_too_large')
      }
      const chunks: Buffer[] = []
      let size = 0
      const iterator = remote.body[Symbol.asyncIterator]()
      const cancelOnAbort = () => {
        cancelRemote()
      }
      controller.signal.addEventListener('abort', cancelOnAbort, { once: true })
      try {
        while (true) {
          const result = await abortGate.race(Promise.resolve().then(() => iterator.next()))
          if (result.done) break
          const chunk = result.value
          size += chunk.byteLength
          if (size > maxBytes) throw new SafeRemoteImageDownloadError('remote_image_too_large')
          chunks.push(Buffer.from(chunk))
        }
      } catch (error) {
        cancelRemote()
        if (error instanceof SafeRemoteImageDownloadError || (!firstAbort && error instanceof ProviderTransportError)) throw error
        if (firstAbort === 'timeout') throw new SafeRemoteImageDownloadError('remote_download_timeout')
        if (firstAbort === 'external') throw new SafeRemoteImageDownloadError('remote_download_aborted')
        throw new SafeRemoteImageDownloadError('remote_download_failed')
      } finally {
        controller.signal.removeEventListener('abort', cancelOnAbort)
      }
      return { bytes: Buffer.concat(chunks), finalUrl: url.toString() }
    }
  } finally {
    abortGate.dispose()
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', externalAbort)
  }
}
