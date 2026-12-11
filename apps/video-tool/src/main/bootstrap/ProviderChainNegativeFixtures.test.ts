import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'

const fixture = (routes: unknown[], extra: Record<string, unknown> = {}) => {
  const cwd = mkdtempSync(join(tmpdir(), 'provider-negative-transport-'))
  mkdirSync(join(cwd, 'tmp')); mkdirSync(join(cwd, 'output'))
  const file = join(cwd, 'tmp', 'fixture.json'), logPath = join(cwd, 'output', 'requests.ndjson')
  writeFileSync(file, JSON.stringify({ routes, logPath, captureNativeRequests: true, ...extra }))
  return {
    read: () => readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line)),
    open: () => resolveProviderChainTestTransport(['--provider-chain-test', '--user-data-dir=' + join(cwd, 'tmp', 'profile')],
      { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: file }, cwd)!,
  }
}
const clone = { host: 'api.minimax.cn', method: 'POST', path: '/v1/voice_clone', voiceCloneFixture: 'accept_then_lose_response' }
const list = { host: 'api.minimax.cn', method: 'POST', path: '/v1/get_voice', voiceCloneFixture: 'list_accepted' }

describe('explicit negative acceptance transport fixtures', () => {
  it('retains the exact synthetic accepted clone after losing its response and reconciles without a create', async () => {
    const f = fixture([clone, list]), transport = f.open()
    const voiceId = 'HoodMagic' + 'a'.repeat(32)
    await expect(transport.fetchImpl('https://api.minimax.cn/v1/voice_clone', {
      method: 'POST', body: JSON.stringify({ voice_id: voiceId, file_id: 11001 }),
      headers: { authorization: 'Bearer test-provider-chain-synthetic-workspace' },
    })).rejects.toThrow('synthetic_response_lost')
    const response = await transport.fetchImpl('https://api.minimax.cn/v1/get_voice', { method: 'POST' })
    expect(await response.json()).toEqual({
      base_resp: { status_code: 0 }, system_voice: [], voice_generation: [], voice_cloning: [{ voice_id: voiceId }],
    })
    expect(f.read().map(r => r.path)).toEqual(['/v1/voice_clone', '/v1/get_voice'])
    expect(f.read().every(r => r.matched)).toBe(true)
    // Another isolated provider instance cannot see another instance's accepted clone.
    expect(await (await f.open().fetchImpl('https://api.minimax.cn/v1/get_voice', { method: 'POST' })).json())
      .toMatchObject({ voice_cloning: [] })
  })
  it.each([-1, 10001, 1.5])('rejects unbounded synthetic response delay %s', delayMs => {
    expect(() => fixture([{ host: 'fixture.invalid', method: 'GET', path: '/', delayMs }]).open()).toThrow('delay_invalid')
  })
  it('rejects voice state fixtures on another route and on network receivers', () => {
    expect(() => fixture([{ ...clone, host: 'other.invalid' }]).open()).toThrow('voice_fixture_invalid')
    expect(() => fixture([clone], { loopbackReceiverPort: 4567 }).open()).toThrow('voice_fixture_invalid')
    expect(() => fixture([{ ...clone, path: '/v1/t2a_v2' }]).open()).toThrow('voice_fixture_invalid')
  })
  it('records a pending delayed response and respects abort without network fallback', async () => {
    const f = fixture([{ host: 'fixture.invalid', method: 'POST', path: '/detect', delayMs: 1000, json: { face: 'old' } }])
    const transport = f.open(), controller = new AbortController()
    const promise = transport.fetchImpl('https://fixture.invalid/detect', { method: 'POST', signal: controller.signal })
    expect(f.read()).toHaveLength(1)
    const rejection = expect(promise).rejects.toThrow('fixture cancelled')
    controller.abort(new Error('fixture cancelled'))
    await rejection
  })
  it('returns one deterministic companion failure followed only by the same local download route', async () => {
    const f = fixture([
      { host: 'fixture.invalid', method: 'GET', path: '/companion', requestIndex: 1, status: 403, json: { error: 'unavailable' } },
      { host: 'fixture.invalid', method: 'GET', path: '/companion', base64: Buffer.from('synthetic video bytes').toString('base64'), contentType: 'video/mp4' },
    ]), transport = f.open()
    expect((await transport.fetchImpl('https://fixture.invalid/companion')).status).toBe(403)
    expect(await (await transport.fetchImpl('https://fixture.invalid/companion')).text()).toBe('synthetic video bytes')
    expect(f.read().every(r => r.method === 'GET' && r.path === '/companion')).toBe(true)
  })
})
