import { randomUUID } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { Agent as NodeHttpsAgent } from 'node:https'
import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import type { NetworkConfiguration } from '@hoodmagic/storage'
import { ProviderTransportError } from '@hoodmagic/video-core'
import ipaddr from 'ipaddr.js'
import { Agent } from 'undici'
import type { MainExternalRequestContext, MainNodeHttpsAgentLease } from '../../network/MainExternalNetworkTransport'
import {
  createNetworkConnector,
  isNetworkTlsFailure,
  type NetworkConnectionCandidate,
  parseSystemProxyCandidates,
} from '../../network/MainNetworkConnectors'

export type ProviderRemoteAddress = Readonly<{ address: string; family: 4 | 6 }>
export type MainNetworkResponseMetadata = Readonly<{
  requestId: string
  networkRevision: number
  actualRoute: 'direct' | 'proxy'
}>
const responseMetadata = new WeakMap<Response, MainNetworkResponseMetadata>()
export const networkResponseMetadata = (response: Response): MainNetworkResponseMetadata | undefined =>
  responseMetadata.get(response)
export type MainProviderTransportPolicyOptions = Readonly<{
  fetchImpl?: ProviderFetch
  lookup?: (hostname: string) => Promise<readonly ProviderRemoteAddress[]>
  /** Only project-owned, isolated acceptance fixtures opt into loopback. */
  allowLoopback?: boolean
  getNetworkConfiguration?: () => Promise<NetworkConfiguration | undefined>
  getTransportSnapshot?: () => Promise<
    Readonly<{
      configuration: NetworkConfiguration
      proxyCredential?: { username?: string; password?: string }
    }>
  >
  resolveSystemProxy?: (target: string) => Promise<string>
  getProxyCredential?: (credentialId: string) => Promise<{ username?: string; password?: string } | undefined>
  /** A fixture CA adds trust without disabling certificate verification. */
  tlsCa?: string
  routeTimeoutMs?: number
  connectTimeoutMs?: number
  requestTimeoutMs?: number
  maxActiveRequests?: number
}>

const literalAddressFamily = (hostname: string): 4 | 6 | undefined => {
  try {
    return ipaddr.parse(hostname.replace(/^\[|\]$/gu, '')).kind() === 'ipv4' ? 4 : 6
  } catch {
    return undefined
  }
}
const isAllowedAddress = (address: string, allowLoopback: boolean): boolean => {
  try {
    const range = ipaddr.process(address.replace(/^\[|\]$/gu, '')).range()
    return range === 'unicast' || (allowLoopback && range === 'loopback')
  } catch {
    return false
  }
}
const defaultLookup = async (hostname: string): Promise<readonly ProviderRemoteAddress[]> =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map((entry) => ({
    address: entry.address,
    family: entry.family as 4 | 6,
  }))

export class NetworkTransportError extends ProviderTransportError {
  readonly stage: 'route' | 'dns' | 'connection' | 'request'
  readonly networkRevision: number
  constructor(messageKey: string, stage: NetworkTransportError['stage'], revision: number, requestId: string) {
    super({
      code:
        messageKey === 'network_timeout'
          ? 'PROVIDER_TIMEOUT'
          : messageKey === 'network_cancelled'
            ? 'CANCELED'
            : 'PROVIDER_PROTOCOL_ERROR',
      // A fetch error cannot prove whether an upstream write was accepted.
      // Explicit UI retry is separate; transport never authorizes resubmission.
      messageKey,
      retryable: false,
      correlationId: requestId,
      details: { networkRevision: revision, networkStage: stage, requestId },
    })
    this.stage = stage
    this.networkRevision = revision
  }
}
const transportReason = (error: unknown): string => {
  if (error instanceof ProviderTransportError) return error.messageKey
  const entry = error as { message?: string; code?: string; cause?: unknown } | undefined
  if (entry?.message && /^(network_|provider_transport_|provider\.redirect_)/u.test(entry.message)) return entry.message
  if (entry?.cause) return transportReason(entry.cause)
  if (isNetworkTlsFailure(error)) return 'network_tls'
  if (entry?.code && ['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL'].includes(entry.code)) return 'network_dns'
  if (entry?.code && /TIMEOUT/u.test(entry.code)) return 'network_timeout'
  return 'network_connection'
}
/** Forward only a closed reason; callers' raw exceptions never cross IPC. */
const networkAbortReason = (signal: AbortSignal | undefined): 'network_timeout' | 'network_cancelled' => {
  const reason: unknown = signal?.reason
  return reason === 'network_timeout' ||
    (reason !== null && typeof reason === 'object' && 'name' in reason && reason.name === 'TimeoutError')
    ? 'network_timeout'
    : 'network_cancelled'
}
export const createPinnedProviderDispatcher = (address: ProviderRemoteAddress): Agent =>
  new Agent({
    connect: {
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [address])
        else callback(null, address.address, address.family)
      },
    },
  })
