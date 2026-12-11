import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { downloadSafeRemoteImage } from '../images/safeRemoteImageDownload'
import { ProviderChainObjectStorage } from './ProviderChainObjectStorage'
import { isProviderChainSyntheticArkAuth } from './ProviderChainPortraitFixture'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_ZIP_SHA256 } from '../creative/runtime/contracts'

type Route = Readonly<{
  host: string
  path: string
  method: string
  model?: string
  size?: string
  status?: number
  json?: unknown
  base64?: string
  contentType?: string
  requestIndex?: number
  delayMs?: number
  voiceCloneFixture?: 'accept_then_lose_response' | 'list_accepted'
  googleFilesFixture?: 'upload' | 'active' | 'expired' | 'delete'
  bodyMatch?: Readonly<Record<string, string | number | boolean>>
  queryMatch?: Readonly<Record<string, string>>
}>
type Fixture = Readonly<{
  routes: readonly Route[]
  logPath: string
  loopbackReceiverPort?: number
  localObjectStorage?: boolean
  captureNativeRequests?: boolean
  /** Exact local MCP endpoints, only for explicit isolated acceptance. */
  mcpLoopbackUrls?: readonly string[]
  /** Exact local OAuth issuers; discovery/token routes are closed below. */
  mcpOAuthLoopbackOrigins?: readonly string[]
  /** Preverified official archive for actual Settings installation offline. */
  opencodeArchiveFile?: string
}>

