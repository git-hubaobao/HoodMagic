import { EventEmitter } from 'node:events'
import type { NetworkConfiguration } from '@hoodmagic/storage'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { NETWORK_CONFIGURATION_IPC_CHANNELS as C, type NetworkTestRequest, type NetworkTestResult } from '../../shared/ipc/networkConfiguration'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, value?: unknown) => Promise<unknown>>(),
}))
vi.mock('electron', () => ({
  ipcMain: {
    removeHandler: (channel: string) => electron.handlers.delete(channel),
    handle: (channel: string, handler: (event: unknown, value?: unknown) => Promise<unknown>) => electron.handlers.set(channel, handler),
  },
}))

import { NetworkConfigurationService } from './NetworkConfigurationService'
import { registerNetworkConfigurationIpc, type NetworkTestTarget } from './registerNetworkConfigurationIpc'

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  vi.useRealTimers()
})

let senderSequence = 0
const eventFor = () => {
  const sender = Object.assign(new EventEmitter(), { id: ++senderSequence, isDestroyed: () => false })
  const frame = { url: 'file:///fixture-renderer', routingId: sender.id, processId: sender.id }
  return { sender, senderFrame: frame }
}
const request = (testId = 'fixture-test'): NetworkTestRequest => ({
  testId,
  draftVersion: 7,
  draft: { mode: 'system', expectedRevision: 0 },
  providerInstallationId: 'installation-fixture',
  useSavedProviderCredential: true,
})
type TestFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
  configuration?: NetworkConfiguration,
  proxyCredential?: { username?: string; password?: string },
) => Promise<Response>
const setup = (fetchWithNetworkConfiguration = vi.fn<TestFetch>(async () => new Response('{"data":[{"id":"Org/New-Text"}]}', {
  headers: { 'content-type': 'application/json' },
})), resolveTestTarget = vi.fn<() => Promise<NetworkTestTarget | undefined>>(async () => ({
  endpoint: 'https://provider.example.test/v1',
  headers: { Authorization: 'Bearer fixture-provider-key' },
  directoryProtocol: 'openai',
}))) => {
  let data: any = { settings: { network: { version: 1, mode: 'direct', revision: 0 } } }
  const credentials = new Map<string, string>()
  const transact = vi.fn(async (mutator: (input: any) => any) => { data = mutator(data); return data })
  const service = new NetworkConfigurationService({
    dataStore: { read: async () => structuredClone(data), transact },
    credentials: {
      get: async (id) => credentials.get(id),
      set: async (id, value) => { credentials.set(id, value) },
      delete: async (id) => { credentials.delete(id) },
    },
  })
  const registration = registerNetworkConfigurationIpc({
    service,
    fetchWithNetworkConfiguration: fetchWithNetworkConfiguration as never,
    resolveTestTarget,
    isTrustedRenderer: (event) => Boolean((event as { sender?: unknown }).sender),
  })
  disposers.push(registration.dispose)
  const invoke = async (channel: string, event: ReturnType<typeof eventFor>, value?: unknown): Promise<any> =>
    electron.handlers.get(channel)!(event, value)
  return { service, credentials, transact, fetch: fetchWithNetworkConfiguration, resolveTestTarget, invoke, registration }
}
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const pendingFetch = () => {
  let signal: AbortSignal | undefined
  const started = vi.fn()
  const fetch = vi.fn((_input: unknown, init?: RequestInit) => {
    signal = init?.signal ?? undefined
    started()
    return new Promise<Response>((_resolve, reject) => {
      if (signal?.aborted) reject(signal.reason)
      signal?.addEventListener('abort', () => reject(signal?.reason), { once: true })
    })
  })
  return { fetch, started, signal: () => signal }
}

