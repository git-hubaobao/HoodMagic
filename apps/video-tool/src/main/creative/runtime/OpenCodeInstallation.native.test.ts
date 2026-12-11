import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OpenCodeInstallation } from './OpenCodeInstallation'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})
const realRename = vi.mocked(rename).getMockImplementation()!
afterEach(() => { vi.mocked(rename).mockReset().mockImplementation(realRename) })
const archivePath = process.env.HOODMAGIC_OPENCODE_ZIP
const supported = process.platform === 'win32' && process.arch === 'x64' && !!archivePath
const oldManifest = JSON.stringify({ version: OPENCODE_VERSION, executableSha256: 'damaged' })
const accessDenied = () => Object.assign(new Error('Fixture Windows directory replacement failure.'), { code: 'EPERM' })

describe.skipIf(!supported)('fixed official OpenCode ZIP managed replacement on Windows', () => {
  let archive: Buffer
  beforeAll(async () => { archive = await readFile(archivePath!) })
  async function setup(damaged = true) {
    const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime/native-installation'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'profile-')), target = path.join(root, OPENCODE_VERSION), previous = path.join(root, `.previous-${OPENCODE_VERSION}`)
    if (damaged) {
      await mkdir(path.join(target, 'old-content'), { recursive: true })
      await writeFile(path.join(target, 'opencode.exe'), 'incomplete Windows executable')
      await writeFile(path.join(target, 'installation.json'), oldManifest)
      await writeFile(path.join(target, 'old-content', 'sentinel.txt'), 'Existing content must survive any failed replacement.')
    }
    return { root, target, previous }
  }
  async function expectOld(target: string) {
    expect(await readFile(path.join(target, 'old-content', 'sentinel.txt'), 'utf8')).toBe('Existing content must survive any failed replacement.')
    expect(await readFile(path.join(target, 'installation.json'), 'utf8')).toBe(oldManifest)
    expect(await readFile(path.join(target, 'opencode.exe'), 'utf8')).toBe('incomplete Windows executable')
  }
  async function expectInstalled(installation: OpenCodeInstallation) {
    expect(await installation.inspect()).toMatchObject({ installed: true, version: OPENCODE_VERSION, sha256: OPENCODE_WINDOWS_EXE_SHA256 })
  }

  it('repairs an existing damaged version only after validating the real pinned archive and executable', async () => {
    const f = await setup(); let downloads = 0
    const installation = new OpenCodeInstallation(f.root, async () => {
      downloads++; await expectOld(f.target)
      return new Response(archive)
    })
    expect((await installation.inspect()).installed).toBe(false)
    expect(await installation.install()).toMatchObject({ installed: true, sha256: OPENCODE_WINDOWS_EXE_SHA256 })
    await expectInstalled(installation)
    expect(downloads).toBe(1)
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
    expect(await readFile(path.join(f.target, 'LICENSE.txt'), 'utf8')).toContain('MIT License')
  }, 120_000)

  it('prepares a first-launch private environment from the real bundled ZIP completely offline and reuses it after restart',async()=>{
    const f=await setup(false),fetchArchive=vi.fn(async()=>{throw new Error('No network is authorized by this offline test.')})
    const installation=new OpenCodeInstallation(f.root,fetchArchive,{bundleArchivePath:archivePath!})
    expect(await installation.install(undefined,{allowNetwork:false})).toMatchObject({installed:true,installedVersion:OPENCODE_VERSION,source:'bundled',sha256:OPENCODE_WINDOWS_EXE_SHA256})
    expect(fetchArchive).not.toHaveBeenCalled()
    const restarted=new OpenCodeInstallation(f.root,fetchArchive,{bundleArchivePath:path.join(f.root,'missing-after-install.zip')})
    expect(await restarted.inspect()).toMatchObject({installed:true,state:'ready',source:'bundled',installedVersion:OPENCODE_VERSION})
    expect(await restarted.install(undefined,{allowNetwork:false})).toMatchObject({installed:true,source:'bundled'})
    expect(fetchArchive).not.toHaveBeenCalled()
  },120_000)

  it('retains a damaged existing directory after a bundled archive error and only repairs through an explicitly permitted download',async()=>{
    const f=await setup(),bundle=path.join(f.root,'damaged-bundle.zip');await writeFile(bundle,'broken bundle')
    const fetchArchive=vi.fn(async()=>new Response(archive)),installation=new OpenCodeInstallation(f.root,fetchArchive,{bundleArchivePath:bundle})
    await expect(installation.install(undefined,{allowNetwork:false})).rejects.toThrow('opencode_bundle_corrupt')
    await expectOld(f.target);expect(fetchArchive).not.toHaveBeenCalled()
    expect(await installation.install(undefined,{allowNetwork:true})).toMatchObject({installed:true,source:'download',installedVersion:OPENCODE_VERSION})
    expect(fetchArchive).toHaveBeenCalledTimes(1);await expectInstalled(installation)
  },120_000)

  it('preserves the old directory after archive validation failure, then retries with the real fixed ZIP', async () => {
    const f = await setup(); let downloads = 0
    const installation = new OpenCodeInstallation(f.root, async () => new Response(++downloads === 1 ? new Uint8Array([1, 2, 3]) : archive))
    await expect(installation.install()).rejects.toThrow('opencode_archive_hash_mismatch')
    await expectOld(f.target)
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
    await installation.install(); await expectInstalled(installation)
    expect(downloads).toBe(2)
  }, 120_000)

  it('restores every old byte after the final Windows publication rename fails and permits another attempt', async () => {
    const f = await setup(); let downloads = 0, failures = 0
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (String(from).includes(`.install-${OPENCODE_VERSION}-`) && String(to) === f.target && failures++ === 0) throw accessDenied()
      return realRename(from, to)
    })
    const installation = new OpenCodeInstallation(f.root, async () => { downloads++; return new Response(archive) })
    await expect(installation.install()).rejects.toThrow('Fixture Windows directory replacement failure')
    await expectOld(f.target)
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
    await installation.install(); await expectInstalled(installation)
    expect(downloads).toBe(2)
  }, 120_000)

  it('recovers the retained old directory after a failed publication and rollback before a new attempt', async () => {
    const f = await setup(); let downloads = 0
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (String(to) === f.target && (String(from).includes(`.install-${OPENCODE_VERSION}-`) || String(from) === f.previous)) throw accessDenied()
      return realRename(from, to)
    })
    const first = new OpenCodeInstallation(f.root, async () => { downloads++; return new Response(archive) })
    await expect(first.install()).rejects.toThrow('opencode_installation_restore_required')
    await expectOld(f.previous)
    expect(await readdir(f.root)).toEqual([`.previous-${OPENCODE_VERSION}`])
    vi.mocked(rename).mockImplementation(realRename)
    const resumed = new OpenCodeInstallation(f.root, async () => {
      downloads++; await expectOld(f.target)
      return new Response(archive)
    })
    await resumed.install(); await expectInstalled(resumed)
    expect(downloads).toBe(2)
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
  }, 120_000)

  it('coalesces concurrent same-instance installs into one verified download and one publication', async () => {
    const f = await setup(); let downloads = 0
    const installation = new OpenCodeInstallation(f.root, async () => { downloads++; await new Promise(resolve => setTimeout(resolve, 10)); return new Response(archive) })
    const results = await Promise.all(Array.from({ length: 6 }, () => installation.install()))
    expect(results).toHaveLength(6)
    expect(results.every(result => result.installed && result.sha256 === OPENCODE_WINDOWS_EXE_SHA256)).toBe(true)
    expect(downloads).toBe(1)
    await expectInstalled(installation)
    expect((await installation.install()).sha256).toBe(OPENCODE_WINDOWS_EXE_SHA256)
    expect(downloads).toBe(1)
    expect(await readdir(f.root)).toEqual([OPENCODE_VERSION])
  }, 120_000)

  it('preserves both unverified directories when recovering a corrupt target and older backup', async () => {
    const f = await setup()
    await mkdir(f.previous)
    await writeFile(path.join(f.previous, 'older-sentinel.txt'), 'Do not discard an unverified recovery copy.')
    const installation = new OpenCodeInstallation(f.root, async () => new Response(archive))
    await installation.install(); await expectInstalled(installation)
    const preserved = (await readdir(f.root)).find(name => name.startsWith(`.preserved-${OPENCODE_VERSION}-`))
    expect(preserved).toBeDefined()
    expect(await readFile(path.join(f.root, preserved!, 'older-sentinel.txt'), 'utf8')).toBe('Do not discard an unverified recovery copy.')
  }, 120_000)
})
