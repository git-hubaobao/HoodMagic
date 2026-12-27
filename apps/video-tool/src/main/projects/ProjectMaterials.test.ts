import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { afterEach, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../workbench/library/WorkbenchLibraryService'
import { prepareProjectDomain, publishDomain } from './ProjectDomain'
import { createProjectMaterials } from './ProjectMaterials'

function one<T>(items: readonly T[]) {
  const [item] = items
  if (!item || items.length !== 1) throw Error('Expected one item')
  return item
}
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const root = resolve('../../tmp/project-canvas')
  await mkdir(root, { recursive: true })
  const run = await realpath(await mkdtemp(join(root, 'materials-')))
  const host = join(run, 'host')
  await mkdir(host)
  const forbidden = vi.fn(async () => { throw Error('No network, uploads or file pickers') })
  const confirm = vi.fn(async () => ({ response: 1, checkboxChecked: false }))
  const dialog = { showMessageBox: confirm, showOpenDialog: forbidden, showSaveDialog: forbidden } as unknown as WorkbenchLibraryDependencies['dialog']
  const open = async (name?: string) => {
    const domain = name ? await prepareProjectDomain(host, join(run, `${name}.hoodcreative`), name) : undefined
    const projectId = domain && randomUUID()
    if (domain && projectId) await publishDomain(domain, projectId)
    const dataDirectory = join(domain?.profile ?? host, domain ? 'video-tool' : 'creative-home')
    await mkdir(dataDirectory)
    const store = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
    const library = new WorkbenchLibraryService({ dataDirectory, store, readData: async () => createDefaultVideoToolData(),
      listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined,
      dialog, cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, downloadOriginal: forbidden })
    cleanup.push(async () => { await library.dispose(); await store.close() })
    const options = { host, library, dialog, domain, projectId }
    const materials = await createProjectMaterials(options)
    cleanup.push(materials.dispose)
    const list = async (search = '') => {
      const result = await materials.execute({ type: 'projectMaterial', action: 'list', search })
      if (!('items' in result)) throw Error('Missing candidates')
      return result.items
    }
    return { materials, library, store, list, options }
  }
  const personal = await open(), a = await open('A'), b = await open('B')
  const text = (scope: typeof a, title: string) => scope.library.createText({ operationId: randomUUID(), title,
    content: `private body ${title}`, format: 'markdown', folderId: null })
  const entry = await text(personal, '个人笔记')
  await text(b, 'B only')
  const copy = (token: string) => ({ type: 'projectMaterial', action: 'copy', operationId: randomUUID(), token })
  return { personal, a, b, copy, confirm, forbidden, entry, run }
}

it('passes only selected bytes over local IPC, deduplicates the receipt and leaves an independent project original', async () => {
  const { personal, a, b, entry, copy, confirm, forbidden } = await fixture()
  const resolveOriginal = vi.spyOn(personal.library.sources, 'resolveLocal')
  const candidates = await a.list()
  expect(candidates).toHaveLength(1)
  expect(candidates[0]).toEqual({ title: '个人笔记', token: expect.any(String), kind: 'text', sizeBytes: expect.any(Number) })
  expect(JSON.stringify(candidates)).not.toContain(entry.id)
  expect(resolveOriginal).not.toHaveBeenCalled()
  const req = copy(one(candidates).token)
  await expect(b.materials.execute(req)).rejects.toThrow()
  expect(confirm).not.toHaveBeenCalled()
  const [first, replay] = await Promise.all([a.materials.execute(req), a.materials.execute(req)])
  expect(first).toEqual(replay)
  expect(first).toMatchObject({ batch: { state: 'completed', scope: { kind: 'local' }, items: [{ state: 'succeeded' }] } })
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(resolveOriginal).toHaveBeenCalledTimes(1)
  await expect(a.materials.execute({ ...req, operationId: randomUUID() })).rejects.toThrow()
  await expect(a.materials.execute({ ...req, token: randomUUID() })).rejects.toThrow()
  const item = one((await a.library.list({ scope: { kind: 'local' } })).items)
  const original = await a.library.sources.resolveLocal(item.entry)
  const from = await personal.library.sources.resolveLocal(entry)
  if (!('filePath' in original && 'filePath' in from)) throw Error('Expected two files')
  expect(original.filePath.startsWith(a.options.library.dependencies.dataDirectory)).toBe(true)
  expect(original.filePath).not.toBe(from.filePath)
  await personal.materials.dispose()
  await writeFile(from.filePath, 'changed in personal library')
  expect(await readFile(original.filePath, 'utf8')).toBe('private body 个人笔记')
  await expect(a.list()).rejects.toThrow()
  const reopened = await createProjectMaterials(a.options)
  cleanup.push(reopened.dispose)
  expect(await reopened.execute(req)).toEqual(first)
  expect(await a.library.imports()).toHaveLength(1)
  expect(forbidden).not.toHaveBeenCalled()
})

