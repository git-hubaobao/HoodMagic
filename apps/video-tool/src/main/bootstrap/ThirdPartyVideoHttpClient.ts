import { FetchProviderHttpClient, VideoProviderError, type ProviderFetch } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'

import { lookup as dnsLookup } from 'node:dns/promises'
import ipaddr from 'ipaddr.js'
import { Agent } from 'undici'

/** Main pins each declared third-party endpoint to a public DNS answer; redirects are disabled. */
export const createThirdPartyVideoHttpClient = (
  options: {
    /**
     * Main's single external transport. When supplied, this client does not
     * perform DNS lookup or create an agent; the injected transport owns route
     * selection, public-address validation, proxy handling, and lifecycle.
     */
    networkTransport?: MainExternalNetworkTransport
    lookup?: (host: string) => Promise<readonly { address: string; family: number }[]>
    fetch?: ProviderFetch
  } = {},
): ProviderHttpClient => {
  if (options.networkTransport) {
    const client = new FetchProviderHttpClient({
      maxRedirects: 0,
      fetch: (input, init) =>
        options.networkTransport!.fetch(input, init, {
          purpose:
            requestMethodForContext(init?.method) === 'cancel'
              ? 'media-cancel'
              : requestMethodForContext(init?.method) === 'poll'
                ? 'media-poll'
                : 'media-submit',
        }),
    })
    return client
  }

  if (!options.fetch) {
    return { request: async () => {
      throw new VideoProviderError('third_party_video_transport_missing', 'Main external network transport is required.')
    } }
  }
  /**
   * This branch exists for focused legacy tests and explicitly injected
   * fixtures. Main production composition always supplies networkTransport.
   * Keeping it here preserves the existing SSRF regression while the shared
   * Main transport is introduced without changing the video protocol client.
   */
  return {
    async request(request) {
      const url = request.url
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        url.hostname === 'localhost' ||
        url.hostname.endsWith('.localhost')
      )
        throw new VideoProviderError(
          'third_party_video_endpoint_invalid',
          'The video service requires a public HTTPS endpoint.',
        )
      const answers = await (options.lookup ?? ((host) => dnsLookup(host, { all: true })))(url.hostname)
      if (
        !answers.length ||
        answers.some((answer) => !ipaddr.isValid(answer.address) || ipaddr.process(answer.address).range() !== 'unicast')
      )
        throw new VideoProviderError(
          'third_party_video_endpoint_invalid',
          'The video service requires a public HTTPS endpoint.',
        )
      const address = answers[0]!
      const agent = new Agent({
        connect: {
          lookup: (_host, lookupOptions, callback) => {
            if (lookupOptions.all) callback(null, [{ address: address.address, family: address.family }])
            else callback(null, address.address, address.family)
          },
        },
      })
      try {
        const client = new FetchProviderHttpClient({
          maxRedirects: 0,
          fetch:
            options.fetch!,
        })
        return await client.request(request)
      } finally {
        await agent.close()
      }
    },
  }
}

const requestMethodForContext = (method: string | undefined): 'submit' | 'poll' | 'cancel' => {
  const normalized = method?.toUpperCase()
  if (normalized === 'DELETE') return 'cancel'
  if (normalized === 'GET' || normalized === 'HEAD') return 'poll'
  return 'submit'
}
