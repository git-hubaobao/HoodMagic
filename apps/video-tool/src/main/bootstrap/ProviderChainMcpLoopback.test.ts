import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'

describe('explicit isolated MCP loopback transport', () => {
  const cwd = resolve(process.cwd(), '../..')
  const prepare = (urls: readonly string[], oauthOrigins?: readonly string[]) => {
    const parent = join(cwd, 'tmp/creative-runtime/mcp-loopback-tests'); mkdirSync(parent, { recursive: true })
    const directory = mkdtempSync(join(parent, 'fixture-')), output = join(cwd, 'output/creative-harness/mcp-loopback'); mkdirSync(output, { recursive: true })
    const fixturePath = join(directory, 'transport.json')
    writeFileSync(fixturePath, JSON.stringify({ routes: [], logPath: join(output, 'requests.ndjson'), mcpLoopbackUrls: urls, ...(oauthOrigins ? { mcpOAuthLoopbackOrigins: oauthOrigins } : {}) }))
    return () => resolveProviderChainTestTransport(['--provider-chain-test', `--user-data-dir=${join(directory, 'profile')}`], { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath }, cwd)!
  }
  it('forwards only an exact literal-loopback MCP endpoint with synthetic authorization and refuses redirects', async () => {
    const calls: { method: string; body: string; authorization: string | undefined }[] = []
    let redirected = 0, redirect = false
    const server = createServer(async (request, response) => {
      if (request.url !== '/mcp') { redirected++; response.end('must not reach'); return }
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk))
      calls.push({ method: request.method!, body: Buffer.concat(chunks).toString('utf8'), authorization: request.headers.authorization })
      if (redirect) { response.writeHead(302, { location: '/other' }); response.end(); return }
      response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }))
    })
    await new Promise<void>(resolveReady => server.listen(0, '127.0.0.1', resolveReady))
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('Fixture port unavailable.')
    const url = `http://127.0.0.1:${address.port}/mcp`, transport = prepare([url])()
    try {
      expect(transport.isMcpLoopbackUrl(url)).toBe(true)
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      expect(await (await transport.fetchMcpLoopback(url, { method: 'POST', headers: { authorization: 'Bearer test-provider-chain-synthetic-mcp' }, body })).json()).toMatchObject({ result: { ok: true } })
      expect(calls).toEqual([{ method: 'POST', body, authorization: 'Bearer test-provider-chain-synthetic-mcp' }])
      for (const other of [url + '?target=other', url.replace('/mcp', '/other'), url.replace('127.0.0.1', 'localhost'), url.replace('http:', 'https:')]) {
        expect(transport.isMcpLoopbackUrl(other)).toBe(false)
        await expect(transport.fetchMcpLoopback(other)).rejects.toThrow('loopback_unknown')
      }
      await expect(transport.fetchMcpLoopback(url, { headers: { authorization: 'Bearer real-user-token-must-not-leave' } })).rejects.toThrow('real_credentials_forbidden')
      await expect(transport.fetchMcpLoopback(url, { method: 'PUT' })).rejects.toThrow('method_invalid')
      expect(calls).toHaveLength(1)
      redirect = true
      await expect(transport.fetchMcpLoopback(url)).rejects.toThrow()
      expect(redirected).toBe(0)
      await expect(transport.fetchImpl(url)).rejects.toThrow('url_invalid')
    } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())) }
  })
  it.each(['http://localhost:12000/mcp', 'http://192.168.1.5:12000/mcp', 'https://127.0.0.1:12000/mcp', 'http://127.0.0.1:12000/other', 'http://127.0.0.1:12000/mcp?route=other', 'http://user:pass@127.0.0.1:12000/mcp'])('rejects a broadened fixture grant %s', url => {
    expect(prepare([url])).toThrow('mcp_loopback_invalid')
  })
  it('allows only immutable local OAuth issuer routes/methods and synthetic tokens without following redirects', async () => {
    const received: { path: string; method: string; authorization: string | undefined }[] = []
    let redirect = false
    const server = createServer((request, response) => {
      received.push({ path: request.url!, method: request.method!, authorization: request.headers.authorization })
      response.writeHead(redirect ? 302 : 200, redirect ? { location: '/forbidden' } : { 'content-type': 'application/json' }); response.end('{}')
    })
    await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('Fixture port unavailable.')
    const origin = `http://127.0.0.1:${address.port}`, transport = prepare([], [origin])()
    try {
      for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
        expect(transport.isMcpLoopbackUrl(origin + path)).toBe(true)
        expect((await transport.fetchMcpLoopback(origin + path)).status).toBe(200)
      }
      for (const path of ['/register', '/token', '/revoke']) expect((await transport.fetchMcpLoopback(origin + path, { method: 'POST', body: '{}' })).status).toBe(200)
      await transport.fetchMcpLoopback(origin + '/mcp', { method: 'POST', headers: { authorization: 'Bearer synthetic-oauth-access-11111111-2222-3333-4444-555555555555' }, body: '{}' })
      const count = received.length
      for (const path of ['/authorize', '/forbidden', '/token?leak=secret', '/mcp#secret']) await expect(transport.fetchMcpLoopback(origin + path)).rejects.toThrow('loopback_unknown')
      await expect(transport.fetchMcpLoopback(origin + '/token')).rejects.toThrow('method_invalid')
      await expect(transport.fetchMcpLoopback(origin + '/.well-known/oauth-authorization-server', { method: 'POST' })).rejects.toThrow('method_invalid')
      await expect(transport.fetchMcpLoopback(origin + '/mcp', { headers: { authorization: 'Bearer test-real-user-token' } })).rejects.toThrow('real_credentials_forbidden')
      await expect(prepare([origin + '/mcp'])().fetchMcpLoopback(origin + '/mcp', { headers: { authorization: 'Bearer synthetic-oauth-access-11111111-2222-3333-4444-555555555555' } })).rejects.toThrow('real_credentials_forbidden')
      expect(received).toHaveLength(count)
      redirect = true; await expect(transport.fetchMcpLoopback(origin + '/token', { method: 'POST' })).rejects.toThrow()
      expect(received).toHaveLength(count + 1)
    } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())) }
  })
  it.each(['http://localhost:12000', 'http://192.168.1.5:12000', 'https://127.0.0.1:12000', 'http://127.0.0.1:12000/', 'http://127.0.0.1:12000/path', 'http://user:pass@127.0.0.1:12000', 'http://127.0.0.1:12000?leak=secret'])('rejects a broadened OAuth issuer grant %s', origin => {
    expect(prepare([], [origin])).toThrow('oauth_loopback_invalid')
  })
})
