import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { ObjectStorageConfig, ObjectStorageHeadResult } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { ManagedContentStore } from './ManagedContentStore'
import { WorkbenchLibrarySources } from './WorkbenchLibrarySources'
import { libraryConnectionFingerprint, WorkbenchLibraryItemProcessor } from './WorkbenchLibraryItemProcessor'
import type { LibraryBatchProcessor } from './DurableLibraryBatches'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-item-processor-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => db.close())
  const data = createDefaultVideoToolData()
  let config: ObjectStorageConfig = { ...data.settings.objectStorage, connectionId: 'connection-A', enabled: true, vendor: 'aliyun-oss', bucket: 'fixture-bucket', region: 'oss-cn-hangzhou', endpoint: 'https://oss-cn-hangzhou.aliyuncs.com', publicDomain: 'https://fixture-bucket.oss-cn-hangzhou.aliyuncs.com', generatePublicUrl: true, accessKeyId: 'fixture-only-key-identifier', accessKeySecret: 'fixture-only-not-a-real-credential' }
  let failCatalog = false, dropResponse = false
  const store: WorkbenchStorePort = { workbench(request) { if (request.type === 'syncSources' && failCatalog) { failCatalog = false; return Promise.reject(new Error('Injected catalog failure')) } return db.workbench(request) } }
  const managed = new ManagedContentStore(root, store)
  const sources = new WorkbenchLibrarySources({ dataDirectory: root, store, managed, readData: async () => data, listCloudConnections: async () => [config], listControlledArtifacts: async () => [], getTextItem: async (id) => data.textLibraryItems?.find((item) => item.id === id) })
  const remote = new Map<string, ObjectStorageHeadResult>()
  const cloud = {
    headObject: vi.fn(async (key: string) => remote.get(key) ?? { exists: false }),
    uploadFile: vi.fn<LibraryItemUpload>(async (input, binding) => {
      remote.set(input.objectKey!, { exists: true, size: input.size, contentHash: input.contentHash! })
      if (dropResponse) { dropResponse = false; throw new Error('Connection closed after remote accepted the original') }
      return { vendor: binding.vendor, bucket: binding.bucket, key: input.objectKey!, url: 'https://fixture.invalid/object', publicUrl: 'https://fixture.invalid/object', size: input.size, mimeType: input.mimeType }
    }),
  }
  const dependencies = { store, managed, sources, cloud, listConnections: async () => [config] }
  const create = () => new WorkbenchLibraryItemProcessor(dependencies)
  const process = create().process
  const filePath = join(root, '原始文件.txt'); await writeFile(filePath, 'First immutable original 原始文件\n', 'utf8')
  const source = { id: 'selected-A', name: '原始文件.txt', filePath }
  const local = { scope: { kind: 'local' as const }, folderId: null }
  const target = { scope: { kind: 'cloud' as const, connectionId: 'connection-A' }, folderId: null }
  const context: Parameters<LibraryBatchProcessor>[2] = { operationId: 'batch-A', signal: new AbortController().signal, onPhase: vi.fn(async () => {}) }
  const cloudContext = { ...context, connectionFingerprint: libraryConnectionFingerprint(config) }
  const consent = async () => db.workbench({ type: 'publicUploadConsent', input: { connectionId: 'connection-A', endpointFingerprint: cloudContext.connectionFingerprint, accept: true } })
  return { root, db, managed, sources, data, create, process, filePath, source, local, target, context, cloudContext, consent, cloud, remote, changeConnection: (patch: Partial<ObjectStorageConfig>) => { config = { ...config, ...patch } }, failCatalogOnce: () => { failCatalog = true }, dropResponseOnce: () => { dropResponse = true } }
}
type LibraryItemUpload = import('./WorkbenchLibraryItemProcessor').LibraryItemDependencies['cloud']['uploadFile']