const inside = (root: string, target: string): boolean => {
  const path = relative(resolve(root), resolve(target))
  return path.length > 0 && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

/** Explicit local acceptance only. No fixture can contact a real upstream. */
export const resolveProviderChainTestTransport = (
  argv = process.argv,
  environment = process.env,
  cwd = process.cwd(),
) => {
  if (!argv.includes('--provider-chain-test')) return undefined
  const fixturePath = environment.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
  const profile = argv.find((value) => value.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length)
  const temporaryRoot = resolve(cwd, 'tmp')
  if (!fixturePath || !profile || !inside(temporaryRoot, fixturePath) || !inside(temporaryRoot, profile)) {
    throw new Error('provider_chain_test_requires_isolated_fixture_and_profile')
  }
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture
  if (!Array.isArray(fixture.routes) || !inside(resolve(cwd, 'output'), fixture.logPath)) {
    throw new Error('provider_chain_test_fixture_invalid')
  }
  let opencodeArchive: Buffer | undefined
  if (fixture.opencodeArchiveFile !== undefined) {
    if (typeof fixture.opencodeArchiveFile !== 'string' || !inside(temporaryRoot, fixture.opencodeArchiveFile) || !inside(realpathSync(temporaryRoot), realpathSync(fixture.opencodeArchiveFile))) throw new Error('provider_chain_test_runtime_archive_invalid')
    opencodeArchive = readFileSync(fixture.opencodeArchiveFile)
    if (createHash('sha256').update(opencodeArchive).digest('hex') !== OPENCODE_WINDOWS_ZIP_SHA256) throw new Error('provider_chain_test_runtime_archive_hash_mismatch')
  }
  const mcpLoopbackUrls = new Set<string>()
  if (fixture.mcpLoopbackUrls !== undefined) {
    if (!Array.isArray(fixture.mcpLoopbackUrls) || fixture.mcpLoopbackUrls.length > 16) throw new Error('provider_chain_test_mcp_loopback_invalid')
    for (const value of fixture.mcpLoopbackUrls) {
      const url = new URL(value)
      if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || Number(url.port) < 1 || url.pathname !== '/mcp' || url.search || url.hash || url.username || url.password || url.href !== value) throw new Error('provider_chain_test_mcp_loopback_invalid')
      mcpLoopbackUrls.add(url.href)
    }
  }
  const oauthRoutes: Readonly<Record<string, readonly string[]>> = {
    '/mcp': ['GET', 'POST', 'DELETE'],
    '/.well-known/oauth-protected-resource': ['GET'],
    '/.well-known/oauth-protected-resource/mcp': ['GET'],
    '/.well-known/oauth-authorization-server': ['GET'],
    '/.well-known/openid-configuration': ['GET'],
    '/register': ['POST'], '/token': ['POST'], '/revoke': ['POST'],
  }
  const oauthOrigins = new Set<string>()
  if (fixture.mcpOAuthLoopbackOrigins !== undefined) {
    if (!Array.isArray(fixture.mcpOAuthLoopbackOrigins) || fixture.mcpOAuthLoopbackOrigins.length > 8) throw new Error('provider_chain_test_oauth_loopback_invalid')
    for (const value of fixture.mcpOAuthLoopbackOrigins) {
      const url = new URL(value)
      if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || Number(url.port) < 1 || url.origin !== value || url.username || url.password) throw new Error('provider_chain_test_oauth_loopback_invalid')
      oauthOrigins.add(value)
    }
  }
  const inputUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input.toString())
  const isOAuthUrl = (url: URL) => oauthOrigins.has(url.origin) && !url.search && !url.hash && !url.username && !url.password && Object.hasOwn(oauthRoutes, url.pathname)
  const isMcpLoopbackUrl = (input: RequestInfo | URL): boolean => { const url = inputUrl(input); return mcpLoopbackUrls.has(url.href) || isOAuthUrl(url) }
  const fetchMcpLoopback: typeof fetch = async (input, init) => {
    if (!isMcpLoopbackUrl(input)) throw new Error('provider_chain_test_mcp_loopback_unknown')
    const url = inputUrl(input), oauth = isOAuthUrl(url)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)), authorization = headers.get('authorization')
    if (authorization && !/^Bearer (?:test-)?provider-chain-synthetic-[a-z0-9-]+$/u.test(authorization) && !(oauth && /^Bearer synthetic-oauth-access-[a-f0-9-]{36}$/u.test(authorization))) throw new Error('provider_chain_test_real_credentials_forbidden')
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (!(oauth ? oauthRoutes[url.pathname]! : ['POST', 'GET', 'DELETE']).includes(method)) throw new Error('provider_chain_test_mcp_method_invalid')
    appendFileSync(fixture.logPath, `${JSON.stringify({ host: url.hostname, path: url.pathname, method, mcpLoopback: true, ...(oauth ? { oauthLoopback: true } : {}), matched: true, authType: authorization ? 'bearer-synthetic' : 'none' })}\n`)
    return fetch(input, { ...init, redirect: 'error' })
  }
  // Authorization is always established by the production verifier from
  // simulated official responses; fixtures cannot inject a trusted proof.
  if ('arkPortraitWritableGroups' in fixture) throw new Error('provider_chain_test_portrait_proof_override_removed')
  if (
    fixture.loopbackReceiverPort !== undefined &&
    (!Number.isInteger(fixture.loopbackReceiverPort) ||
      fixture.loopbackReceiverPort < 1 ||
      fixture.loopbackReceiverPort > 65535)
  ) {
    throw new Error('provider_chain_test_receiver_invalid')
  }
  for (const route of fixture.routes) {
    if (route.delayMs !== undefined && (!Number.isSafeInteger(route.delayMs) || route.delayMs < 0 || route.delayMs > 10_000))
      throw new Error('provider_chain_test_delay_invalid')
    if (route.voiceCloneFixture !== undefined && (
      fixture.loopbackReceiverPort !== undefined || route.host !== 'api.minimax.cn' || route.method !== 'POST' ||
      (route.voiceCloneFixture !== 'accept_then_lose_response' && route.voiceCloneFixture !== 'list_accepted') ||
      route.path !== (route.voiceCloneFixture === 'accept_then_lose_response' ? '/v1/voice_clone' : '/v1/get_voice')
    )) throw new Error('provider_chain_test_voice_fixture_invalid')
  }
  // In-memory synthetic provider state only; this is not an application-state interceptor.
  const acceptedVoices = new Set<string>()
  let googleUpload: { displayName: string; sizeBytes: number; mimeType: string; sha256Hash?: string } | undefined
  const lookup = async (hostname: string) => {
    if (!fixture.routes.some((route) => route.host === hostname)) throw new Error('provider_chain_test_host_unknown')
    return [{ address: '93.184.216.34', family: 4 as const }]
  }
  const requestCounts = new Map<string, number>()
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('provider_chain_test_url_invalid')
    const headers = new Headers(init?.headers)
    const auth = headers.get('authorization')
    const apiKey = headers.get('x-api-key') ?? headers.get('x-goog-api-key')
    if ([headers.get('x-api-key'), headers.get('x-goog-api-key')].some(key => key && !/^(?:test-)?provider-chain-synthetic-[a-z0-9-]+$/u.test(key))) {
      throw new Error('provider_chain_test_real_credentials_forbidden')
    }
    const syntheticArk = !!auth && isProviderChainSyntheticArkAuth(url, auth)
    if (auth && !/^Bearer (?:test-)?provider-chain-synthetic-[a-z0-9-]+$/u.test(auth) && !syntheticArk) {
      throw new Error('provider_chain_test_real_credentials_forbidden')
    }
    if (opencodeArchive && url.href === `https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-windows-x64.zip` && (init?.method ?? 'GET') === 'GET' && !auth && !apiKey) {
      appendFileSync(fixture.logPath, `${JSON.stringify({ host: url.hostname, path: url.pathname, method: 'GET', matched: true, pinnedRuntimeArchive: true, sha256: OPENCODE_WINDOWS_ZIP_SHA256, sizeBytes: opencodeArchive.length })}\n`)
      return new Response(new Uint8Array(opencodeArchive), { headers: { 'content-type': 'application/zip' } })
    }
    let body: Record<string, unknown> = {}
    if (typeof init?.body === 'string') body = JSON.parse(init.body) as Record<string, unknown>
    else if (init?.body instanceof FormData) body = Object.fromEntries(init.body.entries())
    const method = init?.method ?? 'GET'
    const action = syntheticArk ? url.searchParams.get('Action') : undefined
    const requestKey = JSON.stringify([url.hostname, url.pathname, method, action])
    const requestIndex = (requestCounts.get(requestKey) ?? 0) + 1
    requestCounts.set(requestKey, requestIndex)
    const route = fixture.routes.find(
      (entry) =>
        entry.host === url.hostname &&
        entry.path === url.pathname &&
        entry.method === method &&
        (entry.requestIndex === undefined || entry.requestIndex === requestIndex) &&
        (entry.model === undefined || entry.model === body.model) &&
        (entry.size === undefined || entry.size === body.size) &&
        (entry.queryMatch === undefined || Object.entries(entry.queryMatch).every(([key, value]) => url.searchParams.get(key) === value)) &&
        (entry.bodyMatch === undefined ||
          Object.entries(entry.bodyMatch).every(([key, value]) => Object.hasOwn(body, key) && body[key] === value)),
    )
    appendFileSync(
      fixture.logPath,
      `${JSON.stringify({
        host: url.hostname,
        path: url.pathname,
        method,
        model: typeof body.model === 'string' ? body.model : undefined,
        size: body.size,
        n: body.n,
        aspectRatio: body.aspect_ratio,
        authType: apiKey ? 'api-key-synthetic' : syntheticArk ? 'ark-signature-synthetic' : auth ? 'bearer-synthetic' : 'none',
        ...(action && /^[A-Za-z]{1,64}$/u.test(action) ? { action } : {}),
        matched: Boolean(route),
        requestIndex,
        ...(fixture.captureNativeRequests === true ? {
          nativeBody: body,
          ...(init?.body instanceof Uint8Array ? { binaryBytes: init.body.byteLength, binarySha256: createHash('sha256').update(init.body).digest('hex') } : {}),
        } : {}),
      })}\n`,
    )
    if (!route) throw new Error('provider_chain_test_route_unknown')
    if (route.delayMs) await new Promise<void>((resolveDelay, rejectDelay) => {
      const signal = init?.signal
      if (signal?.aborted) { rejectDelay(signal.reason); return }
      const onAbort = () => { clearTimeout(timer); rejectDelay(signal?.reason) }
      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolveDelay() }, route.delayMs)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    if (route.googleFilesFixture !== undefined) {
      if (fixture.loopbackReceiverPort !== undefined || url.hostname !== 'generativelanguage.googleapis.com')
        throw new Error('provider_chain_test_google_files_invalid')
      const mode = route.googleFilesFixture
      if (mode === 'upload' && method === 'POST' && url.pathname === '/upload/v1beta/files') {
        if (headers.get('x-goog-upload-command') === 'start') {
          const file = body.file as { display_name?: unknown } | undefined
          if (googleUpload || typeof file?.display_name !== 'string' || !/^hoodmagic-video-[a-f0-9-]{36}$/u.test(file.display_name))
            throw new Error('provider_chain_test_google_start_invalid')
          const sizeBytes = Number(headers.get('x-goog-upload-header-content-length'))
          const mimeType = headers.get('x-goog-upload-header-content-type') ?? ''
          if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 200 * 1024 * 1024 || !['video/mp4', 'video/webm', 'video/quicktime'].includes(mimeType))
            throw new Error('provider_chain_test_google_source_invalid')
          googleUpload = { displayName: file.display_name, sizeBytes, mimeType }
          return new Response(null, { status: 200, headers: { 'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=synthetic' } })
        }
        if (!googleUpload || googleUpload.sha256Hash || !(init?.body instanceof Uint8Array) ||
          init.body.byteLength !== googleUpload.sizeBytes || url.search !== '?upload_id=synthetic' ||
          headers.get('x-goog-upload-command') !== 'upload, finalize')
          throw new Error('provider_chain_test_google_finalize_invalid')
        googleUpload.sha256Hash = createHash('sha256').update(init.body).digest('base64')
      } else if (!((mode === 'active' || mode === 'expired') && method === 'GET' && url.pathname === '/v1beta/files/synthetic') &&
        !(mode === 'delete' && method === 'DELETE' && url.pathname === '/v1beta/files/synthetic')) {
        throw new Error('provider_chain_test_google_route_invalid')
      }
      if (!googleUpload?.sha256Hash) throw new Error('provider_chain_test_google_upload_missing')
      if (mode === 'delete') return new Response(null, { status: 204 })
      const file = { ...googleUpload, name: 'files/synthetic', uri: 'https://generativelanguage.googleapis.com/v1beta/files/synthetic',
        state: mode === 'upload' ? 'PROCESSING' : 'ACTIVE', source: 'UPLOADED',
        expirationTime: new Date(Date.now() + (mode === 'expired' ? -60_000 : 86_400_000)).toISOString() }
      return Response.json(mode === 'upload' ? { file } : file)
    }
    if (route.voiceCloneFixture === 'accept_then_lose_response') {
      if (typeof body.voice_id !== 'string' || !/^HoodMagic[a-f0-9]{32}$/u.test(body.voice_id))
        throw new Error('provider_chain_test_voice_identity_invalid')
      acceptedVoices.add(body.voice_id)
      throw new Error('provider_chain_test_synthetic_response_lost')
    }
    if (route.voiceCloneFixture === 'list_accepted') return new Response(JSON.stringify({
      base_resp: { status_code: 0 }, system_voice: [], voice_generation: [],
      voice_cloning: [...acceptedVoices].map(voice_id => ({ voice_id })),
    }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (fixture.loopbackReceiverPort !== undefined) {
      // Explicit isolated acceptance: the receiver independently parses the real
      // serialized HTTP body. Never forward production credentials or redirects.
      if (!url.hostname.endsWith('.invalid')) throw new Error('provider_chain_test_receiver_host_invalid')
      const request = new Request(`http://127.0.0.1:${fixture.loopbackReceiverPort}${url.pathname}`, {
        ...init,
        redirect: 'error',
      })
      return fetch(request)
    }
    return new Response(route.base64 ? Buffer.from(route.base64, 'base64') : JSON.stringify(route.json), {
      status: route.status ?? 200,
      headers: { 'content-type': route.contentType ?? 'application/json' },
    })
  }
  const downloadImage: typeof downloadSafeRemoteImage = (url, options) =>
    downloadSafeRemoteImage(url, {
      ...options,
      lookup,
      transport: async (target, _address, { signal }) => {
        const response = await fetchImpl(target, { signal })
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          body: (async function* () {
            yield new Uint8Array(await response.arrayBuffer())
          })(),
          cancel() {},
        }
      },
    })
  return {
    fetchImpl,
    lookup,
    isMcpLoopbackUrl,
    fetchMcpLoopback,
    downloadImage,
    videoResultStoreOptions: { fetchImpl, lookup },
    ...(fixture.localObjectStorage === true
      ? { objectStorageService: new ProviderChainObjectStorage(temporaryRoot, fixture.logPath) }
      : {}),
  }
}
