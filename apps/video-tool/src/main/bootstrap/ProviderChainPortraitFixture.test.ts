import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createArkPortraitTransport } from '../media/portrait/ArkPortraitTransport'
import { isProviderChainSyntheticArkAuth } from './ProviderChainPortraitFixture'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'

const credentials = { accessKeyId: 'provider-chain-synthetic-portrait-ak', secretAccessKey: 'provider-chain-synthetic-portrait-sk' }
const fixtureDirectory = () => {
  const fixtureRoot = resolve(process.cwd(), '../../tmp/main-tests')
  mkdirSync(fixtureRoot, { recursive: true })
  const cwd = mkdtempSync(join(fixtureRoot, 'portrait-chain-'))
  mkdirSync(join(cwd, 'tmp')); mkdirSync(join(cwd, 'output'))
  return cwd
}

describe('isolated official portrait transport', () => {
  it('is absent by default and cannot inject a trusted writable-group proof', () => {
    expect(resolveProviderChainTestTransport([], { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: 'unused' })).toBeUndefined()
    const cwd = fixtureDirectory(), file = join(cwd, 'tmp', 'fixture.json')
    writeFileSync(file, JSON.stringify({ routes: [], logPath: join(cwd, 'output', 'log.jsonl'), arkPortraitWritableGroups: [] }))
    expect(() => resolveProviderChainTestTransport(['--provider-chain-test', `--user-data-dir=${join(cwd, 'tmp', 'profile')}`], { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: file }, cwd)).toThrow('portrait_proof_override_removed')
  })
  it('accepts synthetic signing only for the exact fixed HTTPS management origin and service', () => {
    const auth = `HMAC-SHA256 Credential=provider-chain-synthetic-ak/20261028/cn-beijing/ark/request, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=${'a'.repeat(64)}`
    expect(isProviderChainSyntheticArkAuth(new URL('https://ark.cn-beijing.volcengineapi.com/'), auth)).toBe(true)
    for (const url of ['http://ark.cn-beijing.volcengineapi.com/', 'https://ark.cn-beijing.volcengineapi.com:444/', 'https://user@ark.cn-beijing.volcengineapi.com/', 'https://sts.volcengineapi.com/', 'https://example.test/'])
      expect(isProviderChainSyntheticArkAuth(new URL(url), auth)).toBe(false)
  })
  it('routes real signer output by Action, isolates request counters, and rejects real AK or unmatched actions without network fallback', async () => {
    const cwd = fixtureDirectory()
    const file = join(cwd, 'tmp', 'fixture.json'), logPath = join(cwd, 'output', 'requests.jsonl')
    writeFileSync(file, JSON.stringify({ logPath, routes: [
      { host: 'sts.volcengineapi.com', path: '/', method: 'GET', queryMatch: { Action: 'GetCallerIdentity', Version: '2018-01-01' }, json: { Result: { AccountId: 123 } } },
      ...['ListAssetGroups', 'GetAsset'].map(action => ({ host: 'ark.cn-beijing.volcengineapi.com', path: '/', method: 'POST',
        queryMatch: { Action: action, Version: '2024-01-01' }, requestIndex: 1, json: { Result: { action } } })),
    ] }))
    const transport = resolveProviderChainTestTransport(['--provider-chain-test', `--user-data-dir=${join(cwd, 'tmp', 'profile')}`], { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: file }, cwd)!
    const call = createArkPortraitTransport(transport.fetchImpl)
    expect(await call('GetCallerIdentity', {}, credentials)).toEqual({ AccountId: 123 })
    expect(await call('ListAssetGroups', { ProjectName: 'default' }, credentials)).toEqual({ action: 'ListAssetGroups' })
    expect(await call('GetAsset', { Id: 'asset-synthetic' }, credentials)).toEqual({ action: 'GetAsset' })
    await expect(call('CreateAsset', {}, credentials)).rejects.toThrow('transport_unknown')
    await expect(call('GetAsset', {}, { ...credentials, accessKeyId: 'real-access-key' })).rejects.toThrow('transport_unknown')
    const log = readFileSync(logPath, 'utf8')
    expect(log).not.toContain(credentials.accessKeyId); expect(log).not.toContain(credentials.secretAccessKey)
    expect(log.split('\n').filter(Boolean).map(line => JSON.parse(line).requestIndex)).toEqual([1, 1, 1, 1])
    expect('verifyArkPortraitWritableGroup' in transport).toBe(false)
  })
})
