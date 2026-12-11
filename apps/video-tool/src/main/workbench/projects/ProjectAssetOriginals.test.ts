import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPrimaryWorkflow, encodeWorkflowAssetMention } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { portableProjectTestFixture } from './PortableProjectTestFixture'
import { ProjectAssetOriginals } from './ProjectAssetOriginals'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const done of cleanup.splice(0).reverse()) await done() })
async function fixture(workspaceItemId = 'native-originals-task') {
  const parent = resolve('../../tmp/project-originals'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'profile-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => db.close())
  const media = await portableProjectTestFixture(root, db), image = media.originals.find(item => item.content.contentKind === 'image')!
  const data = createDefaultVideoToolData(), workflow = createPrimaryWorkflow('originals')
  data.workspaceItems = [{ id: workspaceItemId, title: 'Originals Canvas', kind: 'canvas', workflowOwnerId: workflow.projectId, createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0 }]
  workflow.nodes = [{ id: 'prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: `Only a prompt reference ${encodeWorkflowAssetMention('remote-image')}` } }]; workflow.edges = []
  data.assetCache.items = [{ id: 'remote-image', name: 'Remote.png', assetType: 'Image', status: 'Active', assetUrl: 'https://original.example/image.png', contentHash: image.content.sha256, sizeBytes: image.content.sizeBytes }]
  const managed = new ManagedContentStore(root, db)
  const download = vi.fn(async () => ({ bytes: await readFile(image.filePath), finalUrl: 'https://original.example/image.png' }))
  const getWorkflow = vi.fn(async (id: string) => { if (id !== workflow.id) throw Error('Unknown workflow owner'); return workflow })
  const createOriginals = () => new ProjectAssetOriginals({ dataDirectory: root, managed, readData: async () => data, getWorkflow, getProjection: async () => ({ watermark: 0, runs: [], artifacts: [], selections: [] }), download })
  const originals = createOriginals()
  return { root, db, managed, data, workspaceItemId, workflow, image, originals, download, getWorkflow, createOriginals }
}
describe('project Main original preparation', () => {
  it.each(['originals', 'native-originals-task'])('prepares prompt-only originals through native task %s without changing either identity', async workspaceItemId => {
    const f = await fixture(workspaceItemId), before = structuredClone(f.data), beforeWorkflow = structuredClone(f.workflow)
    expect(await f.originals.resolve('remote-image')).toBeUndefined()
    await f.originals.prepare(f.workspaceItemId, 'remote-export', new AbortController().signal)
    const source = await f.originals.resolve('remote-image')
    expect(source?.kind).toBe('file')
    if (source?.kind !== 'file') throw Error('missing')
    expect(await readFile(source.filePath)).toEqual(await readFile(f.image.filePath))
    await f.originals.prepare(f.workspaceItemId, 'second-export', new AbortController().signal)
    expect(f.download).toHaveBeenCalledOnce()
    expect(f.data).toEqual(before)
    expect(f.workflow).toEqual(beforeWorkflow)
    expect(f.getWorkflow.mock.calls).toEqual([[f.workflow.id], [f.workflow.id]])
  })
  it('refuses graph-owner-as-task, removed tasks and a graph returned for a different native owner before downloading', async () => {
    const f = await fixture(), signal = new AbortController().signal
    await expect(f.originals.prepare(f.workflow.projectId, 'owner-is-not-task', signal)).rejects.toMatchObject({ code: 'project_owner_missing' })
    expect(f.getWorkflow).not.toHaveBeenCalled()
    f.getWorkflow.mockResolvedValueOnce(createPrimaryWorkflow('foreign-owner'))
    await expect(f.originals.prepare(f.workspaceItemId, 'foreign-graph', signal)).rejects.toMatchObject({ code: 'project_snapshot_changed' })
    f.data.workspaceItems = []
    await expect(f.originals.prepare(f.workspaceItemId, 'removed-task', signal)).rejects.toMatchObject({ code: 'project_owner_missing' })
    expect(f.download).not.toHaveBeenCalled()
    expect(await f.originals.resolve('remote-image')).toBeUndefined()
  })
  it('rejects corrupt remote bytes and keeps a failed remote response unresolved', async () => {
    const f = await fixture()
    f.download.mockResolvedValueOnce({ bytes: Buffer.from('wrong original'), finalUrl: 'https://original.example/image.png' })
    await expect(f.originals.prepare(f.workspaceItemId, 'bad-export', new AbortController().signal)).rejects.toMatchObject({ code: 'project_source_identity_changed' })
    expect(await f.originals.resolve('remote-image')).toBeUndefined()
    f.download.mockRejectedValueOnce(Object.assign(Error('expired'), { code: 'remote_response_rejected' }))
    await f.originals.prepare(f.workspaceItemId, 'expired-export', new AbortController().signal)
    expect(await f.originals.resolve('remote-image')).toBeUndefined()
  })
  it('resolves a stale local cache record through its exact legacy generated locator', async () => {
    const f = await fixture()
    f.data.assetCache.items[0] = { ...f.data.assetCache.items[0]!, assetUrl: 'hoodmagic-image://artifact/original-image', localFilePath: join(f.root, 'absent.png') }
    f.data.imageArtifacts = [{ id: 'original-image', fileUrl: 'hoodmagic-image://artifact/original-image', filePath: f.image.filePath, mimeType: 'image/png', contentHash: f.image.content.sha256 } as any]
    expect(await f.originals.resolve('remote-image')).toMatchObject({ kind: 'file', filePath: f.image.filePath, expectedHash: f.image.content.sha256 })
    expect(f.download).not.toHaveBeenCalled()
  })
  it('retains reused originals separately for each operation and resumes the same operation without the memory cache', async () => {
    const f = await fixture(), signal = new AbortController().signal
    await f.originals.prepare(f.workspaceItemId, 'first-operation', signal)
    await f.originals.prepare(f.workspaceItemId, 'second-operation', signal)
    expect(f.download).toHaveBeenCalledOnce()
    await f.db.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: 'first-operation', roots: [] } })
    const restarted = f.createOriginals()
    f.download.mockRejectedValue(new Error('A captured operation must not need its expired remote URL'))
    await restarted.prepare(f.workspaceItemId, 'second-operation', signal)
    const source = await restarted.resolve('remote-image', 'second-operation')
    expect(source?.kind).toBe('file')
    expect(f.download).toHaveBeenCalledOnce()
    // A different operation in a fresh runtime also finds the exact retained
    // hash rather than depending on this instance's prepared map or the URL.
    await f.createOriginals().prepare(f.workspaceItemId, 'third-operation', signal)
    expect(f.download).toHaveBeenCalledOnce()
    expect((await f.db.workbench({ type: 'listManagedRoots', input: {} })).map(item => item.id)).toContain(f.image.content.id)
  })
  it('rejects a changed asset identity while its original is downloading rather than caching bytes under the new source', async () => {
    const f = await fixture(), bytes = await readFile(f.image.filePath)
    f.download.mockImplementationOnce(async () => {
      f.data.assetCache.items[0] = { ...f.data.assetCache.items[0]!, assetUrl: 'https://original.example/replacement.png' }
      return { bytes, finalUrl: 'https://original.example/image.png' }
    })
    await expect(f.originals.prepare(f.workspaceItemId, 'source-changed', new AbortController().signal)).rejects.toMatchObject({ code: 'project_source_identity_changed' })
    expect(await f.originals.resolve('remote-image')).toBeUndefined()
  })
  it('does not accept cached originals after recorded size or media type changes', async () => {
    const f = await fixture()
    await f.originals.prepare(f.workspaceItemId, 'first-operation', new AbortController().signal)
    f.data.assetCache.items[0] = { ...f.data.assetCache.items[0]!, sizeBytes: f.image.content.sizeBytes + 1 }
    expect(await f.originals.resolve('remote-image')).toBeUndefined()
    await expect(f.originals.prepare(f.workspaceItemId, 'changed-size', new AbortController().signal)).rejects.toMatchObject({ code: 'project_source_identity_changed' })
  })
})
