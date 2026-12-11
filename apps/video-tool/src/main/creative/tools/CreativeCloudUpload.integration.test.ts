import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { LibraryImportBatch } from '../../../shared/workbench/libraryContracts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createMainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { libraryConnectionFingerprint } from '../../workbench/library/WorkbenchLibraryItemProcessor'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeDirectoryGrants } from '../CreativeDirectoryGrants'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './createProductionCreativeDeliveryVerifier'

const cleanups: (() => Promise<unknown>)[] = []
const proofs: Record<string, unknown>[] = []
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const poll = async (check: () => Promise<boolean>) => {
  const started = Date.now()
  while (!await check()) {
    if (Date.now() - started > 15_000) throw new Error('cloud_upload_proof_timeout')
    await new Promise(yes => setTimeout(yes, 15))
  }
}
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-harness'); await mkdir(output, { recursive: true })
  await writeFile(join(output, 'cloud-upload-production-proof.json'), JSON.stringify({
    status: proofs.length === 7 ? 'Passed' : 'Failed',
    evidenceClass: 'Actual CreativeHarnessService authorization/journal + production business ports + native library batches/managed originals + SQLite + real ObjectStorageService and official ali-oss SDK + signed HTTP to a loopback-only object-store fixture.',
    boundary: 'Only the injected Main transport maps the exact synthetic HTTPS storage identity to 127.0.0.1. No Electron, OpenCode/model, real cloud supplier, global configuration or paid request. Public-destination consent is recorded through the native SQLite consent operation; project cloud permission uses the production Main settings shape.',
    paidRequests: 0, proofs,
  }, null, 2))
})

