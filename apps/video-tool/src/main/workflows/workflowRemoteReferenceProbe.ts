import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'

import ipaddr from 'ipaddr.js'
import type { MainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'

export type WorkflowRemoteReferenceProbeErrorCode =
  | 'invalid_remote_url'
  | 'remote_probe_timeout'
  | 'remote_probe_unreachable'
  | 'remote_probe_rejected'
  | 'remote_probe_redirect_invalid'
  | 'remote_probe_redirect_limit'
  | 'remote_probe_address_not_public'

export class WorkflowRemoteReferenceProbeError extends Error {
  constructor(readonly code: WorkflowRemoteReferenceProbeErrorCode) {
    super(code)
    this.name = 'WorkflowRemoteReferenceProbeError'
  }
}

export type RemoteVideoReferenceProbe = (url: string, signal?: AbortSignal) => Promise<void>

export type RemoteProbeAddress = Readonly<{ address: string; family: 4 | 6 }>
export type RemoteProbeResponse = Readonly<{
  status: number
  headers: Readonly<Record<string, string>>
  cancel(): void | Promise<void>
}>
export type RemoteProbeTransport = (
  url: URL,
  address: RemoteProbeAddress,
  options: Readonly<{ signal: AbortSignal }>,
) => Promise<RemoteProbeResponse>

export type WorkflowRemoteReferenceProbeOptions = {
  lookup?: (hostname: string) => Promise<readonly RemoteProbeAddress[]>
  transport?: RemoteProbeTransport
  networkTransport?: MainExternalNetworkTransport
  timeoutMs?: number
}

const redirectStatuses = new Set([301, 302, 303, 307, 308])

const addressFamily = (address: string): 4 | 6 | undefined => {
  try {
    return ipaddr.parse(address.replace(/^\[|\]$/g, '')).kind() === 'ipv4' ? 4 : 6
  } catch {
    return undefined
  }
}

const isPublicAddress = (address: string): boolean => {
  try {
    return ipaddr.process(address.replace(/^\[|\]$/g, '')).range() === 'unicast'
  } catch {
    return false
  }
}

const remoteUrl = (value: string, base?: URL): URL | undefined => {
  try {
    const parsed = base ? new URL(value, base) : new URL(value)
    const literalHost = parsed.hostname.replace(/^\[|\]$/g, '')
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      !parsed.hostname ||
      (addressFamily(literalHost) !== undefined && !isPublicAddress(literalHost))
    ) {
      return undefined
    }
    return parsed
  } catch {
    return undefined
  }
}

const defaultLookup = async (hostname: string): Promise<readonly RemoteProbeAddress[]> => {
  try {
    const addresses = await dnsLookup(hostname, { all: true, verbatim: true })
    return addresses.map((entry) => ({ address: entry.address, family: entry.family as 4 | 6 }))
  } catch {
    throw new WorkflowRemoteReferenceProbeError('remote_probe_unreachable')
  }
}

const defaultTransport: RemoteProbeTransport = (url, address, options) =>
  new Promise((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        signal: options.signal,
        lookup: ((
          _hostname: string,
          _options: unknown,
          callback: (error: Error | null, resolvedAddress: string, family: number) => void,
        ) => callback(null, address.address, address.family)) as never,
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
          cancel: () => {
            response.destroy()
          },
        })
      },
    )
    request.on('error', reject)
    request.end()
  })

const validateAddresses = (addresses: readonly RemoteProbeAddress[]): RemoteProbeAddress => {
  const first = addresses[0]
  if (
    first === undefined ||
    addresses.some((entry) => addressFamily(entry.address) !== entry.family || !isPublicAddress(entry.address))
  ) {
    throw new WorkflowRemoteReferenceProbeError('remote_probe_address_not_public')
  }
  return first
}

const cancelResponse = (response: RemoteProbeResponse): void => {
  try {
    void Promise.resolve(response.cancel()).catch(() => undefined)
  } catch {
    // Cancellation cannot replace the stable probe result.
  }
}

const createAbortGate = (
  signal: AbortSignal,
): Readonly<{
  race<T>(operation: Promise<T>): Promise<T>
  dispose(): void
}> => {
  let removeListener = (): void => undefined
  const aborted = new Promise<never>((_resolve, reject) => {
    const onAbort = (): void => reject(signal.reason)
    if (signal.aborted) onAbort()
    else {
      signal.addEventListener('abort', onAbort, { once: true })
      removeListener = () => signal.removeEventListener('abort', onAbort)
    }
  })
  void aborted.catch(() => undefined)
  return {
    race: <T>(operation: Promise<T>) => Promise.race([operation, aborted]),
    dispose: removeListener,
  }
}

