import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_ZIP_SHA256 } from '../creative/runtime/contracts'

const cwd = resolve(process.cwd(), '../..')
function prepare(archiveFile?: string) {
  const parent = join(cwd, 'tmp/creative-runtime/archive-transport'); mkdirSync(parent, { recursive: true })
  const directory = mkdtempSync(join(parent, 'fixture-')), output = join(cwd, 'output/creative-harness/runtime-archive'); mkdirSync(output, { recursive: true })
  const fixture = join(directory, 'transport.json')
  writeFileSync(fixture, JSON.stringify({ routes: [], logPath: join(output, 'requests.ndjson'), ...(archiveFile ? { opencodeArchiveFile: archiveFile } : {}) }))
  return { directory, load: () => resolveProviderChainTestTransport(['--provider-chain-test', `--user-data-dir=${join(directory, 'profile')}`], { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }, cwd)! }
}
describe('isolated preverified official runtime archive transport', () => {
  it('rejects outside files and mismatched bytes before returning a transport', () => {
    expect(() => prepare(join(cwd, 'package.json')).load()).toThrow('runtime_archive_invalid')
    const fixture = prepare(), file = join(fixture.directory, 'wrong.zip'); writeFileSync(file, 'synthetic invalid archive')
    expect(() => prepare(file).load()).toThrow('runtime_archive_hash_mismatch')
  })
  it.skipIf(!process.env.HOODMAGIC_OPENCODE_ZIP)('returns only the pinned official bytes at its exact URL, never a generalized file/network route', async () => {
    const transport = prepare(process.env.HOODMAGIC_OPENCODE_ZIP).load()
    const url = `https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-windows-x64.zip`
    const response = await transport.fetchImpl(url), bytes = new Uint8Array(await response.arrayBuffer())
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(OPENCODE_WINDOWS_ZIP_SHA256)
    for (const other of [url + '?other=true', url.replace('1.19.5', '1.19.6')]) await expect(transport.fetchImpl(other)).rejects.toThrow('route_unknown')
    await expect(transport.fetchImpl(url, { method: 'POST' })).rejects.toThrow('route_unknown')
    await expect(transport.fetchImpl(url, { headers: { authorization: 'Bearer real-private-token' } })).rejects.toThrow('real_credentials_forbidden')
  })
})
