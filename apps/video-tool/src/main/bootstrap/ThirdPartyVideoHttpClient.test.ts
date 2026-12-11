import { expect, it, vi } from 'vitest'
import { createThirdPartyVideoHttpClient } from './ThirdPartyVideoHttpClient'
it('rejects a public-looking DNS name resolving privately before sending credentials', async () => {
  const fetch = vi.fn()
  const client = createThirdPartyVideoHttpClient({ fetch, lookup: async () => [{ address: '127.0.0.1', family: 4 }] })
  await expect(
    client.request({
      url: new URL('https://relay.example/v1/video/generations'),
      method: 'POST',
      headers: { Authorization: 'Bearer fixture-only' },
      timeoutMs: 1000,
      maxResponseBytes: 1000,
      correlationId: 'fixture',
      expectedContent: 'json',
    }),
  ).rejects.toMatchObject({ code: 'third_party_video_endpoint_invalid' })
  expect(fetch).not.toHaveBeenCalled()
})
it('does not follow redirects with an API credential', async () => {
  const fetch = vi.fn(
    async () => new Response('', { status: 302, headers: { Location: 'https://other.example/task' } }),
  )
  const client = createThirdPartyVideoHttpClient({
    fetch,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
  })
  await expect(
    client.request({
      url: new URL('https://relay.example/v1/video/generations'),
      method: 'POST',
      headers: { Authorization: 'Bearer fixture-only' },
      timeoutMs: 1000,
      maxResponseBytes: 1000,
      correlationId: 'fixture',
      expectedContent: 'json',
    }),
  ).rejects.toBeDefined()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('uses the injected Main external transport for submit and does not perform a second DNS lookup', async () => {
  const lookup = vi.fn()
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit, context?: unknown) => {
    expect(context).toMatchObject({ purpose: 'media-submit' })
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const client = createThirdPartyVideoHttpClient({
    networkTransport: { fetch },
    lookup,
  })

  const result = await client.request({
    url: new URL('https://relay.example/v1/video/generations'),
    method: 'POST',
    headers: { Authorization: 'Bearer fixture-only' },
    body: '{}',
    timeoutMs: 1000,
    maxResponseBytes: 1000,
    correlationId: 'fixture',
    expectedContent: 'json',
  })

  expect(result.status).toBe(200)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(lookup).not.toHaveBeenCalled()
})