describe('library original publication and independently recoverable cloud upload', () => {
  it('classifies portrait imports and deduplicated originals durably without uploading', async () => {
    const f = await fixture()
    const original = await f.process(f.source, f.local, f.context)
    const categorized = await f.process(f.source, { ...f.local, category: 'portrait' }, { ...f.context, operationId: 'portrait-import' })
    expect(categorized.entry.id).toBe(original.entry.id)
    expect(categorized.entry.categories).toEqual(['portrait'])
    expect((await f.db.workbench({ type: 'list', input: { scope: f.local.scope, collection: 'portrait' } })).total).toBe(1)
    expect(f.cloud.uploadFile).not.toHaveBeenCalled()
    expect((await f.create().process(f.source, { ...f.local, category: 'portrait' }, { ...f.context, operationId: 'portrait-import' })).entry.id).toBe(original.entry.id)
  })
  it('publishes a UTF-8 original without calling storage or adding a provider task', async () => {
    const f = await fixture()
    const result = await f.process(f.source, f.local, f.context)
    expect(result.entry).toMatchObject({ contentKind: 'text', title: '原始文件.txt' })
    expect((await f.sources.preview(result.entry.id, (await f.sources.requireEntry(result.entry.id)).placements[0]!.id)).text).toBe('First immutable original 原始文件\n')
    expect(f.cloud.uploadFile).not.toHaveBeenCalled(); expect(f.data.tasks).toEqual([])
    expect((await f.db.workbench({ type: 'list', input: { scope: { kind: 'local' } } })).total).toBe(1)
    expect((await f.process(f.source, f.local, f.context)).entry.id).toBe(result.entry.id)
  })
  it('treats HTML as a download-only file instead of executable text or a preview document', async () => {
    const f = await fixture(); const html = join(f.root, 'content.html'); await writeFile(html, '<script>throw new Error("must never execute")</script>')
    const result = await f.process({ ...f.source, name: 'content.html', filePath: html }, f.local, f.context)
    const stored = await f.sources.requireEntry(result.entry.id)
    expect(await f.sources.preview(stored.entry.id, stored.placements[0]!.id)).toMatchObject({ kind: 'file', warning: 'download-only' })
  })
  it('does not upload until consent for the exact storage destination is recorded', async () => {
    const f = await fixture()
    await expect(f.process(f.source, f.target, f.cloudContext)).rejects.toMatchObject({ code: 'public_upload_consent_required' })
    expect(f.cloud.uploadFile).not.toHaveBeenCalled(); expect(f.cloud.headObject).not.toHaveBeenCalled()
  })
  it('recovers a lost upload response from verified HEAD without another PUT or rereading a changed source', async () => {
    const f = await fixture(); await f.consent(); f.dropResponseOnce()
    await expect(f.process(f.source, f.target, f.cloudContext)).rejects.toThrow('Connection closed')
    await writeFile(f.filePath, 'A different source after the original upload')
    const result = await f.create().process(f.source, f.target, f.cloudContext)
    expect(f.cloud.uploadFile).toHaveBeenCalledOnce()
    const stored = await f.sources.requireEntry(result.entry.id)
    expect(stored.placements).toHaveLength(1); expect(stored.placements[0]!.scope.kind).toBe('cloud')
    const original = await f.sources.resolveLocal(stored.entry)
    expect('filePath' in original && await readFile(original.filePath, 'utf8')).toBe('First immutable original 原始文件\n')
    const operations = await f.db.workbench({ type: 'listOperations', input: { kinds: ['library_item'] } })
    expect(JSON.stringify(operations)).not.toContain('fixture-only-not-a-real-credential')
    expect(operations[0]!.state).toBe('completed')
  })
  it('keeps an unknown upload as a query-only retry when the remote object is not yet visible', async () => {
    const f = await fixture(); await f.consent(); f.dropResponseOnce()
    await expect(f.process(f.source, f.target, f.cloudContext)).rejects.toThrow()
    f.remote.clear()
    await expect(f.create().process(f.source, f.target, f.cloudContext)).rejects.toMatchObject({ code: 'upload_status_unknown' })
    expect(f.cloud.uploadFile).toHaveBeenCalledOnce()
  })
  it('retains the verified cloud original after catalog failure and registers it on retry without repeating upload', async () => {
    const f = await fixture(); await f.consent(); f.failCatalogOnce()
    await expect(f.process(f.source, f.target, f.cloudContext)).rejects.toThrow('catalog failure')
    expect((await f.db.workbench({ type: 'list', input: { scope: f.target.scope } })).total).toBe(0)
    const result = await f.create().process(f.source, f.target, f.cloudContext)
    expect(result.entry.id).toBeTruthy(); expect(f.cloud.uploadFile).toHaveBeenCalledOnce()
    expect(await readdir(join(f.root, 'workbench', 'staging'))).toEqual([])
  })
  it('does not overwrite a mismatching remote object or count it as a successful import', async () => {
    const f = await fixture(); await f.consent(); f.dropResponseOnce()
    await expect(f.process(f.source, f.target, f.cloudContext)).rejects.toThrow()
    for (const key of f.remote.keys()) f.remote.set(key, { exists: true, size: 1, contentHash: 'f'.repeat(64) })
    await expect(f.create().process(f.source, f.target, f.cloudContext)).rejects.toMatchObject({ code: 'cloud_content_mismatch' })
    expect(f.cloud.uploadFile).toHaveBeenCalledOnce()
  })
  it('prevents queued work from silently moving to a replacement bucket', async () => {
    const f = await fixture(); await f.consent(); f.changeConnection({ bucket: 'replacement-bucket' })
    await expect(f.process(f.source, f.target, f.cloudContext)).rejects.toMatchObject({ code: 'connection_target_changed' })
    expect(f.cloud.uploadFile).not.toHaveBeenCalled()
  })
  it('permits credential rotation without changing the accepted object destination or persisting credentials', async () => {
    const f = await fixture(); await f.consent(); f.changeConnection({ accessKeySecret: 'another-fixture-only-value' })
    const result = await f.process(f.source, f.target, f.cloudContext)
    expect(result.entry.id).toBeTruthy(); expect(f.cloud.uploadFile).toHaveBeenCalledOnce()
    const operations = await f.db.workbench({ type: 'listOperations', input: { kinds: ['library_item'] } })
    expect(JSON.stringify(operations)).not.toContain('another-fixture-only-value')
  })
  it('adds a cloud placement without moving or renaming its local original', async () => {
    const f = await fixture(); const local = await f.process(f.source, f.local, f.context); await f.consent()
    const uploaded = await f.process({ id: 'selected-existing', name: local.entry.title, entryId: local.entry.id }, f.target, { ...f.cloudContext, operationId: 'batch-B' })
    expect(uploaded.entry.id).toBe(local.entry.id)
    expect((await f.sources.requireEntry(local.entry.id)).placements.map((item) => item.scope.kind).sort()).toEqual(['cloud', 'local'])
  })
})
