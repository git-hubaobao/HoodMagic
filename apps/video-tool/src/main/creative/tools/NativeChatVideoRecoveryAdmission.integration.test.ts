import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ChatVideoDraft } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { NativeMcpClientBinding } from '../../../shared/nativeTools/mcp'
import type { VideoTaskLocalResults } from '../../videoTaskLocalResults'
import type { VideoResultStore, VideoResultStoreOptions } from '../../videos/videoResultStore'
import { createNativeTextVideoAudioChainFixture as fixture, type NativeTextVideoAudioChainFixture } from './NativeTextVideoAudioChainFixture'

// Only local fixture transports are deterministic. Every ownership, authority,
// operation, JSON publication and original-file boundary is production Main.
const evidence = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/video-recovery-admission')
type Stage = 'owner_read' | 'native_read' | 'dns' | 'native_guard_owner' | 'existing_stat' | 'metadata_transaction'
type Control = 'stop' | 'gate' | 'revoke'
const stages: readonly Stage[] = ['owner_read', 'native_read', 'dns', 'native_guard_owner', 'existing_stat', 'metadata_transaction']
const controls: readonly Control[] = ['stop', 'gate', 'revoke']
const cases = stages.flatMap(stage => controls.map(control => ({ stage, control })))
const deferred = () => {
  let resolvePromise!: () => void
  const promise = new Promise<void>(resolve => { resolvePromise = resolve })
  return { promise, resolve: resolvePromise }
}
const internals = (f: NativeTextVideoAudioChainFixture) => {
  const local = (f.videoCoordinator as unknown as { localResults: VideoTaskLocalResults }).localResults
  const store = (local as unknown as { videoResultStore: VideoResultStore }).videoResultStore
  return { local, store }
}
const raw = async (f: NativeTextVideoAudioChainFixture, taskId: string) => (await f.f.data.readStrict()).tasks.find(task => task.id === taskId)!
const inputFor = (workspaceItemId: string, task: VideoTask) => ({ workspaceItemId, taskId: task.id, expectedProviderTaskId: task.providerTaskId!, expectedUpdatedAt: task.updatedAt })
async function inventory(directory: string): Promise<readonly string[]> {
  const names: string[] = []
  const walk = async (parent: string, relative: string): Promise<void> => {
    let entries
    try { entries = await readdir(parent, { withFileTypes: true }) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const key = relative ? `${relative}/${entry.name}` : entry.name
      names.push(`${entry.isDirectory() ? 'd' : 'f'}:${key}`)
      if (entry.isDirectory()) await walk(join(parent, entry.name), key)
    }
  }
  await walk(directory, '')
  return names.sort()
}
async function setup() {
  const f = await fixture()
  try {
    const createdChat = (await f.execute('project_create_task', { kind: 'chat', title: 'Exact recovery admission race' }, 'admission-create-chat')).result as { workspaceItemId: string }
    const chat = { workspaceItemId: createdChat.workspaceItemId }
    const empty = (await f.execute('chat_media_draft', chat, 'admission-read-draft')).result as { revision: number }
    const draft: ChatVideoDraft = { videoGenerationMode: 'text_only', modelConfigId: f.videoModel.id, resolution: '720p', ratio: 'adaptive', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '', composer: { videoPrompt: '本地测试：纸船驶入港口。', videoReferences: [], imagePrompt: '', image: { modelConfigId: '', providerProfileId: '', size: '1024x1024', aspectRatio: '1:1', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] } } }
    await f.execute('chat_media_save_draft', { ...chat, expectedRevision: empty.revision, draft }, 'admission-save-draft')
    f.videoTransport.blockDownloads = true
    const generated = (await f.execute('chat_video_generate', { ...chat, request: { prompt: draft.composer!.videoPrompt } }, 'admission-generate')).result as { taskId: string }
    await f.videoCoordinator.refreshTask(generated.taskId)
    await vi.waitFor(async () => expect(await raw(f, generated.taskId)).toMatchObject({ status: 'succeeded', localSaveStatus: 'failed' }), { timeout: 15000 })
    // The background original save must have settled before the recovery race.
    const { local } = internals(f)
    await vi.waitFor(() => expect((local as unknown as { localSaveInFlight: Map<string, unknown> }).localSaveInFlight.size).toBe(0))
    f.videoTransport.blockDownloads = false
    vi.spyOn(f.videoCoordinator, 'listTasks').mockImplementation(async () => { throw new Error('Recovery cannot call the side-effecting native task list.') })
    return { f, chat, taskId: generated.taskId }
  } catch (error) { await f.close(); throw error }
}
async function grant(f: NativeTextVideoAudioChainFixture): Promise<NativeMcpClientBinding> {
  const binding = { ...f.created, clientId: 'video-recovery-admission-client', revision: 1 }
  await f.projects.commit('admission-client-grant', {}, [{ kind: 'operation', id: binding.clientId, projectId: binding.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: 'Local recovery admission race', projectId: binding.projectId, sessionId: binding.sessionId, credentialId: 'local-fixture-only-no-secret', revoked: false } }], null)
  return binding
}
async function changeControl(f: NativeTextVideoAudioChainFixture, binding: NativeMcpClientBinding, control: Control) {
  if (control === 'stop') await f.harness.request({ type: 'control', operationId: 'admission-real-stop', projectId: f.created.projectId, sessionId: f.created.sessionId, scope: 'session', action: 'stop' })
  else if (control === 'gate') await f.harness.gates.recordUnknown({ scope: { ...f.created, operationId: 'admission-earlier-original-unknown' }, tool: 'chat_video_generate', reason: 'response_lost' })
  else {
    const original = (await f.projects.get('operation', binding.clientId))!
    await f.projects.commit('admission-real-revoke', {}, [{ kind: 'operation', id: original.id, projectId: binding.projectId, expectedRevision: original.revision, value: { ...original.value, revoked: true } }], null)
  }
}

