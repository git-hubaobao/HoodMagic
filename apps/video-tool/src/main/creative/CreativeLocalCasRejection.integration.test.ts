import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationDocument } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { AnimationService } from '../animation/AnimationService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { deserializeGenerationStorageError, serializeGenerationStorageError } from '../features/generation/sqlite/SqliteGenerationWorkerProtocol'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { StoryboardDocumentService } from '../workbench/storyboard/StoryboardDocumentService'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import type { StoryboardDocument } from '../../shared/workbench/storyboardContracts'
import type { DirectorScene } from '../../shared/workbench/director'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeExtensions } from './CreativeExtensions'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { HarnessScheduler } from './runtime/HarnessScheduler'
import type { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { schemaForNativeResult } from './tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from './tools/CreativeDomainToolContract'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const forbidden = async (): Promise<never> => { throw new Error('This local CAS regression must not invoke runtime, media, frames or external services.') }

async function setup(workerProtocol = true) {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime/local-cas'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  // Exercise the exact production error serializer/deserializer while keeping this suite pure Node.
  const store: WorkbenchStorePort = { workbench: async request => {
    try { return await repository.workbench(request) }
    catch (error) { throw workerProtocol ? deserializeGenerationStorageError(serializeGenerationStorageError(error)) : error }
  } }
  const data = new VideoToolDataStore(path.join(root, 'data.json')); await data.read()
  const projects = new CreativeProjectService(store, data)
  const created = await projects.createProject({ operationId: 'create-parent', title: 'Authoritative CAS', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const task = await projects.createTask({ operationId: 'create-chat', projectId: created.projectId, kind: 'chat', title: 'Native text' }) as { workspaceItemId: string }
  const session = await projects.session(created.sessionId)
  await projects.commit('runtime-mapping', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId: 'runtime-primary' } }], null)
  let animationChanged: (() => void) | undefined, chatChanged: (() => void) | undefined
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, directory: path.join(root, 'animation'), assets: { read: forbidden, import: forbidden, publish: forbidden, exportFile: forbidden }, createFrames: forbidden, changed: () => animationChanged?.() })
  cleanup.push(() => animation.dispose())
  const chat = new ChatTextService({ store, chatExists: async id => (await data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id), changed: () => chatChanged?.() })
  const storyboard = new StoryboardDocumentService(store, () => {}), director = new DirectorSceneService(store, () => {})
  // Authorization may read any target as a candidate workflow. Use the native
  // read contract: this Chat-only profile has no Canvas owner or graph alias,
  // and getWorkflow can only return an actually persisted native Canvas graph.
  expect((await data.read()).workspaceItems.filter(item => item.kind === 'canvas')).toEqual([])
  const workflows = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const ports = createProductionBusinessPorts({ projects, chatText: chat, core: { readVideoToolData: () => data.read(), getStoryboardRuntime: () => ({ api: { createStoryboardBook: storyboard.create, getStoryboardBook: storyboard.get, applyStoryboardCommand: storyboard.apply } }), getDirectorRuntime: () => ({ scenes: director, api: { createDirectorScene: director.create.bind(director), getDirectorScene: director.get.bind(director), saveDirectorScene: director.save.bind(director) } }) } as never, workflows: { getWorkflowRepository: () => workflows } as never })
  const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), animation, ports, extensions: { close: async () => {} } as unknown as CreativeExtensions, resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden })
  cleanup.push(() => service.close())
  const scheduler = new HarnessScheduler({ projectId: created.projectId, runtime: {} as OpenCodeRuntimeAdapter, verifyDelivery: async () => false, store: {
    load: async () => undefined,
    save: async (snapshot, expectedRevision) => { await projects.commit(`scheduler-${snapshot.revision}`, snapshot, [{ kind: 'settings', id: 'cas-scheduler', projectId: created.projectId, expectedRevision, value: snapshot }], null) },
  } })
  type LocalContext = { runtime: OpenCodeRuntimeAdapter; scheduler: HarnessScheduler; extensionFingerprint: string }
  const context: LocalContext = { runtime: {} as OpenCodeRuntimeAdapter, scheduler, extensionFingerprint: '' }
  const invoke = service as unknown as { execute(projectId: string, context: LocalContext, input: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
  const operationId = (id: string) => `tool-${createHash('sha256').update(`${created.projectId}:runtime-primary:message:${id}`).digest('hex')}`
  const call = async (toolName: string, args: Record<string, unknown>, id: string) => {
    const receipt = await invoke.execute(created.projectId, context, { sessionId: 'runtime-primary', messageId: 'message', callId: id, toolName, args }, new AbortController().signal)
    const schema = schemaForNativeResult(toolName); if(schema) validateNativeDomainSchema(schema,receipt.result)
    return receipt
  }
  const create = async () => (await call('animation_create', { title: 'Original', template: 'title' }, 'animation-create')).result as AnimationDocument
  return { projects, service, animation, chat, storyboard, director, ports, scheduler, created, workspaceItemId: task.workspaceItemId, call, create, operationId, notifications: { animation(fn: () => void) { animationChanged = fn }, chat(fn: () => void) { chatChanged = fn } } }
}

describe('authoritative local CAS refusals in the production Harness journal', () => {
  it('writes formal Storyboard content, rejects malformed input without mutation or an unknown gate, and retains manual continuation', async () => {
    const f = await setup(), original = (await f.call('storyboard_create', { title: 'Formal native book' }, 'storyboard-create')).result as StoryboardDocument
    const column = original.columns.find(item => item.kind === 'text')!, cell = original.cells.find(item => item.columnId === column.columnId)!
    const value = { kind: 'text' as const, text: 'Native Agent text' }
    await f.call('storyboard_apply', { bookId: original.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value } }, 'storyboard-write')
    const written = await f.storyboard.get(original.book.bookId), current = written.cells.find(item => item.cellId === cell.cellId)!
    expect(current.value).toEqual(value)
    await expect(f.call('storyboard_apply', { bookId: original.book.bookId, guard: {}, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'No revision' } } }, 'storyboard-invalid')).rejects.toBeInstanceOf(KnownToolRejectionError)
    expect(await f.storyboard.get(original.book.bookId)).toEqual(written)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await f.storyboard.apply({ commandId: 'storyboard-human', clientId: 'native-human-editor', bookId: original.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: current.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'Human continuation' } } })
    const human = await f.storyboard.get(original.book.bookId)
    expect(human.cells.find(item => item.cellId === cell.cellId)?.value).toEqual({ kind: 'text', text: 'Human continuation' })
    await expect(f.call('storyboard_apply', { bookId: original.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: current.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value } }, 'storyboard-stale')).rejects.toBeInstanceOf(KnownToolRejectionError)
    expect(await f.storyboard.get(original.book.bookId)).toEqual(human)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
  })

  it('rejects Director pure semantic edits after native read without creating a reconciliation gate', async () => {
    const f = await setup(), scene = (await f.call('director_create', { title: 'Human source' }, 'director-create')).result as DirectorScene
    await expect(f.call('director_edit', { sceneId: scene.id, expectedRevision: scene.revision, edits: [{ type: 'delete_object', objectId: 'missing-object' }] }, 'director-missing')).rejects.toBeInstanceOf(KnownToolRejectionError)
    expect(await f.director.get(scene.id)).toEqual(scene)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(await f.projects.get('operation', f.operationId('director-missing'))).toMatchObject({ value: { phase: 'rejected', outcome: 'not_executed' } })
  })
  for (const workerProtocol of [false, true]) it(`rejects stale animation saves and exact replay, then permits a new read/merge operation (${workerProtocol ? 'worker protocol' : 'in-process SQLite'})`, async () => {
    const f = await setup(workerProtocol), original = await f.create()
    const human = await f.animation.save({ operationId: 'human-animation', animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Human edit' } })
    const args = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Stale Agent' } }
    const refusal = await f.call('animation_save', args, 'stale-animation').catch(error => error)
    expect.soft((await f.projects.get('operation', f.operationId('stale-animation')))!.value).toMatchObject({ phase: 'rejected', rejectionCode: 'animation_revision_conflict', outcome: 'not_executed' })
    expect.soft(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(refusal).toBeInstanceOf(KnownToolRejectionError)
    // The durable journal must replay its deterministic rejection without invoking the service.
    const scope: CreativeToolScope = { ...f.created, operationId: f.operationId('stale-animation') }
    const record = (await f.projects.get('operation', scope.operationId))!
    await expect(f.service.journal.run({ operationId: scope.operationId, fingerprint: record.value.fingerprint as string, tool: 'animation_save', scope }, forbidden)).rejects.toMatchObject({ code: 'animation_revision_conflict', outcome: 'not_executed' })
    const reread = (await f.call('animation_get', { animationId: original.id }, 'reread-animation')).result as AnimationDocument
    expect(reread).toEqual(human)
    const merged = (await f.call('animation_save', { animationId: reread.id, expectedRevision: reread.revision, content: { ...reread.content, title: `${reread.content.title} + Agent merge` } }, 'merge-animation')).result as AnimationDocument
    expect(merged).toMatchObject({ revision: 3, content: { title: 'Human edit + Agent merge' } })
    expect((await f.animation.versions(original.id)).map(version => version.revision)).toEqual([3, 2, 1])
  })

  it('releases a reserved render budget after a stale authoritative render refusal', async () => {
    const f = await setup(), original = await f.create()
    await f.animation.save({ operationId: 'human-before-render', animationId: original.id, expectedRevision: 1, content: { ...original.content, title: 'Human render version' } })
    const refusal = await f.call('animation_render', { animationId: original.id, expectedRevision: 1, format: 'mp4' }, 'stale-render').catch(error => error)
    expect.soft(f.scheduler.snapshot().budgets.render).toMatchObject({ reservations: [], completed: [] })
    expect(refusal).toBeInstanceOf(KnownToolRejectionError)
    expect(await f.animation.renders(original.id)).toEqual([])
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await f.scheduler.reserve('render', 'explicit-new-render')
    expect(f.scheduler.snapshot().budgets.render.reservations).toEqual(['explicit-new-render'])
  })

  it('rejects native Chat stale saves through production ports and journal, preserving human text for a new merge', async () => {
    const f = await setup()
    const first = await f.chat.write({ operationId: 'initial-chat', workspaceItemId: f.workspaceItemId, expectedRevision: 0, role: 'assistant', text: 'Initial' })
    await f.chat.write({ operationId: 'human-chat', workspaceItemId: f.workspaceItemId, messageId: first.id, expectedRevision: 1, role: 'assistant', text: 'Human text' })
    const args = { workspaceItemId: f.workspaceItemId, messageId: first.id, expectedRevision: 1, text: 'Stale Agent' }
    const refusal = await f.call('chat_text_write', args, 'stale-chat').catch(error => error)
    expect.soft((await f.projects.get('operation', f.operationId('stale-chat')))!.value).toMatchObject({ phase: 'rejected', rejectionCode: 'chat_text_revision_conflict' })
    expect.soft(await f.service.gates.list(f.created.projectId)).toEqual([])
    expect(refusal).toBeInstanceOf(KnownToolRejectionError)
    const rejected = (await f.projects.get('operation', f.operationId('stale-chat')))!
    await expect(f.service.journal.run({ operationId: rejected.id, fingerprint: rejected.value.fingerprint as string, tool: 'chat_text_write', scope: { ...f.created, operationId: rejected.id } }, forbidden)).rejects.toMatchObject({ code: 'chat_text_revision_conflict', outcome: 'not_executed' })
    const reread = (await f.call('chat_text_read', { workspaceItemId: f.workspaceItemId, messageId: first.id }, 'reread-chat')).result as { revision: number; text: string }
    expect(reread).toMatchObject({ revision: 2, text: 'Human text' })
    const merged = await f.call('chat_text_write', { ...args, expectedRevision: reread.revision, text: `${reread.text} + Agent merge` }, 'merge-chat')
    expect(merged.result).toMatchObject({ revision: 3, text: 'Human text + Agent merge' })
  })

  for (const kind of ['animation', 'chat'] as const) it(`keeps a successful ${kind} write with a lost Harness receipt unknown and never reissues it`, async () => {
    const f = await setup(), original = kind === 'animation' ? await f.create() : undefined
    const commit = f.projects.commit.bind(f.projects), id = `${kind}-lost-receipt`, expected = f.operationId(id)
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => { if (args[0] === `${expected}:receipt`) throw new Error('fixture receipt lost after successful native persistence'); return commit(...args) })
    const action = kind === 'animation' ? vi.spyOn(f.animation, 'save') : vi.spyOn(f.ports, 'writeChatText')
    const args = kind === 'animation' ? { animationId: original!.id, expectedRevision: 1, content: { ...original!.content, title: 'Durably saved' } } : { workspaceItemId: f.workspaceItemId, expectedRevision: 0, text: 'Durably saved' }
    const tool = kind === 'animation' ? 'animation_save' : 'chat_text_write'
    await expect(f.call(tool, args, id)).rejects.toThrow('receipt lost')
    expect((await f.projects.get('operation', expected))!.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).toHaveLength(1)
    await expect(f.call(tool, args, id)).rejects.toThrow('receipt lost')
    expect(action).toHaveBeenCalledTimes(1)
    const unknown = (await f.projects.get('operation', expected))!
    await expect(f.service.journal.run({ operationId: expected, fingerprint: unknown.value.fingerprint as string, tool, scope: { ...f.created, operationId: expected } }, forbidden)).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
    if (original) expect(await f.animation.get(original.id)).toMatchObject({ revision: 2, content: { title: 'Durably saved' } })
    else expect((await f.chat.messages({ workspaceItemId: f.workspaceItemId })).items).toMatchObject([{ revision: 1, text: 'Durably saved' }])
  })

  it('keeps an animation publication with a later authoritative link CAS failure unknown', async () => {
    const f = await setup(), commit = f.projects.commit.bind(f.projects), create = vi.spyOn(f.animation, 'create')
    let injections = 0
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      const links = args[2].filter(mutation => mutation.kind === 'link' && mutation.value.objectKind === 'animation' && mutation.projectId === f.created.projectId)
      if (links.length) {
        expect(links).toHaveLength(1)
        expect(links[0]!.expectedRevision).toBe(0)
        injections += 1
        return commit(args[0], args[1], args[2].map(mutation => mutation === links[0] ? { ...mutation, expectedRevision: 1 } : mutation), args[3], args[4])
      }
      return commit(...args)
    })
    await expect(f.call('animation_create', { title: 'Published before link CAS', template: 'title' }, 'late-link')).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(injections).toBe(1)
    const unknown = (await f.projects.get('operation', f.operationId('late-link')))!
    expect(unknown.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).toHaveLength(1)
    expect(await f.animation.list()).toMatchObject([{ content: { title: 'Published before link CAS' }, revision: 1 }])
    await expect(f.call('animation_create', { title: 'Published before link CAS', template: 'title' }, 'late-link')).rejects.toMatchObject({ code: 'revision_conflict' })
    await expect(f.service.journal.run({ operationId: unknown.id, fingerprint: unknown.value.fingerprint as string, tool: 'animation_create', scope: { ...f.created, operationId: unknown.id } }, forbidden)).rejects.toThrow('operation_outcome_requires_reconciliation_no_resubmission')
    expect(injections).toBe(1)
    expect(create).toHaveBeenCalledTimes(1)
  })

  for (const kind of ['animation', 'chat'] as const) it(`keeps ${kind} committed even if a notification rethrows another authoritative CAS refusal`, async () => {
    const f = await setup(), original = kind === 'animation' ? await f.create() : undefined
    const priorRefusal = original
      ? await f.animation.save({ operationId: 'capture-stale', animationId: original.id, expectedRevision: 99, content: original.content }).catch(error => error)
      : await f.chat.write({ operationId: 'capture-stale', workspaceItemId: f.workspaceItemId, expectedRevision: 99, role: 'assistant', text: 'Stale' }).catch(error => error)
    expect(priorRefusal).toBeInstanceOf(KnownToolRejectionError)
    f.notifications[kind](() => { throw priorRefusal })
    const id = `nested-${kind}`, args = original ? { animationId: original.id, expectedRevision: 1, content: { ...original.content, title: 'Published' } } : { workspaceItemId: f.workspaceItemId, expectedRevision: 0, text: 'Published' }
    await expect(f.call(original ? 'animation_save' : 'chat_text_write', args, id)).rejects.not.toBeInstanceOf(KnownToolRejectionError)
    expect((await f.projects.get('operation', f.operationId(id)))!.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).toHaveLength(1)
    if (original) expect((await f.animation.get(original.id)).revision).toBe(2)
    else expect((await f.chat.messages({ workspaceItemId: f.workspaceItemId })).items).toMatchObject([{ revision: 1, text: 'Published' }])
  })

  for (const kind of ['animation', 'chat'] as const) it(`never treats a post-publication ${kind} notification with a spoofed domain code as not executed`, async () => {
    const f = await setup(), original = kind === 'animation' ? await f.create() : undefined
    f.notifications[kind](() => { throw kind === 'animation' ? new AnimationError('animation_revision_conflict', 'late notification') : new WorkbenchInputError('chat_text_revision_conflict', 'late notification') })
    const id = `late-${kind}`, args = original ? { animationId: original.id, expectedRevision: 1, content: { ...original.content, title: 'Published before callback' } } : { workspaceItemId: f.workspaceItemId, expectedRevision: 0, text: 'Published before callback' }
    await expect(f.call(original ? 'animation_save' : 'chat_text_write', args, id)).rejects.toThrow('late notification')
    expect((await f.projects.get('operation', f.operationId(id)))!.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).toHaveLength(1)
    if (original) expect((await f.animation.get(original.id)).revision).toBe(2)
    else expect((await f.chat.messages({ workspaceItemId: f.workspaceItemId })).items).toHaveLength(1)
  })

  it('persists the original stale project document preflight rejection and permits a new merge', async () => {
    const f = await setup(), documentId = 'formal-document'
    await f.call('project_document', { documentId, expectedRevision: 0, title: 'Brief', text: 'Initial' }, 'document-initial')
    await f.projects.commit('human-document', {}, [{ kind: 'document', id: documentId, projectId: f.created.projectId, expectedRevision: 1, value: { title: 'Brief', text: 'Human brief' } }], null)
    await expect(f.call('project_document', { documentId, expectedRevision: 1, title: 'Brief', text: 'Stale' }, 'document-stale')).rejects.toMatchObject({ code: 'document_revision_changed', outcome: 'not_executed' })
    const rejectedId = f.operationId('document-stale')
    const rejected = await f.projects.get('operation', rejectedId)
    expect(rejected).toMatchObject({ kind: 'operation', id: rejectedId, projectId: f.created.projectId, revision: 1, value: { tool: 'project_document', phase: 'rejected', rejectionCode: 'document_revision_changed', outcome: 'not_executed', diagnostics: [] } })
    const rejectedScope: CreativeToolScope = { projectId: f.created.projectId, sessionId: f.created.sessionId, operationId: rejectedId }
    expect(rejected!.value.scope).toEqual(rejectedScope)
    expect(rejected!.value.fingerprint).toMatch(/^[a-f0-9]{64}$/u)
    // The pre-admission refusal is durable under the original identity. A
    // journal inspection/replay must reject without invoking another write.
    const noReplay = vi.fn(forbidden)
    await expect(f.service.journal.run({ operationId: rejectedId, fingerprint: rejected!.value.fingerprint as string, tool: 'project_document', scope: rejectedScope }, noReplay)).rejects.toMatchObject({ code: 'document_revision_changed', outcome: 'not_executed' })
    expect(noReplay).not.toHaveBeenCalled()
    expect(await f.projects.get('operation', rejectedId)).toEqual(rejected)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    const current = (await f.projects.get('document', documentId))!
    expect(current).toMatchObject({ revision: 2, value: { title: 'Brief', text: 'Human brief' } })
    await f.call('project_document', { documentId, expectedRevision: current.revision, title: 'Brief', text: `${current.value.text} + Agent merge` }, 'document-merge')
    expect((await f.projects.get('document', documentId))!.value.text).toBe('Human brief + Agent merge')
    expect(await f.projects.get('operation', rejectedId)).toEqual(rejected)
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
  })

  it('rejects an authoritative document CAS race after preflight through SQLite and worker codec without an unknown gate', async () => {
    const f = await setup(true), documentId = 'racing-document'
    await f.call('project_document', { documentId, expectedRevision: 0, title: 'Brief', text: 'Initial' }, 'race-document-initial')
    const commit = f.projects.commit.bind(f.projects)
    let injections = 0
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (injections === 0 && args[2].some(mutation => mutation.kind === 'document' && mutation.id === documentId && mutation.projectId === f.created.projectId && mutation.expectedRevision === 1)) {
        injections += 1
        // The Harness has read revision 1 and entered its journal. Persist the
        // human edit through the real store before its original atomic commit.
        await commit('human-document-during-commit', {}, [{ kind: 'document', id: documentId, projectId: f.created.projectId, expectedRevision: 1, value: { title: 'Brief', text: 'Human racing brief' } }], null)
      }
      return commit(...args)
    })
    await expect(f.call('project_document', { documentId, expectedRevision: 1, title: 'Brief', text: 'Stale racing Agent' }, 'document-race')).rejects.toMatchObject({ code: 'revision_conflict', outcome: 'not_executed' })
    expect(injections).toBe(1)
    const rejected = (await f.projects.get('operation', f.operationId('document-race')))!
    expect(rejected.value).toMatchObject({ phase: 'rejected', rejectionCode: 'revision_conflict', outcome: 'not_executed' })
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    await expect(f.service.journal.run({ operationId: rejected.id, fingerprint: rejected.value.fingerprint as string, tool: 'project_document', scope: { ...f.created, operationId: rejected.id } }, forbidden)).rejects.toMatchObject({ code: 'revision_conflict', outcome: 'not_executed' })
    const current = (await f.projects.get('document', documentId))!
    expect(current).toMatchObject({ revision: 2, value: { title: 'Brief', text: 'Human racing brief' } })
    await f.call('project_document', { documentId, expectedRevision: current.revision, title: 'Brief', text: `${current.value.text} + Agent merge` }, 'race-document-merge')
    expect(await f.projects.get('document', documentId)).toMatchObject({ revision: 3, value: { text: 'Human racing brief + Agent merge' } })
    expect(injections).toBe(1)
  })
})