const bounded = <T>(operation: Promise<T>, signal: AbortSignal, timeoutMs: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const abort = () => finish(undefined, new Error('network_cancelled'))
    const timer = setTimeout(() => finish(undefined, new Error('network_timeout')), timeoutMs)
    let finished = false
    const finish = (value?: T, error?: unknown) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(value as T)
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    operation.then(
      (value) => finish(value),
      (error) => finish(undefined, error),
    )
  })

/** Each request retains its configuration/credential snapshot and dispatcher through body EOF or cancellation. */
export class MainProviderHttpTransportPolicy {
  private readonly fetchImpl: ProviderFetch
  private readonly lookup: NonNullable<MainProviderTransportPolicyOptions['lookup']>
  private readonly active = new Map<AbortController, Agent | undefined>()
  private readonly nodeActive = new Map<AbortController, NodeHttpsAgent>()
  private disposed = false
  constructor(private readonly options: MainProviderTransportPolicyOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.lookup = options.lookup ?? defaultLookup
  }
  readonly fetch: ProviderFetch = async (input, init) => this.fetchValidated(input, init, false)
  readonly fetchWithNetworkConfiguration = async (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    configuration: NetworkConfiguration,
    credential?: { username?: string; password?: string },
  ): Promise<Response> => this.fetchValidated(input, init, false, configuration, credential)
  /** Header-free public artifact download, DNS pinned and redirects refused. */
  readonly fetchPublicAudioResult: ProviderFetch = async (input, init) => {
    const target = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url)
    // Keep historical Bailian HTTP OSS support constrained to its original route.
    if (target.protocol === 'http:' && /^[a-z0-9][a-z0-9-]*\.oss-cn-beijing\.aliyuncs\.com$/u.test(target.hostname))
      return this.fetchBailianAudioResult(input, init)
    if (input instanceof Request || (init?.method ?? 'GET') !== 'GET' || init?.body || [...new Headers(init?.headers).keys()].length)
      throw new Error('provider_transport_target_invalid')
    const response = await this.fetchValidated(input, init, false)
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      throw new Error('provider.redirect_security_invalid')
    }
    return response
  }
  readonly fetchBailianAudioResult: ProviderFetch = async (input, init) => this.fetchValidated(input, init, true)
  readonly fetchWithContext = async (
    input: RequestInfo | URL,
    init?: RequestInit,
    context?: MainExternalRequestContext,
  ): Promise<Response> => {
    const budgets: Record<MainExternalRequestContext['purpose'], number> = {
      'provider-discovery': 20_000,
      'media-submit': 180_000,
      'media-stream': 600_000,
      'media-poll': 45_000,
      'media-cancel': 30_000,
      'remote-image-download': 300_000,
      'remote-video-download': 600_000,
      'reference-material': 45_000,
      'object-storage': 120_000,
      'object-storage-sts': 30_000,
      mcp: 180_000,
    }
    return this.fetchValidated(input, init, false, undefined, undefined, context ? budgets[context.purpose] : undefined, context?.purpose === 'mcp')
  }

  /**
   * SDK before-send hooks may attach this lease as their official request agent.
   * It delegates socket establishment to exactly the same route/DNS/TLS connector
   * as fetch, while leaving SDK signatures and response parsing untouched.
   */
  readonly createNodeHttpsAgent = (
    input: string | URL,
    signal?: AbortSignal,
    timeoutMs = 120_000,
  ): MainNodeHttpsAgentLease => {
    const requestId = randomUUID()
    let revision = 0
    let stage: NetworkTransportError['stage'] = 'route'
    let target: URL
    try {
      target = new URL(input)
    } catch {
      throw new NetworkTransportError('provider_transport_target_invalid', stage, revision, requestId)
    }
    const hostname = target.hostname.replace(/^\[|\]$/gu, '')
    const family = literalAddressFamily(hostname)
    if (target.protocol !== 'https:' || !hostname || target.username || target.password || target.hash) {
      throw new NetworkTransportError('provider_transport_target_invalid', stage, revision, requestId)
    }
    if (
      (family && !isAllowedAddress(hostname, this.options.allowLoopback === true)) ||
      (!this.options.allowLoopback && /^(localhost|.*\.(localhost|local|internal))$/iu.test(hostname))
    ) {
      throw new NetworkTransportError('provider_transport_target_forbidden', stage, revision, requestId)
    }
    if (signal?.aborted) {
      throw new NetworkTransportError(networkAbortReason(signal), stage, revision, requestId)
    }
    if (this.disposed || this.active.size + this.nodeActive.size >= (this.options.maxActiveRequests ?? 128)) {
      throw new NetworkTransportError('network_capacity', stage, revision, requestId)
    }
    const controller = new AbortController()
    const agent = new NodeHttpsAgent({ keepAlive: false, maxSockets: 1, maxFreeSockets: 0 })
    this.nodeActive.set(controller, agent)
    let timer: ReturnType<typeof setTimeout> | undefined
    let released = false
    const dispose = () => {
      if (released) return
      released = true
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      this.nodeActive.delete(controller)
      controller.abort()
      agent.destroy()
    }
    const terminate = (reason: string) => {
      controller.abort(reason)
      const error = new NetworkTransportError(reason, stage, revision, requestId)
      for (const sockets of Object.values(agent.sockets)) {
        for (const socket of sockets ?? []) socket.destroy(error)
      }
      agent.destroy()
    }
    const abort = () => {
      terminate(networkAbortReason(signal))
      dispose()
    }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    timer = setTimeout(
      () => {
        terminate('network_timeout')
        dispose()
      },
      Math.min(Math.max(timeoutMs, 1), 600_000),
    )
    timer.unref()
    agent.createConnection = (_connection, callback) => {
      if (!callback) {
        dispose()
        throw new Error('network_connection')
      }
      void (async () => {
        const snapshot = this.options.getTransportSnapshot
          ? await bounded(this.options.getTransportSnapshot(), controller.signal, this.options.routeTimeoutMs ?? 5_000)
          : {
              configuration: await bounded(
                this.options.getNetworkConfiguration?.() ?? Promise.resolve(undefined),
                controller.signal,
                this.options.routeTimeoutMs ?? 5_000,
              ),
            }
        revision = snapshot.configuration?.revision ?? 0
        const candidates = await this.resolveCandidates(
          target,
          snapshot.configuration,
          'proxyCredential' in snapshot ? snapshot.proxyCredential : undefined,
          controller.signal,
        )
        const connector = createNetworkConnector({
          candidates,
          signal: controller.signal,
          connectTimeoutMs: this.options.connectTimeoutMs ?? 10_000,
          ...(this.options.tlsCa ? { ca: this.options.tlsCa } : {}),
          resolveDirect: async () => {
            stage = 'dns'
            const addresses = await this.resolveAddresses(target, controller.signal)
            stage = 'connection'
            return addresses
          },
        })
        stage = 'connection'
        return await new Promise<import('node:net').Socket>((accept, reject) =>
          connector(
            {
              hostname,
              host: target.host,
              protocol: 'https:',
              port: target.port || '443',
            },
            (error, socket) => (error ? reject(error) : accept(socket)),
          ),
        )
      })().then(
        (socket) => {
          if (controller.signal.aborted) {
            socket.destroy()
            callback(
              new NetworkTransportError(
                controller.signal.reason === 'network_timeout' ? 'network_timeout' : 'network_cancelled',
                stage,
                revision,
                requestId,
              ),
              undefined as never,
            )
            dispose()
          } else {
            socket.once('close', dispose)
            callback(null, socket)
          }
        },
        (error: unknown) => {
          callback(
            new NetworkTransportError(
              controller.signal.aborted
                ? controller.signal.reason === 'network_timeout'
                  ? 'network_timeout'
                  : 'network_cancelled'
                : transportReason(error),
              stage,
              revision,
              requestId,
            ),
            undefined as never,
          )
          dispose()
        },
      )
      return undefined
    }
    return { agent, dispose }
  }

  private async fetchValidated(
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    audioResult: boolean,
    override?: NetworkConfiguration,
    credentialOverride?: { username?: string; password?: string },
    requestBudgetMs?: number,
    mcp = false,
  ): Promise<Response> {
    const requestId = randomUUID()
    let revision = override?.revision ?? 0
    let stage: NetworkTransportError['stage'] = 'route'
    let target: URL
    try {
      target = new URL(input instanceof Request ? input.url : input instanceof URL ? input.toString() : input)
    } catch {
      throw new NetworkTransportError('provider_transport_target_invalid', stage, revision, requestId)
    }
    const mcpLoopback = mcp && ['http:', 'https:'].includes(target.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname.toLowerCase())
    if (audioResult) {
      if (
        !['http:', 'https:'].includes(target.protocol) ||
        target.username ||
        target.password ||
        target.port ||
        target.hash ||
        !/^[a-z0-9][a-z0-9-]*\.oss-cn-beijing\.aliyuncs\.com$/u.test(target.hostname) ||
        (init?.method ?? 'GET') !== 'GET' ||
        [...new Headers(init?.headers).keys()].length ||
        init?.body ||
        input instanceof Request
      )
        throw new NetworkTransportError('provider_transport_target_invalid', stage, revision, requestId)
    } else if ((!mcpLoopback && target.protocol !== 'https:') || !target.hostname || target.username || target.password || target.hash) {
      throw new NetworkTransportError('provider_transport_target_invalid', stage, revision, requestId)
    }
    const host = target.hostname.replace(/^\[|\]$/gu, '')
    const family = literalAddressFamily(host)
    if (
      (family && !isAllowedAddress(host, mcpLoopback || this.options.allowLoopback === true)) ||
      (!mcpLoopback && !this.options.allowLoopback && /^(localhost|.*\.(localhost|local|internal))$/iu.test(host))
    )
      throw new NetworkTransportError('provider_transport_target_forbidden', stage, revision, requestId)
    if (this.disposed || this.active.size + this.nodeActive.size >= (this.options.maxActiveRequests ?? 128))
      throw new NetworkTransportError('network_capacity', stage, revision, requestId)
    const controller = new AbortController()
    const sourceSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const abort = () => controller.abort(networkAbortReason(sourceSignal ?? undefined))
    sourceSignal?.addEventListener('abort', abort, { once: true })
    if (sourceSignal?.aborted) abort()
    const timer = setTimeout(
      () => {
        controller.abort('network_timeout')
        release()
      },
      this.options.requestTimeoutMs ?? requestBudgetMs ?? 600_000,
    )
    timer.unref()
    this.active.set(controller, undefined)
    let released = false
    const release = () => {
      if (released) return
      released = true
      clearTimeout(timer)
      sourceSignal?.removeEventListener('abort', abort)
      const dispatcher = this.active.get(controller)
      this.active.delete(controller)
      if (dispatcher) void dispatcher.destroy().catch(() => {})
    }
    try {
      const snapshot =
        !override && this.options.getTransportSnapshot
          ? await bounded(this.options.getTransportSnapshot(), controller.signal, this.options.routeTimeoutMs ?? 5_000)
          : undefined
      const config =
        override ??
        snapshot?.configuration ??
        (await bounded(
          this.options.getNetworkConfiguration?.() ?? Promise.resolve(undefined),
          controller.signal,
          this.options.routeTimeoutMs ?? 5_000,
        ))
      revision = config?.revision ?? 0
      // An explicitly configured local MCP stays local even with a system or
      // manual proxy. All remote MCP traffic still uses the shared Main route.
      const candidates: readonly NetworkConnectionCandidate[] = mcpLoopback ? [{ kind: 'direct' }] : await this.resolveCandidates(
        target,
        config,
        credentialOverride ?? snapshot?.proxyCredential,
        controller.signal,
      )
      let actualRoute: 'direct' | 'proxy' = candidates[0]?.kind ?? 'direct'
      const resolveDirect = async () => {
        stage = 'dns'
        const addresses = await this.resolveAddresses(target, controller.signal, mcpLoopback)
        stage = 'connection'
        return addresses
      }
      // Injected acceptance fixtures run the same policy without opening real sockets.
      if (this.options.fetchImpl && candidates[0]?.kind === 'direct') await resolveDirect()
      const dispatcher = this.options.fetchImpl
        ? undefined
        : new Agent({
            connections: 1,
            pipelining: 1,
            connect: createNetworkConnector({
              candidates,
              resolveDirect,
              signal: controller.signal,
              connectTimeoutMs: this.options.connectTimeoutMs ?? 10_000,
              onConnected: (kind) => {
                actualRoute = kind
              },
              ...(this.options.tlsCa ? { ca: this.options.tlsCa } : {}),
            }),
          })
      this.active.set(controller, dispatcher)
      stage = 'connection'
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      if (headers.has('proxy-authorization')) throw new Error('provider_transport_target_invalid')
      const response = await this.fetchImpl(target.toString(), {
        ...(input instanceof Request ? { method: input.method, body: input.body } : {}),
        ...init,
        headers,
        signal: controller.signal,
        redirect: 'manual',
        credentials: 'omit',
        ...(dispatcher ? { dispatcher } : {}),
        ...(init?.body instanceof ReadableStream || (input instanceof Request && input.body) ? { duplex: 'half' } : {}),
      } as RequestInit)
      stage = 'request'
      if ((audioResult || mcp) && response.status >= 300 && response.status < 400) {
        await response.body?.cancel()
        throw new Error('provider.redirect_security_invalid')
      }
      if (!response.body) {
        responseMetadata.set(response, { requestId, networkRevision: revision, actualRoute })
        release()
        return response
      }
      const reader = response.body.getReader()
      let bodyReleased = false
      const releaseBody = () => {
        if (bodyReleased) return
        bodyReleased = true
        try {
          reader.releaseLock()
        } finally {
          release()
        }
      }
      const body = new ReadableStream<Uint8Array>({
        pull: async (stream) => {
          try {
            const next = await reader.read()
            if (bodyReleased) return
            if (next.done) {
              stream.close()
              releaseBody()
            } else stream.enqueue(next.value)
          } catch (error) {
            if (bodyReleased) return
            releaseBody()
            stream.error(
              new NetworkTransportError(
                controller.signal.aborted
                  ? controller.signal.reason === 'network_timeout'
                    ? 'network_timeout'
                    : 'network_cancelled'
                  : transportReason(error),
                'request',
                revision,
                requestId,
              ),
            )
          }
        },
        cancel: (reason) => {
          try {
            return reader.cancel(reason)
          } finally {
            // Cancellation closes pending reads immediately, even when the
            // native transport's cleanup promise rejects or never settles.
            // Keep that promise's outcome without retaining Main's lease.
            releaseBody()
          }
        },
      })
      const wrapped = new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      })
      Object.defineProperty(wrapped, 'url', { value: response.url || target.toString() })
      responseMetadata.set(wrapped, { requestId, networkRevision: revision, actualRoute })
      return wrapped
    } catch (error) {
      release()
      throw new NetworkTransportError(
        controller.signal.aborted
          ? controller.signal.reason === 'network_timeout'
            ? 'network_timeout'
            : 'network_cancelled'
          : transportReason(error),
        stage,
        revision,
        requestId,
      )
    }
  }
  private async resolveCandidates(
    target: URL,
    config: NetworkConfiguration | undefined,
    override: { username?: string; password?: string } | undefined,
    signal: AbortSignal,
  ): Promise<readonly NetworkConnectionCandidate[]> {
    if (!config || config.mode === 'direct') return [{ kind: 'direct' }]
    if (config.mode === 'manual') {
      const proxy = config.manualProxy
      if (
        !proxy ||
        !['http', 'https'].includes(proxy.protocol) ||
        !Number.isInteger(proxy.port) ||
        proxy.port < 1 ||
        proxy.port > 65535 ||
        !proxy.host ||
        /[\\\s/@?#]/u.test(proxy.host)
      )
        throw new Error('network_target_invalid')
      const credential = proxy.authEnabled
        ? (override ??
          (config.proxyCredentialId
            ? await bounded(
                this.options.getProxyCredential?.(config.proxyCredentialId) ?? Promise.resolve(undefined),
                signal,
                this.options.routeTimeoutMs ?? 5_000,
              )
            : undefined))
        : undefined
      if (proxy.authEnabled && !credential?.password) throw new Error('network_proxy_authentication')
      const host = proxy.host.includes(':') && !proxy.host.startsWith('[') ? `[${proxy.host}]` : proxy.host
      const url = new URL(`${proxy.protocol}://${host}:${proxy.port}`)
      return [
        {
          kind: 'proxy',
          url,
          ...(credential
            ? {
                authorization: `Basic ${Buffer.from(`${credential.username ?? proxy.username ?? ''}:${credential.password}`).toString('base64')}`,
              }
            : {}),
        },
      ]
    }
    if (!this.options.resolveSystemProxy) throw new Error('network_unsupported_proxy')
    return parseSystemProxyCandidates(
      await bounded(this.options.resolveSystemProxy(target.toString()), signal, this.options.routeTimeoutMs ?? 5_000),
    )
  }
  private async resolveAddresses(target: URL, signal: AbortSignal, mcpLoopback = false): Promise<readonly ProviderRemoteAddress[]> {
    const hostname = target.hostname.replace(/^\[|\]$/gu, '')
    const family = literalAddressFamily(hostname)
    let addresses: readonly ProviderRemoteAddress[]
    try {
      addresses = family
        ? [{ address: hostname, family }]
        : await bounded(this.lookup(hostname), signal, this.options.routeTimeoutMs ?? 5_000)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('network_')) throw error
      throw new Error('network_dns')
    }
    if (
      !addresses.length ||
      addresses.some(
        (entry) =>
          literalAddressFamily(entry.address) !== entry.family ||
          (mcpLoopback ? ipaddr.process(entry.address).range() !== 'loopback' : !isAllowedAddress(entry.address, this.options.allowLoopback === true)),
      )
    ) {
      if (addresses.some((entry) => /^198\.(18|19)\./u.test(entry.address))) throw new Error('network_fake_ip')
      throw new Error('provider_transport_target_forbidden')
    }
    return addresses
  }
  async dispose(): Promise<void> {
    this.disposed = true
    const dispatchers = [...this.active.values()].filter((value): value is Agent => value !== undefined)
    for (const controller of this.active.keys()) controller.abort()
    for (const [controller, agent] of this.nodeActive) {
      controller.abort()
      agent.destroy()
    }
    await Promise.all(dispatchers.map((dispatcher) => dispatcher.destroy().catch(() => {})))
    this.active.clear()
    this.nodeActive.clear()
  }
}
export const createMainProviderHttpTransportPolicy = (options: MainProviderTransportPolicyOptions = {}) =>
  new MainProviderHttpTransportPolicy(options)