it('rejects spoofed scopes, remote-only and trash placements, cancellation, stale selection and revocation during confirmation', async () => {
  const { personal, a, copy, confirm, forbidden, entry } = await fixture()
  await expect(personal.list()).rejects.toThrow()
  for (const data of [{ scope: 'cloud' }, { projectId: 'B' }, { path: 'C:\\secrets' }, { entryId: entry.id }]) {
    await expect(a.materials.execute({ type: 'projectMaterial', action: 'list', ...data })).rejects.toThrow()
    await expect(a.materials.execute({ ...copy(randomUUID()), ...data })).rejects.toThrow()
  }
  await personal.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'legacy_asset', assetId: 'cloud' },
    title: 'Cloud only', contentKind: 'image', createdAt: new Date().toISOString(), metadata: { availability: 'remote' },
    placements: [{ scope: { kind: 'cloud', connectionId: 'remote' } }] }] } })
  expect(await a.list('Cloud')).toEqual([])
  const resolveOriginal = vi.spyOn(personal.library.sources, 'resolveLocal')
  confirm.mockResolvedValueOnce({ response: 0, checkboxChecked: false })
  const cancelled = copy(one(await a.list()).token)
  expect(await a.materials.execute(cancelled)).toEqual({ cancelled: true })
  expect(await a.materials.execute(cancelled)).toEqual({ cancelled: true })
  const stale = copy(one(await a.list()).token)
  await personal.library.mutate({ type: 'rename_entry', operationId: randomUUID(), entryId: entry.id, expectedRevision: entry.revision, title: '修改' })
  await expect(a.materials.execute(stale)).rejects.toThrow()
  expect(confirm).toHaveBeenCalledTimes(1)
  const placement = one((await personal.library.sources.requireEntry(entry.id)).placements)
  confirm.mockImplementationOnce(async () => {
    await personal.library.mutate({ type: 'trash_placements', operationId: randomUUID(), placementIds: [placement.id], expectedRevisions: [placement.revision] })
    return { response: 1, checkboxChecked: false }
  })
  await expect(a.materials.execute(copy(one(await a.list('修改')).token))).rejects.toThrow()
  expect(await a.list()).toEqual([])
  expect(resolveOriginal).not.toHaveBeenCalled()
  expect(await a.library.imports()).toEqual([])
  expect(forbidden).not.toHaveBeenCalled()
})

it('rejects expired and corrupted originals, and transfers a synthetic binary original without a URL', async () => {
  const { personal, a, copy, confirm, forbidden, entry, run } = await fixture()
  const expired = copy(one(await a.list()).token)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60000)
  try { await expect(a.materials.execute(expired)).rejects.toThrow() } finally { clock.mockRestore() }
  expect(confirm).not.toHaveBeenCalled()
  const original = await personal.library.sources.resolveLocal(entry)
  if (!('filePath' in original)) throw Error('Expected managed file')
  const bad = copy(one(await a.list()).token)
  await writeFile(original.filePath, 'corrupt')
  await expect(a.materials.execute(bad)).rejects.toThrow()
  expect(await a.library.imports()).toEqual([])

  const audio = Buffer.concat([Buffer.from('RIFF0000WAVE'), Buffer.alloc(192 * 1024, 11)])
  const source = join(run, 'tone.wav')
  await writeFile(source, audio)
  const { content } = await personal.library.managed.importFile(source)
  await personal.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: content.id },
    title: 'tone.wav', contentKind: 'audio', createdAt: content.createdAt, metadata: { availability: 'available', sizeBytes: content.sizeBytes },
    placements: [{ scope: { kind: 'local' } }] }] } })
  const selected = one(await a.list('tone'))
  expect(selected).toEqual({ kind: 'audio', title: 'tone.wav', sizeBytes: audio.length, token: expect.any(String) })
  const result = await a.materials.execute(copy(selected.token))
  expect(result).toMatchObject({batch:{state:'completed'}})
  const local = await a.library.managed.resolve(content.id)
  expect(await readFile(local.filePath)).toEqual(audio)
  expect(forbidden).not.toHaveBeenCalled()
})
