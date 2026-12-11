import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect as netConnect, type Socket } from 'node:net'
import { checkServerIdentity, connect as tlsConnect } from 'node:tls'
import type { buildConnector } from 'undici'

export type NetworkConnectionCandidate =
  | Readonly<{ kind: 'direct' }>
  | Readonly<{ kind: 'proxy'; url: URL; authorization?: string }>

export const isNetworkTlsFailure = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | undefined)?.code
  return (
    typeof code === 'string' && /CERT|TLS|SSL|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT/u.test(code)
  )
}

export const parseSystemProxyCandidates = (directive: string): readonly NetworkConnectionCandidate[] => {
  const candidates: NetworkConnectionCandidate[] = []
  for (const item of directive
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)) {
    if (item.toUpperCase() === 'DIRECT') {
      candidates.push({ kind: 'direct' })
      continue
    }
    const match = /^(PROXY|HTTP|HTTPS)\s+(\S+)$/iu.exec(item)
    if (!match?.[1] || !match[2]) throw new Error('network_unsupported_proxy')
    let url: URL
    try {
      url = new URL(`${match[1].toUpperCase() === 'HTTPS' ? 'https' : 'http'}://${match[2]}`)
    } catch {
      throw new Error('network_unsupported_proxy')
    }
    const declaredPort = /:(\d{1,5})$/u.exec(match[2])?.[1]
    if (
      !url.hostname ||
      !declaredPort ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      Number(declaredPort) < 1 ||
      Number(declaredPort) > 65535
    ) {
      throw new Error('network_unsupported_proxy')
    }
    candidates.push({ kind: 'proxy', url })
  }
  if (!candidates.length || candidates.length > 16) throw new Error('network_unsupported_proxy')
  return candidates
}

export type NetworkConnectorOptions = Readonly<{
  candidates: readonly NetworkConnectionCandidate[]
  resolveDirect: () => Promise<readonly Readonly<{ address: string; family: 4 | 6 }>[]>
  signal: AbortSignal
  connectTimeoutMs: number
  /** Explicit fixture CA adds trust; it never disables TLS verification. */
  ca?: string
  onConnected?: (kind: 'direct' | 'proxy') => void
}>

const socketReady = (socket: Socket, tls: boolean, signal: AbortSignal, timeoutMs: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const event = tls ? 'secureConnect' : 'connect'
    const abort = () => fail(new Error('network_cancelled'))
    const timer = setTimeout(() => fail(new Error('network_timeout')), timeoutMs)
    const clean = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      socket.removeListener(event, ready)
      socket.removeListener('error', fail)
    }
    const fail = (error: Error) => {
      clean()
      socket.once('error', () => {})
      socket.destroy()
      reject(error)
    }
    const ready = () => {
      clean()
      resolve(socket)
    }
    socket.once(event, ready)
    socket.once('error', fail)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })

const proxyTunnel = (
  candidate: Extract<NetworkConnectionCandidate, { kind: 'proxy' }>,
  authority: string,
  options: NetworkConnectorOptions,
): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const request = (candidate.url.protocol === 'https:' ? httpsRequest : httpRequest)({
      protocol: candidate.url.protocol,
      hostname: candidate.url.hostname.replace(/^\[|\]$/gu, ''),
      port: Number(candidate.url.port || (candidate.url.protocol === 'https:' ? 443 : 80)),
      method: 'CONNECT',
      path: authority,
      agent: false,
      headers: {
        host: authority,
        ...(candidate.authorization ? { 'proxy-authorization': candidate.authorization } : {}),
      },
      ...(options.ca ? { ca: options.ca } : {}),
    })
    const timer = setTimeout(() => fail(new Error('network_timeout')), options.connectTimeoutMs)
    const abort = () => fail(new Error('network_cancelled'))
    const clean = () => {
      clearTimeout(timer)
      options.signal.removeEventListener('abort', abort)
    }
    const fail = (error: Error) => {
      clean()
      request.destroy()
      reject(error)
    }
    request.once('error', fail)
    request.once('connect', (response, socket, head) => {
      clean()
      if (response.statusCode !== 200) {
        socket.destroy()
        reject(new Error(response.statusCode === 407 ? 'network_proxy_authentication' : 'network_proxy_unreachable'))
        return
      }
      if (head.length) socket.unshift(head)
      if (options.signal.aborted) {
        socket.destroy()
        reject(new Error('network_cancelled'))
        return
      }
      resolve(socket)
    })
    options.signal.addEventListener('abort', abort, { once: true })
    if (options.signal.aborted) abort()
    else request.end()
  })

/** Failover is confined to socket establishment, before undici can send an HTTP request body. */
export const createNetworkConnector =
  (options: NetworkConnectorOptions): buildConnector.connector =>
  (connection, callback) => {
    void (async () => {
      const hostname = connection.hostname.replace(/^\[|\]$/gu, '')
      const tls = connection.protocol === 'https:'
      const port = Number(connection.port || (tls ? 443 : 80))
      const authority = `${hostname.includes(':') ? `[${hostname}]` : hostname}:${port}`
      const servername = hostname.includes(':') || /^\d+\.\d+\.\d+\.\d+$/u.test(hostname) ? undefined : hostname
      let lastError: unknown = new Error('network_proxy_unreachable')
      for (const candidate of options.candidates) {
        if (options.signal.aborted) throw new Error('network_cancelled')
        if (candidate.kind === 'proxy') {
          let socket: Socket
          try {
            socket = await proxyTunnel(candidate, authority, options)
          } catch (error) {
            const failure = error as { message?: string; code?: string }
            lastError =
              isNetworkTlsFailure(error) ||
              /^(network_timeout|network_cancelled|network_proxy_authentication)$/u.test(failure.message ?? '')
                ? error
                : new Error('network_proxy_unreachable')
            if (error instanceof Error && ['network_proxy_authentication', 'network_cancelled'].includes(error.message))
              throw error
            continue
          }
          // Target TLS errors after a successful tunnel are never retried.
          if (tls)
            socket = await socketReady(
              tlsConnect({
                socket,
                ...(servername ? { servername } : {}),
                checkServerIdentity: (_name, certificate) => checkServerIdentity(hostname, certificate),
                ...(options.ca ? { ca: options.ca } : {}),
              }),
              true,
              options.signal,
              options.connectTimeoutMs,
            )
          options.onConnected?.('proxy')
          return socket
        }
        let addresses: Awaited<ReturnType<NetworkConnectorOptions['resolveDirect']>>
        try {
          addresses = await options.resolveDirect()
        } catch (error) {
          lastError = error
          if (options.signal.aborted) throw error
          // DNS and address validation still reject the direct candidate.
          // An explicitly supplied later PAC proxy may resolve the legal
          // supplier domain itself, before any HTTP body has been sent.
          continue
        }
        for (const address of addresses) {
          try {
            const socket = tls
              ? tlsConnect({
                  host: address.address,
                  port,
                  ...(servername ? { servername } : {}),
                  checkServerIdentity: (_name, certificate) => checkServerIdentity(hostname, certificate),
                  ...(options.ca ? { ca: options.ca } : {}),
                })
              : netConnect({ host: address.address, family: address.family, port })
            await socketReady(socket, tls, options.signal, options.connectTimeoutMs)
            options.onConnected?.('direct')
            return socket
          } catch (error) {
            lastError = error
            if (options.signal.aborted || isNetworkTlsFailure(error)) throw error
          }
        }
      }
      throw lastError
    })().then(
      (socket) => callback(null, socket),
      (error: unknown) => callback(error instanceof Error ? error : new Error('network_proxy_unreachable'), null),
    )
  }
