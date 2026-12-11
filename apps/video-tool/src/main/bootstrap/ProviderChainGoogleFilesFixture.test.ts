import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'

describe('isolated Google Files acceptance fixture', () => {
  it('retains exact synthetic bytes through processing/query/expiry/delete without network or second upload', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'google-files-chain-'))
    mkdirSync(join(cwd, 'tmp')); mkdirSync(join(cwd, 'output'))
    const logPath = join(cwd, 'output', 'requests.jsonl')
    const fixture = join(cwd, 'tmp', 'fixture.json')
    const host = 'generativelanguage.googleapis.com'
    writeFileSync(fixture, JSON.stringify({ logPath, captureNativeRequests: true, routes: [
      { host, path: '/upload/v1beta/files', method: 'POST', googleFilesFixture: 'upload' },
      { host, path: '/v1beta/files/synthetic', method: 'GET', requestIndex: 1, googleFilesFixture: 'active' },
      { host, path: '/v1beta/files/synthetic', method: 'GET', requestIndex: 2, googleFilesFixture: 'expired' },
      { host, path: '/v1beta/files/synthetic', method: 'DELETE', googleFilesFixture: 'delete' },
    ] }))
    const transport = resolveProviderChainTestTransport(
      ['--provider-chain-test', '--user-data-dir=' + join(cwd, 'tmp', 'profile')],
      { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }, cwd)!
    const url = 'https://' + host + '/upload/v1beta/files'
    await expect(transport.fetchImpl(url, { method: 'POST',
      headers: { 'x-api-key': 'provider-chain-synthetic-fixture', 'x-goog-api-key': 'not-synthetic' },
    })).rejects.toThrow('real_credentials_forbidden')
    const bytes = new Uint8Array([1, 2, 3, 4])
    const displayName = 'hoodmagic-video-37f8e64e-0121-43d1-adef-427e912f02ed'
    const start = await transport.fetchImpl(url, { method: 'POST', headers: {
      'x-goog-api-key': 'provider-chain-synthetic-google',
      'x-goog-upload-command': 'start', 'x-goog-upload-header-content-length': '4',
      'x-goog-upload-header-content-type': 'video/mp4',
    }, body: JSON.stringify({ file: { display_name: displayName } }) })
    const uploaded = await transport.fetchImpl(start.headers.get('x-goog-upload-url')!, {
      method: 'POST', headers: { 'x-goog-upload-command': 'upload, finalize' }, body: bytes,
    })
    const file = (await uploaded.json()).file
    expect(file).toMatchObject({ displayName, state: 'PROCESSING', sizeBytes: 4,
      sha256Hash: createHash('sha256').update(bytes).digest('base64') })
    expect((await (await transport.fetchImpl(file.uri)).json()).state).toBe('ACTIVE')
    expect(Date.parse((await (await transport.fetchImpl(file.uri)).json()).expirationTime)).toBeLessThan(Date.now())
    expect((await transport.fetchImpl(file.uri, { method: 'DELETE' })).status).toBe(204)
    await expect(transport.fetchImpl(url, { method: 'POST', headers: { 'x-goog-upload-command': 'start' },
      body: JSON.stringify({ file: { display_name: displayName } }) })).rejects.toThrow('start_invalid')
    const logs = readFileSync(logPath, 'utf8').trim().split('\n').map(row => JSON.parse(row))
    expect(logs[1]).toMatchObject({ binaryBytes: 4, binarySha256: createHash('sha256').update(bytes).digest('hex') })
    expect(JSON.stringify(logs)).not.toContain('provider-chain-synthetic-google')
  })
})
