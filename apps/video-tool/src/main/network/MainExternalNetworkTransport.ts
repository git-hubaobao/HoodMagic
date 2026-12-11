import type { Agent as HttpsAgent } from 'node:https'

export type MainNodeHttpsAgentLease = Readonly<{
  agent: HttpsAgent
  dispose(): void
}>

/**
 * Main-only context for an outbound request. The context is deliberately
 * metadata, not a renderer supplied route or URL override. The implementation
 * behind this contract remains responsible for reading the current network
 * configuration and choosing direct/proxy/system routing.
 */
export type MainExternalRequestContext = Readonly<{
  purpose:
    | 'provider-discovery'
    | 'media-submit'
    | 'media-stream'
    | 'media-poll'
    | 'media-cancel'
    | 'remote-image-download'
    | 'remote-video-download'
    | 'reference-material'
    | 'object-storage'
    | 'object-storage-sts'
    | 'mcp'
  configurationRevision?: number
}>

export type MainExternalNetworkFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
  context?: MainExternalRequestContext,
) => Promise<Response>

export type MainExternalNetworkTransport = Readonly<{
  /**
   * The implementation must be the single Main outbound transport. Callers
   * must not resolve DNS, create proxy agents, or silently fall back to a
   * second direct client.
   */
  fetch: MainExternalNetworkFetch
  /** Official Node request/agent extension for SDKs that do not expose fetch. */
  createNodeHttpsAgent?: (target: string | URL, signal?: AbortSignal, timeoutMs?: number) => MainNodeHttpsAgentLease
}>

export const createMainExternalNetworkTransport = (
  fetchImpl: MainExternalNetworkFetch,
  createNodeHttpsAgent?: MainExternalNetworkTransport['createNodeHttpsAgent'],
): MainExternalNetworkTransport =>
  Object.freeze({
    fetch: (input: RequestInfo | URL, init?: RequestInit, context?: MainExternalRequestContext): Promise<Response> =>
      fetchImpl(input, init, context),
    ...(createNodeHttpsAgent ? { createNodeHttpsAgent } : {}),
  })
