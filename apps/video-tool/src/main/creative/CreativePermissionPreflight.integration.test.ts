import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import { freezeDirectorRender } from '../workbench/director/DirectorSnapshots'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createCreativeInputContext } from './CreativeInputContext'
import { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { AgentModelGateway } from './runtime/AgentModelGateway'
import { HarnessScheduler } from './runtime/HarnessScheduler'
import type { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/permission-preflight')
const boundary = 'Real Main Harness, production business ports, loopback gateway, SQLite, native Director scene/output publication and local managed PNG. Main input admission and runtime invocation are controlled fixtures. No autonomous model, real rendering, provider, cloud, Electron UI or physical IME execution.'
async function proof(name: string, value: unknown) { await mkdir(output, { recursive: true }); await writeFile(join(output, name), JSON.stringify({ status: 'Passed', boundary, value }, null, 2)) }

async function fixture() {
  const parent = resolve('../../tmp/creative-runtime/permission-preflight'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'profile-'))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => store.close())
  const data = new VideoToolDataStore(join(root, 'data.json')); await data.read()
  const projects = new CreativeProjectService(store, data)
  const project = await projects.createProject({ operationId: 'permission-project', title: 'Permission preflight boundary', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const created = { projectId: project.projectId, sessionId: project.sessionId }
  const session = await projects.session(created.sessionId)
  const runtimeSessionId = 'permission-runtime-session', messageId = 'permission-runtime-message'
  await projects.commit('permission-runtime-mapping', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId } }], null)
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('External runtime, model, media, cloud and native dialogs are not permitted by this fixture.') })
  const library = new WorkbenchLibraryService({ dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined,
    listCloudConnections: async () => [], listControlledArtifacts: async () => [], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden },
  }); cleanup.push(() => library.dispose())
  const director = new DirectorSceneService(store, () => {})
  const scene = await director.create({ operationId: 'permission-director-create', title: 'Unselected published Director original' })
  const exportId = 'permission-director-output'
  const snapshot = freezeDirectorRender(scene, { operationId: exportId, sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
  const originalFile = join(root, 'native-director-output.png')
  await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 3, background: '#617a95' } }).png().toFile(originalFile)
  const content = await library.managed.importFile(originalFile)
  // Publish through the native output transaction. A visible Library entry is
  // deliberately not an implicit creative-project write grant.
  const entry = await store.workbench({ type: 'publishDirectorOutput', input: { exportId, contentId: content.content.id, snapshot } })
  const stored = await library.sources.requireEntry(entry.id), placement = stored.placements.find(item => item.scope.kind === 'local')!
  const selection = { entryId: entry.id, placementId: placement.id, expectedEntryRevision: entry.revision, expectedPlacementRevision: placement.revision }
  const workflows = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const chatText = new ChatTextService({ store, chatExists: async id => (await data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const inputContext = createCreativeInputContext({ projects, library, workflows, chatText, animation: {} as AnimationApi, storyboard: forbidden, director: id => director.get(id) })
  const core = { readVideoToolData: () => data.readStrict(), getVideoToolDataStore: () => data, getWorkbenchLibraryService: () => library, getDirectorRuntime: () => ({ scenes: director }) } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => workflows } as unknown as MainWorkflowRuntime, projects, chatText })
  const service = new CreativeHarnessService({ projects, ports, directory: join(root, 'creative'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(root, 'extensions'), credentials: { get: forbidden, set: forbidden, delete: forbidden } }),
    inputReferences: inputContext.list, runtimeExecutable: forbidden, runtimeCheck: forbidden, resolveModel: forbidden,
  }); cleanup.push(() => service.close())
  const scheduler = new HarnessScheduler({ projectId: created.projectId, runtime: {} as OpenCodeRuntimeAdapter, verifyDelivery: async () => false, store: {
    load: async () => undefined,
    save: async (state, expectedRevision) => { await projects.commit(`permission-scheduler-${state.revision}`, state, [{ kind: 'settings', id: 'permission-scheduler', projectId: created.projectId, expectedRevision, value: state }], null) },
  } })
  const context = { runtime: {} as OpenCodeRuntimeAdapter, scheduler, extensionFingerprint: '' }
  type LocalContext = typeof context
  const main = service as unknown as { execute(projectId: string, context: LocalContext, input: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
  const errors: unknown[] = []
  const definitions = service.nativeCatalog().filter(tool => ['library_prepare_asset', 'library_preview', 'director_edit'].includes(tool.name)).map(tool => ({ name: tool.name, description: tool.description, parameters: tool.inputSchema }))
  const gateway = new AgentModelGateway({ binding: { providerId: 'local-no-model', modelId: 'unrun', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 8000 }, transport: forbidden,
    tools: { definitions, execute: async (input, signal) => { try { return await main.execute(created.projectId, context, input, signal) } catch (error) { errors.push(error); throw error } } },
  }); cleanup.push(() => gateway.close())
  await gateway.start(); gateway.registerSession(runtimeSessionId)
  const operationId = (callId: string) => `tool-${createHash('sha256').update(`${created.projectId}:${runtimeSessionId}:${messageId}:${callId}`).digest('hex')}`
  const post = async (toolName: string, args: unknown, callId: string) => {
    const response = await fetch(`${gateway.connection.origin}/tools/execute`, { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: runtimeSessionId, messageId, callId, toolName, args }) })
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }
  const selectOriginal = async () => {
    const reference = (await inputContext.list(created.projectId)).find(item => item.kind === 'library_entry' && item.id === entry.id)!
    expect(reference).toMatchObject({ id: selection.entryId, revision: selection.expectedEntryRevision, placementId: selection.placementId, placementRevision: selection.expectedPlacementRevision })
    // Controlled Main input admission, not a forged tool argument or UI claim.
    await projects.commit('permission-admit-selected-original', {}, [{ kind: 'operation', id: 'permission-active-input', projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: 'permission-current-input', context: [reference] } }], null)
  }
  return { store, data, projects, created, library, director, scene, entry, stored, selection, exportId, ports, service, forbidden, errors, operationId, post, selectOriginal }
}