describe('native Chat video recovery final admission', () => {
  it.each(cases)('refuses real $control after $stage preparation with no recovery GET or native write', async ({ stage, control }) => {
    const { f, chat, taskId } = await setup(), pause = deferred(), release = deferred()
    const operationId = `admission-${stage}-${control}`, binding = await grant(f)
    let armed = false, held = false, inGuard = false, failure: unknown, pending: Promise<unknown> | undefined
    const hold = async () => { if (!held) { held = true; pause.resolve(); await release.promise } }
    try {
      const { local, store } = internals(f)
      if (stage === 'existing_stat' || stage === 'metadata_transaction') {
        // Arrange a genuine local provider original with stale save metadata.
        // Recovery may repair metadata, but must not publish after revocation.
        const path = join(f.f.dataDirectory, 'generated-results', 'videos', `${taskId}.mp4`)
        await mkdir(join(f.f.dataDirectory, 'generated-results', 'videos'), { recursive: true })
        await writeFile(path, f.videoOriginals[0]!, { flag: 'wx' })
        await f.f.data.transact(data => ({ ...data, tasks: data.tasks.map(task => task.id === taskId ? { ...task, localFilePath: path } : task) }))
        // A real unrelated workflow lease must never cause JSON alias reentry
        // while the Chat metadata transaction owns the native queue.
        await f.projects.commit('admission-unrelated-workflow-lease', {}, [{ kind: 'lease', id: 'admission-unrelated-workflow-lease', projectId: f.created.projectId, expectedRevision: 0, value: { targetId: f.canvas.workflowId, active: true, actor: 'human' } }], null)
      }
      const originalPort = f.ports.recoverChatVideoTask!
      f.ports.recoverChatVideoTask = (input, authorize) => { armed = true; return originalPort(input, authorize) }
      const workflowProbe = vi.spyOn(f.ports as { getWorkflow: NonNullable<typeof f.ports.getWorkflow> }, 'getWorkflow').mockImplementation(async () => { throw new Error('An exact Chat recovery has no workflow aliases.') })
      if (stage === 'owner_read') {
        const read = f.core.readVideoToolData.bind(f.core); let count = 0
        vi.spyOn(f.core, 'readVideoToolData').mockImplementation(async () => { const data = await read(); if (armed && ++count === 2) await hold(); return data })
      } else if (stage === 'native_read') {
        const read = f.f.data.read.bind(f.f.data); let count = 0
        vi.spyOn(f.f.data, 'read').mockImplementation(async () => { const data = await read(); if (armed && ++count === 2) await hold(); return data })
      } else if (stage === 'dns') {
        const dns = store as unknown as { lookup: NonNullable<VideoResultStoreOptions['lookup']> }, lookup = dns.lookup.bind(store)
        vi.spyOn(dns, 'lookup').mockImplementation(async (...args) => { const addresses = await lookup(...args); if (armed) await hold(); return addresses })
      } else if (stage === 'native_guard_owner') {
        const download = f.videoCoordinator.downloadTask.bind(f.videoCoordinator)
        vi.spyOn(f.videoCoordinator, 'downloadTask').mockImplementation((id, admission) => download(id, admission ? { ...admission, beforeStart: async data => { inGuard = true; try { await admission.beforeStart(data) } finally { inGuard = false } } } : undefined))
        const assertTask = f.projects.assertTask.bind(f.projects)
        vi.spyOn(f.projects, 'assertTask').mockImplementation(async (...args) => { await assertTask(...args); if (armed && inGuard) await hold() })
      } else if (stage === 'existing_stat') {
        const exists = local.isExistingLocalFile.bind(local)
        vi.spyOn(local, 'isExistingLocalFile').mockImplementation(async path => { const result = await exists(path); if (armed) await hold(); return result })
      } else {
        const transact = f.f.data.transact.bind(f.f.data)
        vi.spyOn(f.f.data, 'transact').mockImplementation(mutator => transact(async data => { if (armed) await hold(); return mutator(data) }))
      }
      const before = await raw(f, taskId), nativeBytes = await readFile(f.f.data.dataPath), files = await inventory(join(f.f.dataDirectory, 'generated-results'))
      const downloads = f.videoDownloads.length, submissions = f.videoRequests.filter(request => request.method === 'POST').length
      pending = f.harness.executeExternalTool(binding, { operationId, name: 'chat_video_recover', args: inputFor(chat.workspaceItemId, before) }).then(value => ({ value }), error => ({ error }))
      await vi.waitFor(() => expect(held).toBe(true), { timeout: 10000 })
      await pause.promise
      await changeControl(f, binding, control)
      const gatesAfterControl = await f.harness.gates.list(f.created.projectId)
      release.resolve()
      const result = await pending as { error?: unknown }
      const code = control === 'stop' ? 'session_paused' : control === 'gate' ? 'creative_effect_reconciliation_required' : 'mcp_scope_invalid'
      expect(result.error).toMatchObject({ code, outcome: 'not_executed' })
      expect((await f.projects.get('operation', operationId))!.value).toMatchObject({ phase: 'rejected', rejectionCode: code, outcome: 'not_executed' })
      expect(await raw(f, taskId)).toEqual(before)
      expect(await readFile(f.f.data.dataPath)).toEqual(nativeBytes)
      expect(await inventory(join(f.f.dataDirectory, 'generated-results'))).toEqual(files)
      expect(f.videoDownloads).toHaveLength(downloads)
      expect(f.videoRequests.filter(request => request.method === 'POST')).toHaveLength(submissions)
      expect(await f.harness.gates.list(f.created.projectId)).toEqual(gatesAfterControl)
      expect(workflowProbe).not.toHaveBeenCalled()
    } catch (error) { failure = error; throw error }
    finally {
      release.resolve(); await pending?.catch(() => undefined)
      await mkdir(evidence, { recursive: true })
      await writeFile(join(evidence, `${operationId}-${Date.now()}-${randomUUID()}.json`), JSON.stringify({ status: failure ? 'Failed' : 'Passed', stage, control, operationId, boundary: 'Production Main/SQLite/JSON/native result store with deterministic local transport and durable stop/controlled gate/grant revocation. Checks recovery GET and provider submissions, exact native task/JSON bytes, and file names/kinds after refusal; see status/error. This observes persisted state, not transient filesystem writes. No autonomous planning, paid provider, SDK socket or packaged App claim.', profile: f.f.root, error: failure instanceof Error ? { message: failure.message, stack: failure.stack } : failure, journal: (await f.projects.get('operation', operationId))?.value, downloads: f.videoDownloads, requests: f.videoRequests }, null, 2), { flag: 'wx' })
      vi.restoreAllMocks(); await f.close()
    }
  }, 45000)

  it('recovers the exact original once, replays its receipt and preserves the old unguarded UI download path', async () => {
    const { f, chat, taskId } = await setup()
    try {
      const before = await raw(f, taskId), downloads = f.videoDownloads.length, posts = f.videoRequests.filter(request => request.method === 'POST').length
      const input = inputFor(chat.workspaceItemId, before), recovered = await f.execute('chat_video_recover', input, 'admission-positive')
      expect(recovered).toMatchObject({ phase: 'completed', execution: 'succeeded', result: { taskId, task: { id: taskId, providerTaskId: before.providerTaskId, localSaveStatus: 'saved' } } })
      expect(f.videoDownloads).toHaveLength(downloads + 1)
      expect(await f.execute('chat_video_recover', input, 'admission-positive')).toEqual(recovered)
      expect(f.videoDownloads).toHaveLength(downloads + 1)
      expect(await f.videoCoordinator.downloadTask(taskId)).toEqual({ filePath: (await raw(f, taskId)).localFilePath })
      expect(f.videoRequests.filter(request => request.method === 'POST')).toHaveLength(posts)
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
    } finally { vi.restoreAllMocks(); await f.close() }
  }, 30000)

  it('retains post-download lost acknowledgement as unknown despite the old local failed marker', async () => {
    const { f, chat, taskId } = await setup()
    try {
      const before = await raw(f, taskId), { store } = internals(f), persist = store.persist.bind(store), downloads = f.videoDownloads.length
      vi.spyOn(store, 'persist').mockImplementation(async (...args) => { await persist(...args); throw new Error('Actual original published, then acknowledgement lost.') })
      await expect(f.execute('chat_video_recover', inputFor(chat.workspaceItemId, before), 'admission-lost-ack')).rejects.toThrow('acknowledgement lost')
      expect(f.videoDownloads).toHaveLength(downloads + 1)
      expect((await raw(f, taskId)).localSaveStatus).toBe('failed')
      const operation = (await f.projects.get('operation', 'admission-lost-ack'))!
      expect(operation.value.phase).toBe('reconciliation_required')
      expect(operation.value.rejectionCode).toBeUndefined()
      expect((await f.harness.gates.list(f.created.projectId)).flatMap(gate => gate.value.unknownEffects).some(effect => effect.operationId === 'admission-lost-ack')).toBe(true)
      await expect(f.execute('chat_video_recover', inputFor(chat.workspaceItemId, before), 'admission-lost-ack')).rejects.toThrow('reconciliation')
      expect(f.videoDownloads).toHaveLength(downloads + 1)
    } finally { vi.restoreAllMocks(); await f.close() }
  }, 30000)

  it('does not overwrite a provider/version replaced after materialization started', async () => {
    const { f, chat, taskId } = await setup()
    try {
      const before = await raw(f, taskId), { store } = internals(f), persist = store.persist.bind(store)
      const replaced = { ...before, providerTaskId: 'different-actual-provider', updatedAt: new Date(Date.parse(before.updatedAt) + 1000).toISOString() }
      vi.spyOn(store, 'persist').mockImplementation(async (...args) => { const result = await persist(...args); await f.f.data.transact(data => ({ ...data, tasks: data.tasks.map(task => task.id === taskId ? replaced : task) })); return result })
      await expect(f.execute('chat_video_recover', inputFor(chat.workspaceItemId, before), 'admission-replaced-after-start')).rejects.toThrow('original_changed_after_start')
      expect(await raw(f, taskId)).toEqual(replaced)
      expect((await f.projects.get('operation', 'admission-replaced-after-start'))!.value.phase).toBe('reconciliation_required')
    } finally { vi.restoreAllMocks(); await f.close() }
  }, 30000)

  it('refuses to join an unrelated in-flight native UI save and does not claim its effects', async () => {
    const { f, chat, taskId } = await setup(), entered = deferred(), release = deferred()
    let originalSave: Promise<{ filePath: string }> | undefined
    try {
      const { store } = internals(f), native = store as unknown as { fetchImpl: NonNullable<VideoResultStoreOptions['fetchImpl']> }, fetchOriginal = native.fetchImpl.bind(store)
      vi.spyOn(native, 'fetchImpl').mockImplementation(async (...args) => { entered.resolve(); await release.promise; return fetchOriginal(...args) })
      originalSave = f.videoCoordinator.downloadTask(taskId)
      await entered.promise
      const before = await raw(f, taskId), bytes = await readFile(f.f.data.dataPath), downloads = f.videoDownloads.length
      await expect(f.execute('chat_video_recover', inputFor(chat.workspaceItemId, before), 'admission-already-in-flight')).rejects.toMatchObject({ code: 'chat_video_recovery_already_running', outcome: 'not_executed' })
      expect(await readFile(f.f.data.dataPath)).toEqual(bytes)
      expect(f.videoDownloads).toHaveLength(downloads)
      expect((await f.projects.get('operation', 'admission-already-in-flight'))!.value).toMatchObject({ phase: 'rejected', rejectionCode: 'chat_video_recovery_already_running', outcome: 'not_executed' })
      // The original UI save remains its own operation and may complete.
      release.resolve(); await originalSave
      expect((await raw(f, taskId)).localSaveStatus).toBe('saved')
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
    } finally { release.resolve(); await originalSave?.catch(() => undefined); vi.restoreAllMocks(); await f.close() }
  }, 30000)


  it.each(['same_project', 'unrelated_project'] as const)('refuses a real pending runtime initializer in %s while the metadata transaction owns the JSON queue, then permits retry after it settles', async projectScope => {
    const { f, chat, taskId } = await setup(), metadataEntered = deferred(), metadataRelease = deferred(), initEntered = deferred(), initRelease = deferred()
    let recovery: Promise<unknown> | undefined, initialization: Promise<unknown> | undefined, armed = false
    try {
      const owner = projectScope === 'same_project' ? f.created : await f.projects.createProject({ operationId: 'admission-init-other-project', title: 'Independent runtime initializer', creationMode: 'chat' }) as { projectId: string; sessionId: string }
      const original = await raw(f, taskId), path = join(f.f.dataDirectory, 'generated-results', 'videos', taskId + '.mp4')
      await mkdir(join(f.f.dataDirectory, 'generated-results', 'videos'), { recursive: true })
      await writeFile(path, f.videoOriginals[0]!, { flag: 'wx' })
      await f.f.data.transact(data => ({ ...data, tasks: data.tasks.map(task => task.id === taskId ? { ...task, localFilePath: path } : task) }))
      const current = await raw(f, taskId), bytes = await readFile(f.f.data.dataPath), downloads = f.videoDownloads.length
      const runtime = f.harness as unknown as { d: { runtimeExecutable: () => Promise<string> }; runtime: (projectId: string, sessionId: string, frozen: unknown) => Promise<unknown> }
      // Exercise the real runtime initialization path. Stop at its executable
      // acquisition boundary, before an OpenCode process or model can start.
      runtime.d.runtimeExecutable = async () => { initEntered.resolve(); await initRelease.promise; throw new Error('Intentional local initializer cancellation before process creation.') }
      const transact = f.f.data.transact.bind(f.f.data)
      vi.spyOn(f.f.data, 'transact').mockImplementation(mutator => transact(async data => { if (armed) { armed = false; metadataEntered.resolve(); await metadataRelease.promise }; return mutator(data) }))
      const port = f.ports.recoverChatVideoTask!
      f.ports.recoverChatVideoTask = (input, authorize) => { armed = true; return port(input, authorize) }
      const operationId = 'admission-pending-runtime-' + projectScope
      recovery = f.execute('chat_video_recover', inputFor(chat.workspaceItemId, current), operationId).then(value => ({ value }), error => ({ error }))
      await metadataEntered.promise
      const settings = (await f.harness.settings()).settings
      initialization = runtime.runtime(owner.projectId, owner.sessionId, { settings, model: { configurationFingerprint: 'fixture-pending-initialization', binding: { providerId: 'fixture-no-network', modelId: 'fixture-unsubmitted', protocol: 'responses', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32768 }, transport: f.f.notCalled } }).then(value => ({ value }), error => ({ error }))
      await initEntered.promise
      // Do not release initialization before recovery settles: this proves
      // native publication admission never waits for that pending runtime.
      metadataRelease.resolve()
      expect(await recovery).toMatchObject({ error: { code: 'chat_video_recovery_runtime_initializing', outcome: 'not_executed' } })
      expect((await f.projects.get('operation', operationId))!.value).toMatchObject({ phase: 'rejected', rejectionCode: 'chat_video_recovery_runtime_initializing', outcome: 'not_executed' })
      expect(await readFile(f.f.data.dataPath)).toEqual(bytes)
      expect(f.videoDownloads).toHaveLength(downloads)
      expect((await raw(f, taskId)).providerTaskId).toBe(original.providerTaskId)
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
      initRelease.resolve()
      expect(await initialization).toMatchObject({ error: { message: 'Intentional local initializer cancellation before process creation.' } })
      // A new explicit recovery may proceed only after that same initializer
      // has naturally settled. It still repairs the exact original task.
      const receipt = await f.execute('chat_video_recover', inputFor(chat.workspaceItemId, current), operationId + '-after-settlement')
      expect(receipt).toMatchObject({ phase: 'completed', result: { taskId, task: { id: taskId, providerTaskId: original.providerTaskId, localSaveStatus: 'saved' } } })
      expect(f.videoDownloads).toHaveLength(downloads)
    } finally {
      metadataRelease.resolve(); initRelease.resolve()
      await recovery?.catch(() => undefined); await initialization?.catch(() => undefined)
      vi.restoreAllMocks(); await f.close()
    }
  }, 30000)

})
