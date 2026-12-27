import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import * as yazl from 'yazl'
import { afterEach, describe, expect, it } from 'vitest'
import { projectContainerLimits, projectContainerPath, ProjectContainerPathIndex } from './ProjectContainerPaths'
import { readStagedProjectJson, stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from './ProjectContainerWriter'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const memoryEntry = (path: string, value: string | Uint8Array): ProjectWriteEntry => {
  const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : value
  return { path, sizeBytes: bytes.byteLength, sha256: digest(bytes), source: { kind: 'bytes', bytes } }
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-container-')); roots.push(root)
  const profile = join(root, 'profile'), exports = join(root, 'exports'), staging = join(profile, 'staging')
  await mkdir(profile); await mkdir(exports)
  const original = join(profile, 'original.mov'), bytes = Buffer.alloc(3 * 1024 * 1024, 7)
  bytes.write('A .mov original, never a preview derivative.')
  await writeFile(original, bytes)
  const entries: ProjectWriteEntry[] = [memoryEntry('manifest.json', JSON.stringify({ format: 'hoodmagic-project', version: 1 })), memoryEntry('documents/画板.json', JSON.stringify({ title: '中文 🌏', prompt: '../a prompt is not a filesystem reference' })), { path: 'assets/original.mov', sizeBytes: bytes.length, sha256: digest(bytes), source: { kind: 'file', filePath: original } }]
  return { root, profile, exports, staging, original, bytes, entries }
}
async function fixtureZip(path: string, entries: readonly { name: string; bytes: Uint8Array; mode?: number; compress?: boolean }[]): Promise<void> {
  const zip = new yazl.ZipFile(), writing = pipeline(zip.outputStream, createWriteStream(path, { flags: 'wx' }))
  zip.on('error', (error) => { (zip.outputStream as Readable).destroy(error) })
  for (const entry of entries) zip.addBuffer(Buffer.from(entry.bytes), entry.name, { ...(entry.mode === undefined ? {} : { mode: entry.mode }), compress: entry.compress ?? false })
  zip.end(); await writing
}
const manifestFixture = { name: 'manifest.json', bytes: Buffer.from('{"format":"hoodmagic-project","version":1}') }

describe('portable project names and resource bounds', () => {
  it.each(['../escape', '/absolute', 'C:/drive/file', 'folder\\escape', 'a//b', 'a/./b', 'a/../b', 'AUX.txt', 'a/NUL', 'a/b.', 'a/b ', 'a/name:stream', 'a/name?query', 'a/<file>', 'a/\u0000b', 'a/e\u0301.txt'])('rejects %s without normalizing it into a different destination', (path) => {
    expect(() => projectContainerPath(path)).toThrow()
  })
  it('preserves valid normalized Unicode and rejects implicit-parent case collisions', () => {
    expect(projectContainerPath('场景/镜头 🌏.json')).toBe('场景/镜头 🌏.json')
    const paths = new ProjectContainerPathIndex()
    paths.add('assets/one.png', false); paths.add('assets/', true); paths.add('assets/two.png', false)
    expect(() => paths.add('Assets/three.png', false)).toThrow('case-conflicting')
    expect(() => paths.add('assets/one.png', false)).toThrow('duplicate')
    expect(() => paths.add('assets/one.png/child', false)).toThrow('duplicate')
  })
  it('allows lower test/resource limits, never increased or invalid production limits', () => {
    expect(projectContainerLimits({ entries: 2, totalBytes: 100 })).toMatchObject({ entries: 2, totalBytes: 100 })
    expect(() => projectContainerLimits({ entries: 10001 })).toThrow()
    expect(() => projectContainerLimits({ totalBytes: Number.NaN })).toThrow()
    expect(() => projectContainerLimits({ depth: 0 })).toThrow()
  })
})

describe('real folder and ZIP project containers', () => {
  it('keeps the last checkpoint if verification is interrupted after ZIP64 fsync and never clobbers a competing creator', async () => {
    const f = await fixture(), destination = join(f.exports, 'saved.hoodcreative')
    const request = { destination, format: 'zip' as const, entries: f.entries, protectedDataDirectory: f.profile, forceZip64: true }
    await writeProjectContainer({ ...request, createOnly: true })
    const good = digest(await readFile(destination))
    await expect(writeProjectContainer({ ...request, beforePublish: async part => {
      const stage = await stageProjectContainer(part, f.staging)
      try { expect(stage.files.size).toBe(f.entries.length) } finally { await stage.dispose() }
      throw new Error('Simulated ENOSPC before checkpoint publication')
    } })).rejects.toThrow('ENOSPC')
    expect(digest(await readFile(destination))).toBe(good)
    const copy = join(f.exports, 'copy.hoodcreative')
    await expect(writeProjectContainer({ ...request, destination: copy, createOnly: true, beforePublish: () => writeFile(copy, 'other writer') })).rejects.toThrow()
    expect(await readFile(copy, 'utf8')).toBe('other writer')
    expect((await readdir(f.exports)).filter(path => path.endsWith('.part'))).toEqual([])
  })
  it.each(['folder', 'zip'] as const)('reads real >300-character %s sources into >300-character staging without weakening containment', async (format) => {
    const f = await fixture()
    const nested = join(f.root, 'long-owner-'.repeat(7), 'nested-project-'.repeat(6), 'non-truncated-location-'.repeat(4))
    const staging = join(f.profile, 'long-staging-'.repeat(6), 'operation-owner-'.repeat(5), 'stable-identity-'.repeat(6))
    await mkdir(nested, { recursive: true })
    const source = join(nested, format === 'folder' ? 'portable-project' : 'portable-project.zip')
    expect(source.length).toBeGreaterThan(300); expect(staging.length).toBeGreaterThan(300)
    const document = Buffer.from(JSON.stringify({ title: 'Long path original 场景', value: 17 }))
    if (format === 'folder') {
      await mkdir(join(source, 'documents'), { recursive: true })
      await writeFile(join(source, 'manifest.json'), manifestFixture.bytes)
      await writeFile(join(source, 'documents', 'scene.json'), document)
    } else await fixtureZip(source, [manifestFixture, { name: 'documents/scene.json', bytes: document }])
    const staged = await stageProjectContainer(source, staging)
    expect(staged.files.size).toBe(2)
    expect(staged.directory.startsWith(staging)).toBe(true)
    expect(staged.files.get('documents/scene.json')!.filePath.length).toBeGreaterThan(300)
    expect(await readStagedProjectJson(staged, 'documents/scene.json')).toEqual({ title: 'Long path original 场景', value: 17 })
    expect(staged.files.get('documents/scene.json')!.sha256).toBe(digest(document))
    await staged.dispose(); await staged.dispose()
    expect(await readdir(staging)).toEqual([])
    expect(await lstat(source)).toBeTruthy()
  })
  it.each(['folder', 'zip', 'zip64'] as const)('streams a complete %s snapshot and reads the same originals after the source has been removed', async (format) => {
    const f = await fixture(), destination = join(f.exports, format === 'folder' ? '工程' : '工程.hoodproject')
    const progress: number[] = []
    const written = await writeProjectContainer({ destination, format: format === 'folder' ? 'folder' : 'zip', forceZip64: format === 'zip64', entries: f.entries, protectedDataDirectory: f.profile, onProgress: (value) => progress.push(value.bytes) })
    expect(written.entries).toBe(3); expect(progress.at(-1)).toBe(written.bytes)
    await rm(f.original)
    const staged = await stageProjectContainer(destination, f.staging)
    expect(staged.files.size).toBe(3)
    for (const expected of f.entries) expect(staged.files.get(expected.path)).toMatchObject({ sizeBytes: expected.sizeBytes, sha256: expected.sha256 })
    expect(await readStagedProjectJson(staged, 'documents/画板.json')).toEqual({ title: '中文 🌏', prompt: '../a prompt is not a filesystem reference' })
    expect((await readFile(staged.files.get('assets/original.mov')!.filePath)).equals(f.bytes)).toBe(true)
    await staged.dispose(); await staged.dispose()
    expect(await readdir(f.staging)).toEqual([])
    expect((await lstat(destination)).isDirectory()).toBe(format === 'folder')
  })
  it.each(['folder', 'zip'] as const)('never publishes a %s export with mismatching source bytes and removes only its owned partial', async (format) => {
    const f = await fixture(), destination = join(f.exports, format === 'folder' ? 'new-project' : 'project.hoodproject')
    if (format === 'zip') await writeFile(destination, 'Previously exported project')
    const changed = f.entries.map((entry) => entry.path === 'assets/original.mov' ? { ...entry, sha256: '0'.repeat(64) } : entry)
    await expect(writeProjectContainer({ destination, format, entries: changed, protectedDataDirectory: f.profile })).rejects.toMatchObject({ code: 'project_source_changed' })
    expect(await readdir(f.exports)).toEqual(format === 'zip' ? ['project.hoodproject'] : [])
    if (format === 'zip') expect(await readFile(destination, 'utf8')).toBe('Previously exported project')
    expect((await readFile(f.original)).equals(f.bytes)).toBe(true)
  })
  it.each(['folder', 'zip'] as const)('cancels a %s export after an entry and leaves no published partial', async (format) => {
    const f = await fixture(), abort = new AbortController(), destination = join(f.exports, 'cancelled')
    await expect(writeProjectContainer({ destination, format, entries: f.entries, protectedDataDirectory: f.profile, signal: abort.signal, onProgress: () => abort.abort() })).rejects.toThrow()
    expect(await readdir(f.exports)).toEqual([]); expect((await readFile(f.original)).equals(f.bytes)).toBe(true)
  })
  it.each(['folder', 'zip'] as const)('cancels %s inspection, removes staging and retains the source', async (format) => {
    const f = await fixture(), abort = new AbortController(), destination = join(f.exports, 'project')
    await writeProjectContainer({ destination, format, entries: f.entries, protectedDataDirectory: f.profile })
    await expect(stageProjectContainer(destination, f.staging, { signal: abort.signal, onProgress: () => abort.abort() })).rejects.toThrow()
    expect(await readdir(f.staging)).toEqual([]); expect(await lstat(destination)).toBeTruthy()
  })
  it('rejects a destination within live application data and a pre-existing folder', async () => {
    const f = await fixture()
    await expect(writeProjectContainer({ destination: join(f.profile, 'live.hoodproject'), format: 'zip', entries: f.entries, protectedDataDirectory: f.profile })).rejects.toMatchObject({ code: 'unsafe_export_target' })
    await expect(writeProjectContainer({ destination: f.exports, format: 'folder', entries: f.entries, protectedDataDirectory: f.profile })).rejects.toMatchObject({ code: 'project_destination_exists' })
  })
  it('requires a manifest and verifies a staged JSON hash again before parsing', async () => {
    const f = await fixture(), destination = join(f.exports, 'project.hoodproject')
    await expect(writeProjectContainer({ destination, format: 'zip', entries: f.entries.slice(1), protectedDataDirectory: f.profile })).rejects.toMatchObject({ code: 'project_manifest_missing' })
    await writeProjectContainer({ destination, format: 'zip', entries: f.entries, protectedDataDirectory: f.profile })
    const stage = await stageProjectContainer(destination, f.staging)
    await writeFile(stage.files.get('manifest.json')!.filePath, '{"unexpected":"modified"}')
    await expect(readStagedProjectJson(stage, 'manifest.json')).rejects.toMatchObject({ code: 'project_content_changed' }); await stage.dispose()
  })
})

describe('untrusted archive and project-folder inspection', () => {
  it('rejects central-directory path traversal before writing any escaped entry', async () => {
    const f = await fixture(), archive = join(f.exports, 'hostile.zip')
    await fixtureZip(archive, [manifestFixture, { name: 'aa/escape.txt', bytes: Buffer.from('Escape must not be written') }])
    const buffer = await readFile(archive), original = Buffer.from('aa/escape.txt'), replacement = Buffer.from('../escape.txt')
    for (let offset = buffer.indexOf(original); offset >= 0; offset = buffer.indexOf(original, offset + original.length)) replacement.copy(buffer, offset)
    await writeFile(archive, buffer)
    await expect(stageProjectContainer(archive, f.staging)).rejects.toThrow()
    expect(await readdir(f.staging)).toEqual([]); expect(await readdir(f.profile)).toEqual(expect.arrayContaining(['original.mov', 'staging']))
  })
  it.each(['duplicate', 'case', 'reserved', 'symlink'] as const)('refuses a %s ZIP destination without publishing any content', async (kind) => {
    const f = await fixture(), archive = join(f.exports, 'hostile.zip')
    const extras = kind === 'duplicate' ? [{ name: 'assets/a.bin', bytes: Buffer.from('A') }, { name: 'assets/a.bin', bytes: Buffer.from('B') }]
      : kind === 'case' ? [{ name: 'Assets/a.bin', bytes: Buffer.from('A') }, { name: 'assets/b.bin', bytes: Buffer.from('B') }]
      : kind === 'reserved' ? [{ name: 'assets/CON.txt', bytes: Buffer.from('A') }]
      : [{ name: 'assets/link', bytes: Buffer.from('../../outside'), mode: 0o120777 }]
    await fixtureZip(archive, [manifestFixture, ...extras])
    await expect(stageProjectContainer(archive, f.staging)).rejects.toThrow(); expect(await readdir(f.staging)).toEqual([])
  })
  it('enforces entry counts, actual totals, JSON bounds and decompression ratio before publication', async () => {
    const f = await fixture(), archive = join(f.exports, 'compressed.zip')
    await fixtureZip(archive, [manifestFixture, { name: 'assets/huge.bin', bytes: Buffer.alloc(2 * 1024 * 1024), compress: true }])
    await expect(stageProjectContainer(archive, f.staging, { limits: { entries: 1 } })).rejects.toThrow()
    await expect(stageProjectContainer(archive, f.staging, { limits: { totalBytes: 1024 } })).rejects.toThrow()
    await expect(stageProjectContainer(archive, f.staging, { limits: { jsonBytes: 10 } })).rejects.toThrow()
    await expect(stageProjectContainer(archive, f.staging, { limits: { compressionRatio: 10 } })).rejects.toMatchObject({ code: 'archive_compression_limit' })
    expect(await readdir(f.staging)).toEqual([])
  })
  it('refuses folder junctions and prevents recursively importing its own staging directory', async () => {
    const f = await fixture(), folder = join(f.exports, 'project'), outside = join(f.root, 'outside')
    await mkdir(folder); await mkdir(outside); await writeFile(join(folder, 'manifest.json'), '{}')
    await writeFile(join(outside, 'private.txt'), 'Must stay outside the project')
    await symlink(outside, join(folder, 'junction'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(stageProjectContainer(folder, f.staging)).rejects.toThrow()
    expect(await readdir(f.staging)).toEqual([])
    await expect(stageProjectContainer(folder, join(folder, 'nested-staging'))).rejects.toMatchObject({ code: 'recursive_project_source' })
    expect(await readFile(join(outside, 'private.txt'), 'utf8')).toBe('Must stay outside the project')
  })
  it('does not treat arbitrary bytes or an archive without a manifest as an empty project', async () => {
    const f = await fixture(), bad = join(f.exports, 'bad.zip'), noManifest = join(f.exports, 'no-manifest.zip')
    await writeFile(bad, 'not a ZIP archive'); await fixtureZip(noManifest, [{ name: 'other.txt', bytes: Buffer.from('Other') }])
    await expect(stageProjectContainer(bad, f.staging)).rejects.toThrow()
    await expect(stageProjectContainer(noManifest, f.staging)).rejects.toMatchObject({ code: 'project_manifest_missing' })
    expect(await readdir(f.staging)).toEqual([])
  })
})