describe('Main pre-execution permission refusals and post-execution uncertainty', () => {
  it('returns field-level permission diagnostics for an ungranted published Library original, without native preparation, journal admission or unknown gate', async () => {
    const f = await fixture(), prepare = vi.spyOn(f.library, 'prepareAsset'), journal = vi.spyOn(f.service.journal, 'run')
    const callId = 'ungranted-director-library', id = f.operationId(callId)
    const refused = await f.post('library_prepare_asset', f.selection, callId)
    expect(refused).toMatchObject({ status: 400, body: { code: 'creative_object_not_granted', effect: 'none', recovery: 'after_correction', diagnostics: [{ code: 'creative_object_not_granted', category: 'permission', path: '$.entryId', operationId: id,
      targetRef: { kind: 'library_entry', id: f.entry.id, revision: f.entry.revision, parentId: f.selection.placementId }, effect: 'none', recovery: 'after_user_decision', messageZh: expect.any(String), messageEn: 'Object is outside the granted project: library_entry' }] } })
    expect(f.errors.at(-1)).toBeInstanceOf(KnownToolRejectionError)
    expect(f.errors.at(-1)).toMatchObject({ outcome: 'not_executed' })
    expect(await f.post('library_prepare_asset', f.selection, callId)).toEqual(refused)
    expect(prepare).not.toHaveBeenCalled(); expect(journal).not.toHaveBeenCalled()
    const rejected = await f.projects.get('operation', id)
    expect(rejected).toMatchObject({ projectId: f.created.projectId, value: { scope: { ...f.created, operationId: id }, tool: 'library_prepare_asset', phase: 'rejected', rejectionCode: 'creative_object_not_granted', outcome: 'not_executed', diagnostics: refused.body.diagnostics } })
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect((await f.data.readStrict()).assetCache.items).toEqual([])
    expect(await f.library.sources.requireEntry(f.entry.id)).toEqual(f.stored)
    // Exact native reads remain available, but reading does not grant prepare.
    const reread = await f.post('library_preview', { entryId: f.entry.id, placementId: f.selection.placementId }, 'read-same-original')
    expect(reread).toMatchObject({ status: 200, body: { state: 'completed', operationId: f.operationId('read-same-original') } })
    expect(await f.post('library_prepare_asset', f.selection, 'still-ungranted-after-read')).toMatchObject({ status: 400, body: { code: 'creative_object_not_granted', effect: 'none' } })
    expect(await f.projects.get('operation', f.operationId('still-ungranted-after-read'))).toMatchObject({ value: { tool: 'library_prepare_asset', phase: 'rejected', rejectionCode: 'creative_object_not_granted', outcome: 'not_executed' } })
    expect(await f.projects.get('operation', id)).toEqual(rejected)
    expect(prepare).not.toHaveBeenCalled(); expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(f.forbidden).not.toHaveBeenCalled()
    await proof('ungranted-director-library.json', { operationId: id, original: f.selection, refusal: refused, rejected, exactReplay: true, nativeReadStatus: reread.status, noPrepare: true, noBusinessJournalAdmission: true, noUnknownGate: true })
  })

  it('retains the real target without inventing a field path for an ungranted Director edit', async () => {
    const f = await fixture(), edit = vi.spyOn(f.ports, 'editDirectorScene'), journal = vi.spyOn(f.service.journal, 'run')
    const callId = 'ungranted-native-scene', id = f.operationId(callId)
    const refused = await f.post('director_edit', { sceneId: f.scene.id, expectedRevision: f.scene.revision, edits: [{ type: 'delete_object', objectId: f.scene.content.objects[0]!.id }] }, callId)
    expect(refused).toMatchObject({ status: 400, body: { code: 'creative_object_not_granted', effect: 'none', diagnostics: [{ category: 'permission', targetRef: { kind: 'director_scene', id: f.scene.id, revision: f.scene.revision }, operationId: id, effect: 'none', recovery: 'after_user_decision' }] } })
    expect((refused.body.diagnostics as Record<string, unknown>[])[0]).not.toHaveProperty('path')
    expect(edit).not.toHaveBeenCalled(); expect(journal).not.toHaveBeenCalled()
    const rejected = await f.projects.get('operation', id)
    expect(rejected).toMatchObject({ projectId: f.created.projectId, value: { scope: { ...f.created, operationId: id }, tool: 'director_edit', phase: 'rejected', rejectionCode: 'creative_object_not_granted', outcome: 'not_executed', diagnostics: refused.body.diagnostics } })
    expect(await f.post('director_edit', { sceneId: f.scene.id, expectedRevision: f.scene.revision, edits: [{ type: 'delete_object', objectId: f.scene.content.objects[0]!.id }] }, callId)).toEqual(refused)
    expect(await f.projects.get('operation', id)).toEqual(rejected); expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(await f.director.get(f.scene.id)).toEqual(f.scene); expect(f.forbidden).not.toHaveBeenCalled()
    await proof('ungranted-native-target.json', { operationId: id, refusal: refused, rejected, exactReplay: true, noNativeEdit: true, noBusinessJournalAdmission: true, noUnknownGate: true, sameSceneRevision: f.scene.revision })
  })

  it('keeps the same error text unknown after authorized native preparation, retaining the original journal and gate without replay', async () => {
    const f = await fixture(); await f.selectOriginal()
    const prepare = vi.spyOn(f.library, 'prepareAsset'), originalPrepare = f.ports.prepareWorkbenchLibraryAsset!
    const port = vi.spyOn(f.ports as { prepareWorkbenchLibraryAsset: typeof originalPrepare }, 'prepareWorkbenchLibraryAsset').mockImplementation(async (input: Parameters<typeof originalPrepare>[0]) => {
      await originalPrepare(input)
      throw new Error('Object is outside the granted project: library_entry')
    })
    const callId = 'authorized-prepare-lost-receipt', id = f.operationId(callId)
    const unknown = await f.post('library_prepare_asset', f.selection, callId)
    expect(unknown).toMatchObject({ status: 400, body: { code: 'tool_outcome_unknown', effect: 'unknown', recovery: 'inspect_original' } })
    expect(f.errors.at(-1)).toBeInstanceOf(Error); expect(f.errors.at(-1)).not.toBeInstanceOf(KnownToolRejectionError)
    expect(f.errors.at(-1)).toMatchObject({ message: 'Object is outside the granted project: library_entry' })
    const original = (await f.projects.get('operation', id))!
    expect(original.value).toMatchObject({ tool: 'library_prepare_asset', scope: { ...f.created, operationId: id }, args: f.selection, phase: 'reconciliation_required' })
    expect(original.value.rejectionCode).toBeUndefined(); expect(original.value.outcome).toBeUndefined()
    const assets = (await f.data.readStrict()).assetCache.items
    expect(assets).toHaveLength(1); expect(assets[0]).toMatchObject({ directorExportId: f.exportId, librarySelection: { entryId: f.entry.id, placementId: f.selection.placementId } })
    const gates = await f.service.gates.list(f.created.projectId)
    expect(gates).toHaveLength(1); expect(gates[0]!.value).toMatchObject({ active: true, level: 'session', targetId: f.created.sessionId, unknownEffects: [{ operationId: id, tool: 'library_prepare_asset', reason: 'response_lost' }] })
    expect(await f.post('library_prepare_asset', f.selection, callId)).toEqual(unknown)
    const noReplay = vi.fn(async (): Promise<never> => { throw new Error('The original unknown operation must never execute again.') })
    await expect(f.service.journal.run({ operationId: id, fingerprint: original.value.fingerprint as string, tool: 'library_prepare_asset', scope: { ...f.created, operationId: id } as CreativeToolScope }, noReplay)).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
    expect(noReplay).not.toHaveBeenCalled()
    const blockedNewId = 'forbidden-replacement-operation'
    expect(await f.post('library_prepare_asset', f.selection, blockedNewId)).toMatchObject({ status: 400, body: { code: 'creative_effect_reconciliation_required', effect: 'none', diagnostics: [{ recovery: 'inspect_original', effect: 'none' }] } })
    const blocked = await f.projects.get('operation', f.operationId(blockedNewId))
    expect(blocked).toMatchObject({ value: { scope: { ...f.created, operationId: f.operationId(blockedNewId) }, tool: 'library_prepare_asset', phase: 'rejected', rejectionCode: 'creative_effect_reconciliation_required', outcome: 'not_executed' } })
    expect(await f.post('library_prepare_asset', f.selection, blockedNewId)).toMatchObject({ status: 400, body: { code: 'creative_effect_reconciliation_required', effect: 'none' } })
    expect(await f.projects.get('operation', f.operationId(blockedNewId))).toEqual(blocked)
    expect(await f.post('library_preview', { entryId: f.entry.id, placementId: f.selection.placementId }, 'inspect-existing-after-unknown')).toMatchObject({ status: 200, body: { state: 'completed', operationId: f.operationId('inspect-existing-after-unknown') } })
    expect(port).toHaveBeenCalledTimes(1); expect(prepare).toHaveBeenCalledTimes(1)
    expect(await f.projects.get('operation', id)).toEqual(original); expect(await f.service.gates.list(f.created.projectId)).toEqual(gates)
    expect((await f.data.readStrict()).assetCache.items).toEqual(assets); expect(f.forbidden).not.toHaveBeenCalled()
    await proof('authorized-prepare-unknown.json', { operationId: id, original: f.selection, response: unknown, originalJournal: original, gates, blocked, nativePrepareCount: prepare.mock.calls.length, nativeAssetId: assets[0]!.id, exactReplay: true, newOperationBlocked: true, readonlyInspectionAllowed: true })
  })
})