describe('network configuration Main IPC ownership, budget and directory semantics', () => {
  it.each([
    ['{"data":[{"id":"Org/New-Text"}]}', 'application/json', 'passed', undefined],
    ['{"data":[]}', 'application/vnd.fixture+json', 'passed', undefined],
    ['{"message":"OK"}', 'application/json', 'failed', 'network_directory_invalid'],
    ['{"data":[{}]}', 'application/json', 'failed', 'network_directory_invalid'],
    ['{"data":[{"id":""}]}', 'application/json', 'failed', 'network_directory_invalid'],
    ['{truncated', 'application/json', 'failed', 'network_directory_invalid'],
    ['<html>login</html>', 'text/html', 'failed', 'network_directory_invalid'],
    ['{"data":[]}', 'text/plain; json=true', 'failed', 'network_directory_invalid'],
  ])('fully validates the directory body %s', async (body, contentType, status, reasonCode) => {
    const h = setup(vi.fn(async () => new Response(body, { headers: { 'content-type': contentType } })))
    const result = await h.invoke(C.test, eventFor(), request()) as NetworkTestResult
    expect(result).toMatchObject({
      testId: 'fixture-test',
      draftRevision: 7,
      status,
      ...(reasonCode ? { reasonCode } : { connectivity: 'connected', directory: 'valid', authentication: 'accepted' }),
    })
    if (status === 'passed') expect(result.targetIdentity).toEqual(expect.any(String))
    expect(h.fetch).toHaveBeenCalledOnce()
    expect(h.fetch.mock.calls[0]?.[0]).toBe('https://provider.example.test/v1/models')
    expect(h.transact).not.toHaveBeenCalled()
  })

  it.each([
    [401, false, 'passed', undefined, 'rejected'],
    [401, true, 'failed', 'network_provider_authentication', undefined],
    [403, true, 'failed', 'network_provider_forbidden', undefined],
    [404, true, 'failed', 'network_directory_not_available', undefined],
    [405, true, 'failed', 'network_directory_not_available', undefined],
    [407, true, 'failed', 'network_proxy_authentication', undefined],
  ])('classifies HTTP %i with credential flag %s without exposing the body', async (httpStatus, credential, status, reasonCode, authentication) => {
    const h = setup(vi.fn(async () => new Response('fixture-sensitive-error-body', { status: httpStatus })))
    const result = await h.invoke(C.test, eventFor(), { ...request(), useSavedProviderCredential: credential })
    expect(result).toMatchObject({
      status,
      ...(reasonCode ? { reasonCode } : { authentication }),
    })
    expect(JSON.stringify(result)).not.toContain('fixture-sensitive-error-body')
    expect(JSON.stringify(result)).not.toContain('fixture-provider-key')
  })

  it('rejects declared and streamed bodies beyond one MiB and cancels the reader', async () => {
    let cancelled = false
    const fetch = vi.fn(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(1_048_577)) },
      cancel() { cancelled = true },
    }), { headers: { 'content-type': 'application/json' } }))
    const h = setup(fetch)
    expect(await h.invoke(C.test, eventFor(), request())).toMatchObject({
      status: 'failed', reasonCode: 'network_directory_invalid',
    })
    expect(cancelled).toBe(true)
    fetch.mockImplementationOnce(async () => new Response('', {
      headers: { 'content-type': 'application/json', 'content-length': '1048577' },
    }))
    expect(await h.invoke(C.test, eventFor(), request('length-test'))).toMatchObject({
      status: 'failed', reasonCode: 'network_directory_invalid',
    })
  })

  it('rejects invalid UTF-8 rather than accepting JSON after replacement decoding', async () => {
    const body = Buffer.concat([Buffer.from('{"data":[{"id":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}]}')])
    const h = setup(vi.fn(async () => new Response(body, { headers: { 'content-type': 'application/json' } })))
    expect(await h.invoke(C.test, eventFor(), request())).toMatchObject({
      status: 'failed', reasonCode: 'network_directory_invalid',
    })
  })

  it('uses the draft route and replacement credential without saving or sending a generation request', async () => {
    const h = setup()
    const draft = {
      mode: 'manual' as const,
      expectedRevision: 0,
      manualProxy: { protocol: 'http' as const, host: '127.0.0.1', port: 7788, authEnabled: true, username: 'draft-user', passwordAction: 'replace' as const, password: 'draft-password' },
    }
    const result = await h.invoke(C.test, eventFor(), { ...request(), draft })
    expect(result).toMatchObject({ status: 'passed', route: 'proxy', draftRevision: 7 })
    expect(h.fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', redirect: 'error' })
    expect(h.fetch.mock.calls[0]?.[2]).toMatchObject({ mode: 'manual', manualProxy: { port: 7788 } })
    expect(h.fetch.mock.calls[0]?.[3]).toEqual({ username: 'draft-user', password: 'draft-password' })
    expect(await h.service.read()).toEqual({ version: 1, mode: 'direct', revision: 0 })
    expect(h.credentials.size).toBe(0)
    expect(h.transact).not.toHaveBeenCalled()
  })

  it('cannot cancel another Renderer request with the same visible test ID', async () => {
    const pending = pendingFetch()
    const h = setup(pending.fetch as never)
    const owner = eventFor()
    const other = eventFor()
    const operation = h.invoke(C.test, owner, request())
    await flush()
    expect(pending.started).toHaveBeenCalledOnce()
    await h.invoke(C.cancelTest, other, 'fixture-test')
    expect(pending.signal()?.aborted).toBe(false)
    await h.invoke(C.cancelTest, owner, 'fixture-test')
    expect(await operation).toMatchObject({ reasonCode: 'network_cancelled' })
  })

  it('isolates two Renderer requests that share an ID and cancels only the matching owner', async () => {
    const seen: AbortSignal[] = []
    const fetch = vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init!.signal!
      seen.push(signal)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const h = setup(fetch as never)
    const a = eventFor(), b = eventFor()
    const first = h.invoke(C.test, a, request())
    const second = h.invoke(C.test, b, { ...request(), draftVersion: 8, providerInstallationId: 'installation-other' })
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    await h.invoke(C.cancelTest, a, 'fixture-test')
    expect(seen[0]?.aborted).toBe(true)
    expect(seen[1]?.aborted).toBe(false)
    await h.invoke(C.cancelTest, b, 'fixture-test')
    expect(await first).toMatchObject({ reasonCode: 'network_cancelled', draftRevision: 7 })
    expect(await second).toMatchObject({ reasonCode: 'network_cancelled', draftRevision: 8 })
  })

  it('aborts pending tests when the owning Renderer is destroyed', async () => {
    vi.useFakeTimers()
    const pending = pendingFetch()
    const h = setup(pending.fetch as never)
    const owner = eventFor()
    const operation = h.invoke(C.test, owner, request())
    await flush()
    owner.sender.emit('destroyed')
    await vi.advanceTimersByTimeAsync(20_001)
    expect(await operation).toMatchObject({ reasonCode: 'network_cancelled' })
    expect(pending.signal()?.aborted).toBe(true)
  })

  it('bounds target resolution even when the resolver ignores cancellation', async () => {
    vi.useFakeTimers()
    const h = setup(undefined, vi.fn(() => new Promise(() => undefined)) as never)
    let result: unknown
    const operation = h.invoke(C.test, eventFor(), request()).then((value) => { result = value })
    await vi.advanceTimersByTimeAsync(20_001)
    expect(result).toMatchObject({ status: 'failed', reasonCode: 'network_timeout' })
    await operation
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it('keeps the directory deadline active through the body and cancels a stalled reader', async () => {
    vi.useFakeTimers()
    let cancelled = false
    const h = setup(vi.fn(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('{"data":')) },
      cancel() { cancelled = true },
    }), { headers: { 'content-type': 'application/json' } })))
    let result: unknown
    const operation = h.invoke(C.test, eventFor(), request()).then((value) => { result = value })
    await vi.advanceTimersByTimeAsync(20_001)
    expect(result).toMatchObject({ status: 'failed', reasonCode: 'network_timeout' })
    await operation
    expect(cancelled).toBe(true)
  })

  it.each([
    'network_dns', 'network_tls', 'network_timeout', 'network_cancelled', 'network_proxy_unreachable',
    'network_proxy_authentication', 'network_unsupported_proxy', 'network_fake_ip', 'network_capacity', 'network_connection',
    'provider_transport_target_forbidden', 'provider_transport_target_invalid',
  ])('preserves the structured transport messageKey %s', async (messageKey) => {
    const h = setup(vi.fn(async () => { throw Object.assign(new Error('fixture-private-transport-error'), { messageKey }) }))
    const result = await h.invoke(C.test, eventFor(), request())
    expect(result).toMatchObject({
      status: 'failed',
      reasonCode: messageKey === 'provider_transport_target_forbidden' ? 'network_target_forbidden'
        : messageKey === 'provider_transport_target_invalid' ? 'network_target_invalid' : messageKey,
    })
    expect(JSON.stringify(result)).not.toContain('fixture-private-transport-error')
  })

  it('does not label a generic direct-route failure as a proxy failure', async () => {
    const h = setup(vi.fn<TestFetch>(async () => { throw new Error('fixture generic direct failure') }))
    const result = await h.invoke(C.test, eventFor(), {
      ...request(),
      draft: { mode: 'direct', expectedRevision: 0 },
    })
    expect(result).toMatchObject({ status: 'failed', route: 'direct', reasonCode: 'network_unknown' })
    expect(JSON.stringify(result)).not.toContain('fixture generic direct failure')
  })

  it.each([
    ['google', 'https://provider.example.test', '/v1beta/models?pageSize=1000', '{"models":[{"name":"models/gemini-future"}],"nextPageToken":"next-page"}'],
    ['google', 'https://provider.example.test/v1beta', '/v1beta/models?pageSize=1000', '{"models":[]}'],
    ['bailian', 'https://provider.example.test', '/api/v1/models?page_no=1&page_size=100', '{"output":{"models":[{"model":"qwen-future"}],"total":1,"page_no":1,"page_size":100}}'],
    ['bailian', 'https://provider.example.test/compatible-mode/v1', '/api/v1/models?page_no=1&page_size=100', '{"output":{"models":[],"total":0,"page_no":1,"page_size":100}}'],
  ] as const)('tests %s using its official directory route and schema', async (directoryProtocol, endpoint, expectedPath, body) => {
    const h = setup(
      vi.fn<TestFetch>(async () => new Response(body, { headers: { 'content-type': 'application/json' } })),
      vi.fn(async () => ({ endpoint, headers: { 'x-goog-api-key': 'synthetic-google-key' }, directoryProtocol })),
    )
    const result = await h.invoke(C.test, eventFor(), request())
    expect(result).toMatchObject({ status: 'passed', directory: 'valid', directoryProtocol })
    expect(h.fetch.mock.calls[0]?.[0]).toBe(`https://provider.example.test${expectedPath}`)
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.credentials.size).toBe(0)
    expect(JSON.stringify(result)).not.toContain('synthetic-google-key')
  })

  it.each([
    ['google', '{"data":[]}'],
    ['google', '{"models":[{"name":"gemini-no-models-prefix"}]}'],
    ['google', '{"models":[{"name":"models/with/slash"}]}'],
    ['google', '{"models":[],"nextPageToken":3}'],
    ['bailian', '{"data":[]}'],
    ['bailian', '{"output":{"models":[{"id":"not-model"}],"total":1,"page_no":1,"page_size":100}}'],
    ['bailian', '{"output":{"models":[],"total":1,"page_no":1,"page_size":100}}'],
    ['bailian', '{"output":{"models":[],"total":0,"page_no":2,"page_size":100}}'],
    ['bailian', '{"output":{"models":[],"total":0,"page_no":1,"page_size":101}}'],
  ] as const)('does not mistake another format for a %s directory', async (directoryProtocol, body) => {
    const h = setup(
      vi.fn<TestFetch>(async () => new Response(body, { headers: { 'content-type': 'application/json' } })),
      vi.fn(async () => ({ endpoint: 'https://provider.example.test', headers: {}, directoryProtocol })),
    )
    expect(await h.invoke(C.test, eventFor(), request())).toMatchObject({
      status: 'failed', reasonCode: 'network_directory_invalid', directoryProtocol,
    })
  })

  it.each(['openai', 'google', 'bailian'] as const)('rejects every ASCII control in %s directory identities', async (directoryProtocol) => {
    const fetch = vi.fn<TestFetch>()
    const h = setup(fetch, vi.fn(async () => ({
      endpoint: 'https://provider.example.test', headers: {}, directoryProtocol,
    })))
    for (const code of [...Array.from({ length: 32 }, (_, index) => index), 127]) {
      const identity = `fixture${String.fromCharCode(code)}identity`
      const payload = directoryProtocol === 'google'
        ? { models: [], nextPageToken: identity }
        : directoryProtocol === 'bailian'
          ? { output: { models: [{ model: identity }], total: 1, page_no: 1, page_size: 100 } }
          : { data: [{ id: identity }] }
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } }))
      expect(await h.invoke(C.test, eventFor(), request(`control-${directoryProtocol}-${code}`))).toMatchObject({
        status: 'failed', reasonCode: 'network_directory_invalid', directoryProtocol,
      })
    }
    expect(h.transact).not.toHaveBeenCalled()
    expect(h.credentials.size).toBe(0)
  })

  it.each([undefined, 'unavailable'] as const)('probes only connectivity for unavailable builtin directories (%s)', async (directoryProtocol) => {
    const h = setup(
      vi.fn<TestFetch>(async () => new Response('not a directory', { status: 404 })),
      vi.fn(async () => ({
        endpoint: 'https://provider.example.test/builtin-api',
        headers: { Authorization: 'Bearer synthetic-key' },
        ...(directoryProtocol ? { directoryProtocol } : {}),
      })),
    )
    expect(await h.invoke(C.test, eventFor(), request())).toMatchObject({
      status: 'passed', connectivity: 'connected', directory: 'not_available',
      authentication: 'not_checked', directoryProtocol: 'unavailable',
    })
    expect(h.fetch.mock.calls[0]?.[0]).toBe('https://provider.example.test/builtin-api')
    expect(h.fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'HEAD', redirect: 'error' })
    expect(h.transact).not.toHaveBeenCalled()
  })

  it('binds result identity to protocol and the resolved connection identity', async () => {
    const resolveTarget = vi.fn<() => Promise<NetworkTestTarget>>(async () => ({
      endpoint: 'https://provider.example.test/v1',
      headers: { Authorization: 'Bearer synthetic-key' },
      directoryProtocol: 'openai',
      connectionIdentity: 'connection-A-revision-1',
    }))
    const h = setup(undefined, resolveTarget)
    const first = await h.invoke(C.test, eventFor(), request())
    resolveTarget.mockResolvedValueOnce({
      endpoint: 'https://provider.example.test/v1', headers: { Authorization: 'Bearer synthetic-key' },
      directoryProtocol: 'openai', connectionIdentity: 'connection-A-revision-2',
    })
    const second = await h.invoke(C.test, eventFor(), { ...request('second'), draftVersion: 8 })
    expect(second).toMatchObject({ draftRevision: 8, providerInstallationId: 'installation-fixture' })
    expect(second.targetIdentity).not.toBe(first.targetIdentity)
    expect(JSON.stringify(second)).not.toContain('connection-A-revision')
  })

  it.each(['google', 'bailian'] as const)('rejects an incompatible %s service root without guessing a directory', async (directoryProtocol) => {
    const h = setup(undefined, vi.fn(async () => ({
      endpoint: 'https://provider.example.test/not-reviewed-api',
      headers: {}, directoryProtocol,
    })))
    expect(await h.invoke(C.test, eventFor(), request())).toMatchObject({
      status: 'failed', reasonCode: 'network_request_incompatible',
    })
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it.each(['google', 'bailian'] as const)('applies the bounded body reader before parsing %s', async (directoryProtocol) => {
    let cancelled = false
    const h = setup(
      vi.fn<TestFetch>(async () => new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(1_048_577)) },
        cancel() { cancelled = true },
      }), { headers: { 'content-type': 'application/json' } })),
      vi.fn(async () => ({ endpoint: 'https://provider.example.test', headers: {}, directoryProtocol })),
    )
    expect(await h.invoke(C.test, eventFor(), request())).toMatchObject({
      status: 'failed', reasonCode: 'network_directory_invalid', directoryProtocol,
    })
    expect(cancelled).toBe(true)
    expect(h.transact).not.toHaveBeenCalled()
  })

  it.each([
    null,
    { ...request(), draftVersion: -1 },
    { ...request(), testId: 'https://arbitrary.test' },
    { ...request(), useSavedProviderCredential: 'yes' },
    { ...request(), endpoint: 'https://arbitrary.test' },
    { ...request(), draft: { mode: 'manual', expectedRevision: 0 } },
  ])('rejects malformed IPC input without target resolution or transport', async (input) => {
    const h = setup()
    await expect(h.invoke(C.test, eventFor(), input)).rejects.toThrow()
    expect(h.resolveTestTarget).not.toHaveBeenCalled()
    expect(h.fetch).not.toHaveBeenCalled()
  })
})
