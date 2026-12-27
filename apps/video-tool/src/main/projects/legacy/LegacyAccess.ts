import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import type { LegacySource } from './legacyProjectPreflight'

// Keep the native picker grant local to one Main invocation, including the
// final source check. No request accepts a path supplied by the renderer.
const granted = new AsyncLocalStorage<string>()
export const isGrantedLegacyProfile = (profile: string) => granted.getStore() === profile
const unsafe = () => new Error('Invalid offline legacy directory or index.')
export async function ordinaryPath(path: string, directory = false) {
  const info = await lstat(path)
  if (resolve(path) !== path || info.isSymbolicLink() || relative(path, await realpath(path)) ||
      (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)) throw unsafe()
  return info
}
async function index(profile: string) {
  await ordinaryPath(profile, true)
  const { databasePath, storageRoot } = generationStoragePaths(profile)
  await ordinaryPath(storageRoot, true)
  await ordinaryPath(databasePath)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (await lstat(databasePath + suffix).catch(error => { if (error.code !== 'ENOENT') throw error })) {
      throw new Error('Close the source application. The database has an active journal.')
    }
  }
  const file = join(profile, 'data.json')
  if ((await ordinaryPath(file)).size > 128 * 1024 ** 2) throw unsafe()
  const bytes = await readFile(file)
  const { workspaceItems, tasks, imageTasks, imageArtifacts, assetCache } = JSON.parse(bytes.toString('utf8'))
  for (const rows of [workspaceItems, tasks, imageTasks, imageArtifacts]) {
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r.id !== 'string' || !r.id)) throw unsafe()
  }
  if (workspaceItems.some((item: {kind: string}) => !['canvas','chat'].includes(item.kind))) throw unsafe()
  const data: LegacySource['data'] = { workspaceItems, tasks, imageTasks, imageArtifacts, ...(assetCache ? { assetCache } : {}) }
  return { profile, databasePath, data, digest: createHash('sha256').update(bytes).digest('hex') }
}
export async function withLegacySource<T>(profile: string, read: (source: LegacySource, check: () => Promise<void>) => Promise<T>) {
  const { digest, ...source } = await index(profile)
  const check = async () => {
    if ((await index(profile)).digest !== digest) throw new Error('Legacy index changed.')
  }
  return granted.run(profile, () => read(source, check))
}
