import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { CredentialStore } from '../credentials/credentialStore'

export type McpOAuthBinding = Readonly<{ id: string; url: string; hash: string }>
type SavedOAuth = { redirectUri?: string; client?: OAuthClientInformationMixed; tokens?: OAuthTokens; discovery?: OAuthDiscoveryState; expiresAt?: number }
type ActiveAuthorization = { binding: McpOAuthBinding; abort: AbortController; close(): Promise<void>; code: Promise<string>; state: string; verifier?: string; issuer?: string; redirectUri: string }
export type McpOAuthStatus = Readonly<{ state: 'disconnected' | 'authorizing' | 'connected' | 'refresh_due'; credentialConfigured: boolean; expiresAt?: string }>

/** Main-only OAuth. The existing profile CredentialStore encrypts the entire
 * client/token/discovery binding. PKCE and state exist only for the live flow. */
export class CreativeMcpOAuth {
  private active = new Map<string, ActiveAuthorization>()
  private epochs = new Map<string, number>()
  private writes = new Map<string, Promise<void>>()
  constructor(private d: {
    root: string
    credentials: Pick<CredentialStore, 'get' | 'set' | 'delete'>
    fetchImpl?: typeof fetch
    openAuthorization?: (url: string) => Promise<void>
    isCurrent(binding: McpOAuthBinding): Promise<boolean>
    timeoutMs?: number
  }) {}