async function fixture() {
  const f = await templateServiceTestFixture(); cleanups.push(f.close)
  const objects = new Map<string, { bytes: Buffer; hash: string }>()
  const requests: { method: string; key: string; size: number; sha256: string; signed: boolean }[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const bytes = Buffer.concat(chunks), key = request.url!, method = request.method!
    requests.push({ method, key, size: bytes.length, sha256: sha(bytes), signed: /^OSS /u.test(String(request.headers.authorization)) })
    response.setHeader('x-oss-request-id', 'isolated-local-storage-proof')
    if (method === 'PUT') {
      objects.set(key, { bytes, hash: String(request.headers['x-oss-meta-hoodmagic-content-sha256']) })
      response.setHeader('etag', `"${createHash('md5').update(bytes).digest('hex')}"`); response.end(); return
    }
    const stored = objects.get(key)
    if (method === 'HEAD' && stored) {
      response.setHeader('content-length', stored.bytes.length)
      response.setHeader('x-oss-meta-hoodmagic-content-sha256', stored.hash); response.end(); return
    }
    response.statusCode = 404; response.end()
  })
  await new Promise<void>(yes => server.listen(0, '127.0.0.1', yes))
  cleanups.push(() => new Promise<void>((yes, no) => { server.closeAllConnections(); server.close(error => error ? no(error) : yes()) }))
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('fixture_port_missing')
  const config: ObjectStorageConfig = { ...(await f.data.readStrict()).settings.objectStorage,
    connectionId: 'creative-local-cloud-proof', enabled: true, vendor: 'aliyun-oss', bucket: 'creative-proof', region: 'oss-cn-hangzhou',
    endpoint: 'https://oss-cn-hangzhou.aliyuncs.com', publicDomain: 'https://creative-proof.oss-cn-hangzhou.aliyuncs.com',
    generatePublicUrl: true, keyPrefix: 'creative-proof', accessKeyId: 'synthetic-only-key', accessKeySecret: 'synthetic-only-secret', authMode: 'long_term_key',
  }
  const transportTargets: { method: string; host: string; purpose?: string }[] = []
  const cloud = new ObjectStorageService({ networkTransport: createMainExternalNetworkTransport(async (input, init, context) => {
    const target = new URL(input instanceof Request ? input.url : String(input))
    if (target.protocol !== 'https:' || target.hostname !== 'creative-proof.oss-cn-hangzhou.aliyuncs.com' || !['HEAD', 'PUT'].includes(init?.method ?? 'GET')) throw new Error('unexpected_external_request_denied')
    transportTargets.push({ method: init!.method!, host: target.hostname, ...(context ? { purpose: context.purpose } : {}) })
    return fetch(`http://127.0.0.1:${address.port}${target.pathname}${target.search}`, { ...init,
      headers: { ...Object.fromEntries(new Headers(init?.headers).entries()), host: target.host },
    })
  }) })
  const library = new WorkbenchLibraryService({ ...f.library.dependencies, cloud, listCloudConnections: async () => [config], transactData: update => f.data.transact(update) })
  cleanups.push(() => library.dispose())
  const projects = new CreativeProjectService(f.store, f.data), grants = new CreativeDirectoryGrants(projects)
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => library } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText,
    importGrantedFiles: async request => library.importGranted({ operationId: request.operationId, target: { scope: { kind: 'local' }, folderId: null } },
      await Promise.all(request.relativePaths.map(async rel => ({ kind: 'path' as const, path: await grants.resolve(request.scope.projectId, request.grantId, rel) })))),
  })
  const extensions = new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const harness = new CreativeHarnessService({ projects, ports, grants, extensions, directory: join(f.root, 'creative'), animation: {} as AnimationApi,
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  cleanups.push(() => harness.close())
  const create = async (operationId: string) => projects.createProject({ operationId, title: operationId, creationMode: 'mixed' }) as Promise<{ projectId: string; sessionId: string }>
  const owner = await create('owner-parent'), other = await create('other-parent')
  const execute = (actor: typeof owner, tool: string, input: unknown, operationId: string) => harness.business.execute(tool, input, { ...actor, operationId } satisfies CreativeToolScope)
  const grantCloud = async (actor: typeof owner) => {
    const id = `cloud-upload-${actor.projectId}`, prior = await projects.get('settings', id)
    return projects.commit(`grant-cloud:${actor.projectId}`, { enabled: true }, [{ kind: 'settings', id, projectId: actor.projectId, expectedRevision: prior?.revision ?? 0, value: { enabled: true } }], { enabled: true })
  }
  const directory = join(f.root, 'granted-originals'); await mkdir(directory)
  const original = Buffer.from('真实受管原件：项目本地导入本身不授予云端外传权限。\n', 'utf8')
  await writeFile(join(directory, 'original.txt'), original)
  const grant = await grants.grant({ operationId: 'grant-directory', projectId: owner.projectId, directory }) as { grantId: string }
  await execute(owner, 'library_import', { grantId: grant.grantId, relativePaths: ['original.txt'] }, 'owner-local-import')
  await poll(async () => (await library.batches.get('owner-local-import')).state === 'completed')
  const item = (await library.batches.get('owner-local-import')).items[0]!
  expect(item.state).toBe('succeeded'); expect(item.entryId).toBeTruthy()
  expect(requests).toEqual([]); expect(transportTargets).toEqual([])
  await f.store.workbench({ type: 'publicUploadConsent', input: { connectionId: config.connectionId!, endpointFingerprint: libraryConnectionFingerprint(config), accept: true } })
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
  return { f, projects, library, ports, verifier, owner, other, execute, grantCloud, item, original, requests, objects, transportTargets, config }
}

describe('T06 production library_upload with real signed loopback HTTP and trusted project targets', () => {
  it('refuses local-import-only authority, then uploads and verifies the exact original once after the separate same-project grant', async () => {
    const a = await fixture(), input = { entryIds: [a.item.entryId!], connectionId: a.config.connectionId!, folderId: null }
    await expect(a.execute(a.owner, 'library_upload', input, 'no-cloud-grant')).rejects.toThrow('separate project grant')
    expect(a.requests).toEqual([]); expect(await a.projects.get('operation', 'no-cloud-grant')).toBeUndefined()
    await a.grantCloud(a.owner)
    const receipt = await a.execute(a.owner, 'library_upload', input, 'authorized-upload')
    expect(receipt.phase).toBe('accepted')
    await poll(async () => (await a.library.batches.get('authorized-upload')).state === 'completed')
    const batch = await a.library.batches.get('authorized-upload')
    expect(batch.items).toEqual([expect.objectContaining({ state: 'succeeded', entryId: a.item.entryId })])
    const put = a.requests.filter(request => request.method === 'PUT')
    expect(put).toHaveLength(1); expect(put[0]).toMatchObject({ size: a.original.length, sha256: sha(a.original), signed: true })
    expect([...a.objects.values()][0]!.bytes).toEqual(a.original)
    expect([...a.objects.values()][0]!.hash).toBe(sha(a.original))
    expect(a.requests.filter(request => request.method === 'HEAD')).toHaveLength(2)
    expect(a.transportTargets.every(target => target.purpose === 'object-storage')).toBe(true)
    const stored = await a.library.sources.requireEntry(a.item.entryId!)
    expect(stored.placements.filter(placement => !placement.deletedAt).map(placement => placement.scope.kind).sort()).toEqual(['cloud', 'local'])
    const local = await a.library.sources.resolveLocal(stored.entry)
    expect('filePath' in local && await readFile(local.filePath)).toEqual(a.original)
    expect(await a.execute(a.owner, 'library_upload', input, 'authorized-upload')).toEqual(receipt)
    expect(a.requests.filter(request => request.method === 'PUT')).toHaveLength(1)
    expect(JSON.stringify(receipt)).not.toContain('synthetic-only-secret')
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'T06-authorized-original', status: 'Passed', projectId: a.owner.projectId, entryId: a.item.entryId, importBatchId: 'owner-local-import', uploadOperationId: receipt.operationId,
      originalSha256: sha(a.original), putCount: put.length, requests: a.requests, transportTargets: a.transportTargets, replayDidNotUpload: true, localOriginalRetained: true, noNetworkBeforeCloudGrant: true })
  })

  it('rejects a different cloud-authorized project before its foreign entryIds can create a batch or transmit any byte', async () => {
    const a = await fixture(); await a.grantCloud(a.other)
    const input = { entryIds: [a.item.entryId!], connectionId: a.config.connectionId!, folderId: null }
    await expect(a.execute(a.other, 'library_upload', input, 'foreign-upload')).rejects.toThrow('outside the granted project')
    expect(a.requests).toEqual([]); expect(a.transportTargets).toEqual([])
    expect(await a.projects.get('operation', 'foreign-upload')).toBeUndefined()
    await expect(a.library.batches.get('foreign-upload')).rejects.toMatchObject({ code: 'batch_missing' })
    proofs.push({ id: 'T06-foreign-array', status: 'Passed', ownerProjectId: a.owner.projectId, deniedProjectId: a.other.projectId, entryId: a.item.entryId, cloudGrantForDeniedProject: true, networkRequests: 0, uploadBatchCreated: false })
  })

  it('resolves bulk placement identities in Main and rejects foreign and mixed selections before changing any original', async () => {
    const a = await fixture(), own = await a.library.sources.requireEntry(a.item.entryId!)
    const native = own.placements.find(placement => placement.id === a.item.placementId)!
    const input = { type: 'trash_placements', placementIds: [native.id], expectedRevisions: [native.revision] }
    await expect(a.execute(a.other, 'library_mutate', input, 'foreign-trash')).rejects.toThrow('outside the granted project')
    expect((await a.library.sources.requireEntry(a.item.entryId!)).placements.find(placement => placement.id === native.id)?.deletedAt).toBeUndefined()
    const otherText = await a.execute(a.other, 'library_text', { title: 'Other owned text', content: '独立项目的原件', format: 'plain', folderId: null }, 'other-text')
    const otherEntry = await a.library.sources.requireEntry((otherText.result as { id: string }).id), otherPlacement = otherEntry.placements[0]!
    await expect(a.execute(a.owner, 'library_mutate', { ...input, placementIds: [native.id, otherPlacement.id], expectedRevisions: [native.revision, otherPlacement.revision] }, 'mixed-trash')).rejects.toThrow('outside the granted project')
    const trashed = await a.execute(a.owner, 'library_mutate', input, 'own-trash')
    expect(trashed.targets).toContainEqual(expect.objectContaining({ kind: 'library_entry', id: a.item.entryId }))
    const hidden = (await a.library.sources.requireEntry(a.item.entryId!)).placements.find(placement => placement.id === native.id)!
    expect(hidden.deletedAt).toBeTruthy()
    await a.execute(a.owner, 'library_mutate', { type: 'restore_placements', placementIds: [native.id], expectedRevisions: [hidden.revision] }, 'own-restore')
    expect((await a.library.sources.requireEntry(a.item.entryId!)).placements.find(placement => placement.id === native.id)?.deletedAt).toBeUndefined()
    expect((await a.library.sources.requireEntry(otherEntry.entry.id)).placements.find(placement => placement.id === otherPlacement.id)?.deletedAt).toBeUndefined()
    expect(a.requests).toEqual([])
    proofs.push({ id: 'T07-placement-array', status: 'Passed', entryId: a.item.entryId, placementId: native.id, foreignAndMixedDeniedBeforeMutation: true, ownTrashRestorePassed: true, networkRequests: 0 })
  })

  it('records newly created folder ownership and rejects foreign parent, destination and content publication', async () => {
    const a = await fixture()
    const created = await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Owned folder' }, 'owner-folder')
    const folderId = (created.result as { folderId: string }).folderId
    expect(created.artifacts).toContainEqual({ kind: 'library_folder', id: folderId })
    expect((await a.projects.list('link', a.owner.projectId)).some(link => link.value.objectKind === 'library_folder' && link.value.objectId === folderId && link.value.access === 'write')).toBe(true)
    const delivered = await a.verifier.collect({ sourceOperationId: created.operationId, scope: { ...a.owner, operationId: 'verify-created-folder' } })
    expect(delivered.phase).toBe('completed'); expect(delivered.artifacts).toEqual(created.artifacts)
    const folder = (await a.library.list({ scope: { kind: 'local' } })).folders.find(item => item.id === folderId)!
    await expect(a.execute(a.other, 'library_mutate', { type: 'rename_folder', folderId, expectedRevision: folder.revision, name: 'Foreign overwrite' }, 'foreign-folder-rename')).rejects.toThrow('outside the granted project')
    await expect(a.execute(a.other, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: folderId, name: 'Foreign child' }, 'foreign-folder-child')).rejects.toThrow('outside the granted project')
    await expect(a.execute(a.other, 'library_text', { title: 'Foreign destination', content: 'No write authority', format: 'plain', folderId }, 'foreign-folder-text')).rejects.toThrow('outside the granted project')
    const own = await a.library.sources.requireEntry(a.item.entryId!), placement = own.placements.find(item => item.id === a.item.placementId)!
    await expect(a.execute(a.other, 'library_mutate', { type: 'move_placements', placementIds: [placement.id], expectedRevisions: [placement.revision], folderId }, 'foreign-folder-move')).rejects.toThrow('outside the granted project')
    const otherText = await a.execute(a.other, 'library_text', { title: 'Own entry foreign target', content: 'The source is authorized; the destination is not.', format: 'plain', folderId: null }, 'other-target-source')
    const otherOriginal = await a.library.sources.requireEntry((otherText.result as { id: string }).id), otherPlacement = otherOriginal.placements[0]!
    await expect(a.execute(a.other, 'library_mutate', { type: 'move_placements', placementIds: [otherPlacement.id], expectedRevisions: [otherPlacement.revision], folderId }, 'own-entry-foreign-destination')).rejects.toThrow('outside the granted project')
    const chat = await a.execute(a.other, 'project_create_task', { kind: 'chat', title: 'Foreign-folder guard native Chat' }, 'folder-chat')
    const workspaceItemId = (chat.result as { workspaceItemId: string }).workspaceItemId
    const message = await a.execute(a.other, 'chat_text_write', { workspaceItemId, expectedRevision: 0, text: 'Actual native text remains in its own Chat.' }, 'folder-chat-text')
    await expect(a.execute(a.other, 'chat_text_to_library', { workspaceItemId, messageId: (message.result as { id: string }).id, expectedMessageRevision: 1, title: 'No foreign publication', folderId }, 'foreign-folder-chat-publication')).rejects.toThrow('outside the granted project')
    const cloud = await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'cloud', connectionId: a.config.connectionId! }, parentId: null, name: 'Owned cloud destination' }, 'owned-cloud-folder')
    await a.grantCloud(a.other)
    await expect(a.execute(a.other, 'library_upload', { entryIds: [otherOriginal.entry.id], connectionId: a.config.connectionId!, folderId: (cloud.result as { folderId: string }).folderId }, 'own-entry-foreign-cloud-folder')).rejects.toThrow('outside the granted project')
    expect(a.requests).toEqual([])
    await a.execute(a.owner, 'library_mutate', { type: 'rename_folder', folderId, expectedRevision: folder.revision, name: 'Owned rename' }, 'owned-folder-rename')
    await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: folderId, name: 'Owned child' }, 'owned-folder-child')
    expect((await a.execute(a.other, 'library_search', { scope: { kind: 'local' }, folderId, recursive: true }, 'public-read-folder')).phase).toBe('completed')
    expect(await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Owned folder' }, 'owner-folder')).toEqual(created)
    proofs.push({ id: 'T07-folder-ownership', status: 'Passed', folderId, ownRenameAndChild: true, foreignRenameParentPublicationAndMoveDenied: true, globalLibraryReadPreserved: true, createReplayRetainsIdentity: true })
  })

  it('checks the complete move/delete subtree including trashed foreign entries and unowned child folders', async () => {
    const a = await fixture()
    const create = async (name: string, parentId: string | null = null) => (await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId, name }, name)).result as { folderId: string }
    const root = await create('closed-root'), destination = await create('closed-destination')
    const child = await create('closed-child', root.folderId)
    const foreign = await a.execute(a.other, 'library_text', { title: 'Foreign original in mixed folder', content: 'must survive folder operations', format: 'plain', folderId: null }, 'foreign-mixed-text')
    const stored = await a.library.sources.requireEntry((foreign.result as { id: string }).id), placement = stored.placements[0]!
    await a.library.mutate({ operationId: 'human-move-foreign', type: 'move_placements', placementIds: [placement.id], expectedRevisions: [placement.revision], folderId: child.folderId })
    const moved = (await a.library.sources.requireEntry(stored.entry.id)).placements[0]!
    await a.library.mutate({ operationId: 'human-trash-foreign', type: 'trash_placements', placementIds: [moved.id], expectedRevisions: [moved.revision] })
    const folder = (await a.library.list({ scope: { kind: 'local' } })).folders.find(item => item.id === root.folderId)!
    await expect(a.execute(a.owner, 'library_mutate', { type: 'move_folder', folderId: folder.id, expectedRevision: folder.revision, parentId: destination.folderId, position: 0 }, 'mixed-folder-move')).rejects.toThrow('outside the granted project')
    const impact = await a.library.folderImpact(folder.id)
    await expect(a.execute(a.owner, 'library_mutate', { type: 'delete_folder', folderId: folder.id, expectedRevision: folder.revision, mode: 'trash_contents', confirmedPlacementCount: impact.placementCount, expectedImpactFingerprint: impact.fingerprint }, 'mixed-folder-delete')).rejects.toThrow('outside the granted project')
    const still = (await a.library.sources.requireEntry(stored.entry.id)).placements[0]!
    expect(still.folderId).toBe(child.folderId); expect(still.deletedAt).toBeTruthy()
    const unowned = await a.library.mutate({ operationId: 'human-unowned-child', type: 'create_folder', scope: { kind: 'local' }, parentId: destination.folderId, name: 'Native user folder' })
    const destinationFolder = (await a.library.list({ scope: { kind: 'local' } })).folders.find(item => item.id === destination.folderId)!
    await expect(a.execute(a.owner, 'library_mutate', { type: 'move_folder', folderId: destinationFolder.id, expectedRevision: destinationFolder.revision, parentId: null, position: 0 }, 'unowned-subtree-move')).rejects.toThrow('outside the granted project')
    const clean = await create('clean-owned-root'), cleanChild = await create('clean-owned-child', clean.folderId)
    const ownText = await a.execute(a.owner, 'library_text', { title: 'Owned closed subtree', content: 'real original', format: 'plain', folderId: cleanChild.folderId }, 'clean-owned-original')
    const cleanFolder = (await a.library.list({ scope: { kind: 'local' } })).folders.find(item => item.id === clean.folderId)!
    await a.execute(a.owner, 'library_mutate', { type: 'move_folder', folderId: clean.folderId, expectedRevision: cleanFolder.revision, parentId: destination.folderId, position: 1 }, 'clean-owned-move')
    const cleanImpact = await a.library.folderImpact(clean.folderId)
    await a.execute(a.owner, 'library_mutate', { type: 'delete_folder', folderId: clean.folderId, expectedRevision: cleanImpact.revision, mode: 'move_to_root', confirmedPlacementCount: cleanImpact.placementCount, expectedImpactFingerprint: cleanImpact.fingerprint }, 'clean-owned-delete')
    expect((await a.library.sources.requireEntry((ownText.result as { id: string }).id)).placements[0]!.folderId).toBeNull()
    proofs.push({ id: 'T07-folder-closure', status: 'Passed', folderId: root.folderId, descendantId: child.folderId, foreignEntryId: stored.entry.id, trashedForeignEntryRetained: true, moveDeleteDenied: true, unownedDescendantDenied: unowned.folderId, ownedClosedSubtreeMoveDeletePassed: true })
  })

  it('authorizes sibling reordering without blocking independent project root creation', async () => {
    const a = await fixture()
    const first = await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'First own root' }, 'sibling-own-first')
    const second = await a.execute(a.other, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Other project root' }, 'sibling-other-root')
    const third = await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Last own root' }, 'sibling-own-last')
    const folderId = (third.result as { folderId: string }).folderId, otherId = (second.result as { folderId: string }).folderId
    const before = (await a.library.list({ scope: { kind: 'local' } })).folders
    await expect(a.execute(a.owner, 'library_mutate', { type: 'move_folder', folderId, expectedRevision: before.find(item => item.id === folderId)!.revision, parentId: null, position: 0 }, 'foreign-sibling-reorder')).rejects.toThrow('outside the granted project')
    const after = (await a.library.list({ scope: { kind: 'local' } })).folders
    expect(after.find(item => item.id === otherId)).toEqual(before.find(item => item.id === otherId))
    const impact = await a.library.folderImpact(folderId)
    await a.execute(a.owner, 'library_mutate', { type: 'delete_folder', folderId, expectedRevision: before.find(item => item.id === folderId)!.revision, mode: 'empty_only', confirmedPlacementCount: impact.placementCount, expectedImpactFingerprint: impact.fingerprint }, 'own-last-folder-delete')
    expect((await a.library.list({ scope: { kind: 'local' } })).folders.map(item => item.id)).toEqual([(first.result as { folderId: string }).folderId, otherId])
    proofs.push({ id: 'T07-folder-sibling-cas', status: 'Passed', independentProjectRootCreation: true, unauthorizedSiblingRevisionPreserved: true, harmlessOwnedDeletePassed: true })
  })

  it('rechecks authority inside the native catalog mutation after a human adds foreign content between admission and execution', async () => {
    const a = await fixture()
    const source = await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Race source' }, 'race-source')
    const destination = await a.execute(a.owner, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Race destination' }, 'race-destination')
    const folderId = (source.result as { folderId: string }).folderId, destinationId = (destination.result as { folderId: string }).folderId
    const foreign = await a.execute(a.other, 'library_text', { title: 'Human adds this later', content: 'foreign bytes', format: 'plain', folderId: null }, 'race-foreign-text')
    const stored = await a.library.sources.requireEntry((foreign.result as { id: string }).id), placement = stored.placements[0]!
    const folder = (await a.library.list({ scope: { kind: 'local' } })).folders.find(item => item.id === folderId)!
    const resolve = a.ports.resolveBusinessToolTargets!; let injected = false, resolutionCount = 0
    a.ports.resolveBusinessToolTargets = async (tool, input, scope) => {
      const refs = await resolve(tool, input, scope)
      if (scope.operationId === 'race-move-folder') {
        resolutionCount++
        if (!injected) { injected = true; await a.library.mutate({ operationId: 'human-after-agent-admission', type: 'move_placements', placementIds: [placement.id], expectedRevisions: [placement.revision], folderId }) }
      }
      return refs
    }
    await expect(a.execute(a.owner, 'library_mutate', { type: 'move_folder', folderId, expectedRevision: folder.revision, parentId: destinationId, position: 0 }, 'race-move-folder')).rejects.toThrow('outside the granted project')
    expect(resolutionCount).toBe(2)
    expect((await a.library.list({ scope: { kind: 'local' } })).folders.find(item => item.id === folderId)!.parentId).toBeNull()
    expect((await a.library.sources.requireEntry(stored.entry.id)).placements[0]!.folderId).toBe(folderId)
    proofs.push({ id: 'T07-folder-native-queue-guard', status: 'Passed', folderId, resolutionCount, humanEditRetained: true, agentMutationNotExecuted: true, noSupplierRequests: true })
  })
})
