/** Local-only OAuth issuer in front of the official MCP SDK server fixture.
 * Prepare before App startup; add returned origins to its immutable allowlist.
 * This fixture never contacts a remote issuer/account or user configuration. */
import http from 'node:http'
import { randomUUID, createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { startCreativeMcpFixture } from './creative-harness-mcp-fixture.mjs'

export async function prepareCreativeOAuthFixture({ port = 0 } = {}) {
  const innerToken = `synthetic-oauth-inner-${randomUUID()}`
  const mcp = await startCreativeMcpFixture({ token: innerToken })
  const clients = new Map(), codes = new Map(), access = new Set(), refresh = new Map()
  const state = { unauthorized: 0, registrations: 0, authorizations: 0, exchanges: 0, refreshes: 0, pkceRejected: 0, revocations: 0, requests: [], mcp: mcp.state }
  let origin
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, origin)
    const json = (status, body, headers = {}) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); response.end(JSON.stringify(body)) }
    const body = async () => { const chunks = []; for await (const chunk of request) chunks.push(chunk); return Buffer.concat(chunks).toString('utf8') }
    state.requests.push({ path: url.pathname, method: request.method })
    try {
      if (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ['fixture:tools'] })
      if (url.pathname === '/.well-known/oauth-authorization-server' || url.pathname === '/.well-known/openid-configuration') return json(200, {
        issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`, revocation_endpoint: `${origin}/revoke`,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: ['fixture:tools'],
      })
      if (url.pathname === '/register' && request.method === 'POST') {
        const metadata = JSON.parse(await body())
        if (!Array.isArray(metadata.redirect_uris) || metadata.redirect_uris.some(uri => { const u = new URL(uri); return u.protocol !== 'http:' || u.hostname !== '127.0.0.1' })) return json(400, { error: 'invalid_redirect_uri' })
        const id = `synthetic-oauth-client-${randomUUID()}`; clients.set(id, metadata); state.registrations++
        return json(201, { ...metadata, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) })
      }
      if (url.pathname === '/authorize') {
        const client = clients.get(url.searchParams.get('client_id')), redirectUri = url.searchParams.get('redirect_uri')
        if (!client?.redirect_uris.includes(redirectUri) || url.searchParams.get('code_challenge_method') !== 'S256' || !url.searchParams.get('state')) return json(400, { error: 'invalid_authorization_request' })
        const code = `synthetic-oauth-code-${randomUUID()}`
        codes.set(code, { clientId: url.searchParams.get('client_id'), redirectUri, challenge: url.searchParams.get('code_challenge') }); state.authorizations++
        const callback = new URL(redirectUri); callback.searchParams.set('code', code); callback.searchParams.set('state', url.searchParams.get('state'))
        response.writeHead(302, { location: callback.href, 'cache-control': 'no-store' }); return response.end()
      }
      if (url.pathname === '/token' && request.method === 'POST') {
        const params = new URLSearchParams(await body()), grant = params.get('grant_type')
        if (grant === 'authorization_code') {
          const code = codes.get(params.get('code')); codes.delete(params.get('code'))
          if (!code || params.get('client_id') !== code.clientId || params.get('redirect_uri') !== code.redirectUri || createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url') !== code.challenge) { state.pkceRejected++; return json(400, { error: 'invalid_grant' }) }
          state.exchanges++
        } else if (grant === 'refresh_token') {
          if (refresh.get(params.get('refresh_token')) !== params.get('client_id')) return json(400, { error: 'invalid_grant' })
          refresh.delete(params.get('refresh_token')); state.refreshes++
        } else return json(400, { error: 'unsupported_grant_type' })
        const token = `synthetic-oauth-access-${randomUUID()}`, renewal = `synthetic-oauth-refresh-${randomUUID()}`
        access.add(token); refresh.set(renewal, params.get('client_id'))
        return json(200, { access_token: token, token_type: 'Bearer', refresh_token: renewal, expires_in: 60, scope: 'fixture:tools' })
      }
      if (url.pathname === '/revoke' && request.method === 'POST') { const params = new URLSearchParams(await body()); refresh.delete(params.get('token')); access.delete(params.get('token')); state.revocations++; return json(200, {}) }
      if (url.pathname !== '/mcp') return json(404, { error: 'unknown_fixture_route' })
      if (!access.has((request.headers.authorization ?? '').replace(/^Bearer /, ''))) { state.unauthorized++; return json(401, { error: 'invalid_token' }, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", error="invalid_token"` }) }
      const bytes = await body(), headers = { ...request.headers, authorization: `Bearer ${innerToken}` }; delete headers.host; delete headers.connection; delete headers['content-length']
      const upstream = await fetch(mcp.url, { method: request.method, headers, ...(bytes ? { body: bytes } : {}), redirect: 'error' })
      response.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([name]) => !['transfer-encoding', 'content-length', 'connection'].includes(name))))
      if (upstream.body) { const stream = Readable.fromWeb(upstream.body); stream.on('error', () => response.destroy()); stream.pipe(response) } else response.end()
    } catch { if (!response.headersSent) json(500, { error: 'local_oauth_fixture_failure' }); else response.destroy() }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${server.address().port}`
  return {
    origin, origins: [origin], url: `${origin}/mcp`, issuer: origin, state,
    expireAccessTokens() { access.clear() },
    /** Node acceptance opener: follows only this issuer and a loopback callback. */
    async openAuthorization(authorizationUrl, { badState = false, deny = false } = {}) {
      if (new URL(authorizationUrl).origin !== origin) throw new Error('fixture_issuer_mismatch')
      const authorized = await fetch(authorizationUrl, { redirect: 'manual' })
      const callback = new URL(authorized.headers.get('location'))
      if (callback.hostname !== '127.0.0.1' || callback.protocol !== 'http:') throw new Error('fixture_callback_not_loopback')
      if (badState) callback.searchParams.set('state', 'synthetic-invalid-state')
      if (deny) { callback.searchParams.delete('code'); callback.searchParams.set('error', 'access_denied') }
      return fetch(callback, { redirect: 'error' })
    },
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await mcp.close() },
  }
}