  private key(binding: McpOAuthBinding): string {
    return `creative-oauth-${createHash('sha256').update(JSON.stringify([this.d.root, binding.id, binding.url, binding.hash])).digest('hex')}`
  }
  private async read(binding: McpOAuthBinding): Promise<SavedOAuth> {
    const raw = await this.d.credentials.get(this.key(binding))
    if (!raw) return {}
    try { return JSON.parse(raw) as SavedOAuth } catch { throw new Error('MCP OAuth saved credentials are unreadable. Disconnect and authorize again.') }
  }
  private async update(binding: McpOAuthBinding, epoch: number, mutate: (saved: SavedOAuth) => void): Promise<void> {
    const key = this.key(binding), previous = this.writes.get(key) ?? Promise.resolve()
    const pending = previous.catch(() => {}).then(async () => {
      if ((this.epochs.get(binding.id) ?? 0) !== epoch || !await this.d.isCurrent(binding)) throw new Error('MCP OAuth authorization was cancelled or its configuration changed.')
      const saved = await this.read(binding); mutate(saved)
      await this.d.credentials.set(key, JSON.stringify(saved))
      // A revoke may run while the credential store is flushing. Never leave
      // a late token publication live after the caller has disconnected.
      if ((this.epochs.get(binding.id) ?? 0) !== epoch || !await this.d.isCurrent(binding)) await this.d.credentials.delete(key)
    })
    this.writes.set(key, pending)
    try { await pending } finally { if (this.writes.get(key) === pending) this.writes.delete(key) }
  }
  async status(binding: McpOAuthBinding): Promise<McpOAuthStatus> {
    if (this.active.has(binding.id)) return { state: 'authorizing', credentialConfigured: false }
    const saved = await this.read(binding)
    return { state: saved.tokens ? saved.expiresAt && saved.expiresAt <= Date.now() ? 'refresh_due' : 'connected' : 'disconnected', credentialConfigured: !!saved.tokens, ...(saved.expiresAt ? { expiresAt: new Date(saved.expiresAt).toISOString() } : {}) }
  }
  async cancel(id: string): Promise<void> {
    this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1)
    const pending = this.active.get(id); this.active.delete(id)
    pending?.abort.abort()
    await pending?.close()
    if (pending) { await this.writes.get(this.key(pending.binding))?.catch(() => {}); await this.d.credentials.delete(this.key(pending.binding)) }
  }
  async revoke(binding: McpOAuthBinding): Promise<void> {
    await this.cancel(binding.id)
    await this.writes.get(this.key(binding))?.catch(() => {})
    await this.d.credentials.delete(this.key(binding))
  }
  async provider(binding: McpOAuthBinding, flow?: ActiveAuthorization): Promise<OAuthClientProvider> {
    const epoch = this.epochs.get(binding.id) ?? 0, saved = await this.read(binding)
    const redirectUri = flow?.redirectUri ?? saved.redirectUri ?? 'http://127.0.0.1/authorization-required'
    const update = (mutate: (saved: SavedOAuth) => void) => this.update(binding, epoch, mutate)
    return {
      redirectUrl: redirectUri,
      clientMetadata: { client_name: 'HoodMagic', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
      state: () => { if (!flow) throw new Error('MCP OAuth authorization is required. Connect in Settings.'); return flow.state },
      clientInformation: async () => (await this.read(binding)).client,
      saveClientInformation: client => update(s => { s.client = client; s.redirectUri = redirectUri }),
      tokens: async () => (await this.read(binding)).tokens,
      saveTokens: tokens => update(s => { s.tokens = tokens; s.redirectUri = redirectUri; if (tokens.expires_in !== undefined) s.expiresAt = Date.now() + tokens.expires_in * 1000; else delete s.expiresAt }),
      saveCodeVerifier: verifier => { if (!flow) throw new Error('MCP OAuth authorization is required. Connect in Settings.'); flow.verifier = verifier },
      codeVerifier: () => { if (!flow?.verifier) throw new Error('MCP OAuth authorization expired. Start a new connection.'); return flow.verifier },
      redirectToAuthorization: async url => {
        if (!flow || flow.abort.signal.aborted) throw new Error('MCP OAuth authorization is required. Connect in Settings.')
        if (!cleanAuthorizationUrl(url)) throw new Error('MCP OAuth requires a clean HTTPS authorization URL or a local loopback issuer.')
        if (this.d.openAuthorization) await this.d.openAuthorization(url.href)
        else { const { shell } = await import('electron'); await shell.openExternal(url.href) }
      },
      discoveryState: async () => (await this.read(binding)).discovery,
      saveDiscoveryState: discovery => { if (flow) flow.issuer = discovery.authorizationServerUrl; return update(s => { s.discovery = discovery }) },
      invalidateCredentials: scope => update(s => { if (scope === 'all' || scope === 'tokens') { delete s.tokens; delete s.expiresAt }; if (scope === 'all' || scope === 'client') delete s.client; if (scope === 'all' || scope === 'discovery') delete s.discovery; if (flow && (scope === 'all' || scope === 'verifier')) delete flow.verifier }),
    }
  }
  fetch(binding: McpOAuthBinding, signal?: AbortSignal): typeof fetch {
    const epoch = this.epochs.get(binding.id) ?? 0
    return async (input, init) => {
      if ((this.epochs.get(binding.id) ?? 0) !== epoch || !await this.d.isCurrent(binding)) throw new Error('MCP OAuth configuration or permission changed.')
      const signals = [signal, init?.signal].filter((s): s is AbortSignal => !!s)
      return (this.d.fetchImpl ?? fetch)(input, { ...init, redirect: 'error', ...(signals.length ? { signal: AbortSignal.any(signals) } : {}) })
    }
  }
  async authorize<T>(binding: McpOAuthBinding, connect: (provider: OAuthClientProvider, flow: { code: Promise<string>; fetch: typeof fetch }) => Promise<T>): Promise<T> {
    await this.cancel(binding.id)
    const epoch = this.epochs.get(binding.id) ?? 0, abort = new AbortController(), state = randomBytes(32).toString('base64url')
    let resolveCode!: (code: string) => void, rejectCode!: (error: Error) => void
    const code = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject }); void code.catch(() => {})
    const path = `/oauth/callback/${randomBytes(24).toString('hex')}`
    let settled = false, timer: ReturnType<typeof setTimeout> | undefined
    const server: Server = createServer((request, response) => {
      const finish = (status: number, text: string) => { response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'", 'x-content-type-options': 'nosniff' }); response.end(text) }
      if (request.method !== 'GET' || !request.url || request.url.length > 8192) return finish(400, 'Invalid OAuth callback.')
      let url: URL
      try { url = new URL(request.url, flow.redirectUri) } catch { return finish(400, 'Invalid OAuth callback.') }
      if (url.pathname !== path || url.origin !== new URL(flow.redirectUri).origin || request.headers.host !== new URL(flow.redirectUri).host || settled) return finish(404, 'OAuth callback unavailable.')
      const received = Buffer.from(url.searchParams.get('state') ?? ''), expected = Buffer.from(state)
      if (url.searchParams.getAll('state').length !== 1 || received.length !== expected.length || !timingSafeEqual(received, expected) || (url.searchParams.has('iss') && url.searchParams.get('iss') !== flow.issuer)) { settled = true; rejectCode(new Error('MCP OAuth callback state is invalid.')); return finish(400, 'OAuth state rejected. Start a new connection.') }
      if (url.searchParams.has('error') || !url.searchParams.get('code')) { settled = true; rejectCode(new Error('MCP OAuth authorization was denied.')); return finish(400, 'OAuth authorization cancelled.') }
      settled = true; resolveCode(url.searchParams.get('code')!); finish(200, 'HoodMagic authorization received. You can close this window.')
    })
    const flow: ActiveAuthorization = { binding, abort, code, state, redirectUri: '', close: async () => { clearTimeout(timer); delete flow.verifier; if (!settled) { settled = true; rejectCode(new Error('MCP OAuth authorization was cancelled.')) }; server.closeAllConnections(); await new Promise<void>(resolve => { if (!server.listening) return resolve(); server.close(() => resolve()) }) } }
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('MCP OAuth loopback callback failed.')
    flow.redirectUri = `http://127.0.0.1:${address.port}${path}`
    this.active.set(binding.id, flow)
    abort.signal.addEventListener('abort', () => { if (!settled) { settled = true; rejectCode(new Error('MCP OAuth authorization was cancelled.')) } }, { once: true })
    timer = setTimeout(() => { abort.abort(); void flow.close() }, this.d.timeoutMs ?? 120_000); timer.unref()
    try {
      // A fresh ephemeral callback requires a matching new public-client
      // registration. Existing tokens are not silently carried to a new flow.
      await this.update(binding, epoch, s => { delete s.client; delete s.tokens; delete s.expiresAt; s.redirectUri = flow.redirectUri })
      const provider = await this.provider(binding, flow)
      const result = await connect(provider, { code, fetch: this.fetch(binding, abort.signal) })
      if (abort.signal.aborted || !await this.d.isCurrent(binding)) throw new Error('MCP OAuth authorization was cancelled or configuration changed.')
      return result
    } catch (error) {
      await this.update(binding, epoch, s => { delete s.tokens; delete s.expiresAt }).catch(() => {})
      throw new Error(error instanceof Error && /state is invalid|was cancelled|was denied|configuration changed/.test(error.message) ? error.message : 'MCP OAuth connection failed. Check the server and try authorization again.')
    } finally {
      if (this.active.get(binding.id) === flow) this.active.delete(binding.id)
      await flow.close()
    }
  }
  async close(): Promise<void> { await Promise.all([...this.active.keys()].map(id => this.cancel(id))) }
}
const cleanAuthorizationUrl = (url: URL) => !url.username && !url.password && !url.hash && (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
