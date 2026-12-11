import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import { createMainProviderHttpTransportPolicy } from './ProviderHttpTransportPolicy'

describe('production Main MCP local endpoint policy', () => {
  it('connects to an explicitly configured local MCP through the real policy while ordinary media and remote HTTP remain forbidden', async () => {
    let requests = 0
    const server = createServer((request, response) => {
      requests++; expect(request.headers.authorization).toBe('Bearer local-configured-token')
      response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"jsonrpc":"2.0","id":1,"result":{}}')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('fixture_address')
    const url = `http://127.0.0.1:${address.port}/mcp`
    const policy = createMainProviderHttpTransportPolicy({ resolveSystemProxy: async () => { throw new Error('local_mcp_must_not_use_proxy') }, getNetworkConfiguration: async () => ({ version: 1, mode: 'system', revision: 9 }) })
    try {
      const response = await policy.fetchWithContext(url, { method: 'POST', headers: { authorization: 'Bearer local-configured-token' }, body: '{}' }, { purpose: 'mcp' })
      expect(response.status).toBe(200); expect(await response.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
      await expect(policy.fetchWithContext(url, undefined, { purpose: 'media-submit' })).rejects.toThrow()
      await expect(policy.fetchWithContext('http://remote.example/mcp', undefined, { purpose: 'mcp' })).rejects.toThrow()
      await expect(policy.fetchWithContext('http://192.168.1.1/mcp', undefined, { purpose: 'mcp' })).rejects.toThrow()
      expect(requests).toBe(1)
    } finally { await policy.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
  })
  it('pins localhost to loopback addresses, rejects redirects and embedded credentials, and retains cancellation', async () => {
    let submissions = 0
    const policy = createMainProviderHttpTransportPolicy({ lookup: async () => [{ address: '203.0.113.8', family: 4 }], fetchImpl: async () => { submissions++; return new Response('never') } })
    await expect(policy.fetchWithContext('http://localhost:4777/mcp', undefined, { purpose: 'mcp' })).rejects.toThrow()
    await expect(policy.fetchWithContext('http://secret@127.0.0.1:4777/mcp', undefined, { purpose: 'mcp' })).rejects.toThrow()
    expect(submissions).toBe(0); await policy.dispose()
    const redirect = createMainProviderHttpTransportPolicy({ fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/admin' } }) })
    await expect(redirect.fetchWithContext('http://127.0.0.1:4777/mcp', undefined, { purpose: 'mcp' })).rejects.toThrow()
    await redirect.dispose()
    const controller = new AbortController(); controller.abort()
    const cancel = createMainProviderHttpTransportPolicy({ fetchImpl: async () => { throw new Error('must_not_submit') } })
    await expect(cancel.fetchWithContext('http://127.0.0.1:4777/mcp', { signal: controller.signal }, { purpose: 'mcp' })).rejects.toThrow()
    await cancel.dispose()
  })
})