export const createWorkflowRemoteReferenceProbe = (
  options: WorkflowRemoteReferenceProbeOptions = {},
): RemoteVideoReferenceProbe => {
  const lookup = options.lookup ?? defaultLookup
  const transport = options.transport ?? defaultTransport
  const timeoutMs = options.timeoutMs ?? 5_000

  return async (value: string, externalSignal?: AbortSignal): Promise<void> => {
    const initialUrl = remoteUrl(value)
    if (!initialUrl) throw new WorkflowRemoteReferenceProbeError('invalid_remote_url')
    let currentUrl: URL = initialUrl

    const controller = new AbortController()
    let abortCause: 'external' | 'timeout' | undefined
    const abort = (cause: 'external' | 'timeout', reason: unknown): void => {
      if (abortCause) return
      abortCause = cause
      controller.abort(reason)
    }
    const onExternalAbort = (): void => abort('external', externalSignal?.reason)
    if (externalSignal?.aborted) onExternalAbort()
    else externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
    const timeout = setTimeout(
      () => abort('timeout', new DOMException('Remote probe timed out.', 'TimeoutError')),
      timeoutMs,
    )
    const abortGate = createAbortGate(controller.signal)
    let redirects = 0

    try {
      while (true) {
        let response: RemoteProbeResponse
        if (options.networkTransport) {
          const pending = options.networkTransport.fetch(currentUrl, {
            method: 'GET', headers: { Range: 'bytes=0-0' },
            redirect: 'manual', signal: controller.signal,
          }, { purpose: 'reference-material' })
          void pending.then(value => {
            if (controller.signal.aborted) void value.body?.cancel().catch(() => undefined)
          }, () => undefined)
          try {
            const value = await abortGate.race(pending)
            response = {
              status: value.status,
              headers: Object.fromEntries(value.headers.entries()),
              cancel: () => value.body?.cancel(),
            }
          } catch {
            throw new WorkflowRemoteReferenceProbeError(
              abortCause === 'timeout' ? 'remote_probe_timeout' : 'remote_probe_unreachable',
            )
          }
        } else {
        const hostname = currentUrl.hostname.replace(/^\[|\]$/g, '')
        const literalFamily = addressFamily(hostname)
        let addresses: readonly RemoteProbeAddress[]
        try {
          addresses =
            literalFamily === undefined
              ? await abortGate.race(Promise.resolve().then(() => lookup(hostname)))
              : [{ address: hostname, family: literalFamily }]
        } catch (error) {
          if (abortCause === 'timeout') throw new WorkflowRemoteReferenceProbeError('remote_probe_timeout')
          if (abortCause === 'external') throw new WorkflowRemoteReferenceProbeError('remote_probe_unreachable')
          if (error instanceof WorkflowRemoteReferenceProbeError) throw error
          throw new WorkflowRemoteReferenceProbeError('remote_probe_unreachable')
        }
        const address = validateAddresses(addresses)

        try {
          response = await abortGate.race(transport(currentUrl, address, { signal: controller.signal }))
        } catch {
          throw new WorkflowRemoteReferenceProbeError(
            abortCause === 'timeout' ? 'remote_probe_timeout' : 'remote_probe_unreachable',
          )
        }
        }
        cancelResponse(response)

        if (response.status === 200 || response.status === 206) return
        if (!redirectStatuses.has(response.status)) {
          throw new WorkflowRemoteReferenceProbeError('remote_probe_rejected')
        }
        if (redirects >= 3) {
          throw new WorkflowRemoteReferenceProbeError('remote_probe_redirect_limit')
        }
        const location = response.headers.location
        const nextUrl: URL | undefined = location ? remoteUrl(location, currentUrl) : undefined
        if (!nextUrl) {
          throw new WorkflowRemoteReferenceProbeError('remote_probe_redirect_invalid')
        }
        redirects += 1
        currentUrl = nextUrl
      }
    } finally {
      abortGate.dispose()
      clearTimeout(timeout)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }
  }
}

export const workflowRemoteReferenceProbe = createWorkflowRemoteReferenceProbe()
