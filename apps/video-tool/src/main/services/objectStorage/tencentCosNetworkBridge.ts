import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { Agent, type RequestOptions, request } from 'node:https'
import { ProviderTransportError } from '@hoodmagic/video-core'
import type COS from 'cos-nodejs-sdk-v5'
import type { MainExternalNetworkTransport, MainNodeHttpsAgentLease } from '../../network/MainExternalNetworkTransport'

type CosRequestOptions = {
  url: string
  agent?: Agent
  proxy?: null
  tunnel?: boolean
  followRedirect?: boolean
  strictSSL?: boolean
  httpModules?: { 'https:': { request(options: RequestOptions): ReturnType<typeof request> } }
}

/**
 * Locked COS 3.0.0 sdk/base.js emits before-send with the signed request.
 * Locked cos-request 1.3.3 accepts agent and httpModules without changing
 * signatures. The module wrapper observes errors only: all sockets still
 * come from Main's route/snapshot/DNS/CONNECT/TLS agent.
 */
export const bindTencentCosNetworkBridge = (
  client: Pick<COS, 'on' | 'off'>,
  transport: MainExternalNetworkTransport,
  signal: AbortSignal,
  timeoutMs: number,
) => {
  const createAgent = transport.createNodeHttpsAgent
  if (!createAgent) throw new Error('object_storage_node_https_agent_required:tencent-cos')
  const leases = new Set<MainNodeHttpsAgentLease>()
  const rejectedAgent = new Agent({ keepAlive: false, maxSockets: 1, maxFreeSockets: 0 })
  const retryError = new Error('object_storage_sdk_retry_disabled')
  // COS base.js retries non-stream requests up to four times regardless of
  // ChunkRetryTimes. Deny every additional socket, not just host switching.
  // This agent never performs DNS or a connection and invents no HTTP status.
  rejectedAgent.createConnection = (_options, callback) => {
    queueMicrotask(() => callback?.(retryError, undefined as never))
    return undefined
  }
  let sent = false
  let closed = false
  let firstFailure: unknown
  const correlationId = randomUUID()
  const remember = (error: unknown) => {
    if (firstFailure) return
    if (error instanceof ProviderTransportError) {
      firstFailure = error
      return
    }
    const code = (error as { code?: unknown } | undefined)?.code
    const timedOut = typeof code === 'string' && /TIMEDOUT|TIMEOUT/u.test(code)
    // SDK util.error strips Error properties. Capture the original structured
    // Main failure before that conversion; other request errors are redacted.
    firstFailure = new ProviderTransportError({
      code: timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_PROTOCOL_ERROR',
      messageKey: timedOut ? 'network_timeout' : 'network_connection',
      retryable: false,
      correlationId,
      diagnostic: { stage: 'request' },
    })
  }
  const observeResponse = (response: IncomingMessage) => {
    const statusCode = response.statusCode ?? 0
    if (statusCode >= 300) {
      // Never return SDK error.url (signed URL), raw XML, or signed headers.
      firstFailure ??= Object.assign(
        new ProviderTransportError({
          code: statusCode === 401 ? 'AUTH_INVALID' : 'PROVIDER_UNAVAILABLE',
          messageKey:
            statusCode === 401
              ? 'provider_auth_invalid'
              : statusCode === 403
                ? 'provider_access_forbidden'
                : 'object_storage_http_error',
          correlationId,
          retryable: false,
          diagnostic: { stage: 'response', httpStatus: statusCode },
        }),
        { statusCode },
      )
    }
    let bytes = 0
    response.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 1_048_576) {
        const error = new ProviderTransportError({
          code: 'PROVIDER_PROTOCOL_ERROR',
          messageKey: 'object_storage_response_too_large',
          correlationId,
          retryable: false,
          diagnostic: { stage: 'response' },
        })
        remember(error)
        response.destroy(error)
      }
    })
  }
  const beforeSend = (options?: CosRequestOptions) => {
    if (!options) return
    options.proxy = null // Explicitly disables cos-request's env proxy lookup.
    options.tunnel = false
    options.followRedirect = false
    options.strictSSL = true
    options.httpModules = {
      'https:': {
        request: (requestOptions) => {
          const outgoing = request(requestOptions)
          outgoing.once('error', remember)
          outgoing.once('response', observeResponse)
          return outgoing
        },
      },
    }
    if (sent || closed || signal.aborted) {
      options.agent = rejectedAgent
      return
    }
    sent = true
    // Event listeners run synchronously inside asynchronous SDK callbacks.
    // Do not throw there: reject via the request's agent callback instead.
    try {
      const lease = createAgent(options.url, signal, timeoutMs)
      leases.add(lease)
      options.agent = lease.agent
    } catch (error) {
      remember(error)
      options.agent = rejectedAgent
    }
  }
  client.on('before-send', beforeSend)
  return {
    getFailure: () => firstFailure,
    dispose: () => {
      closed = true
      for (const lease of leases) lease.dispose()
      leases.clear()
      rejectedAgent.destroy()
    },
    detach: () => client.off('before-send', beforeSend),
  }
}
