import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeReadiness } from '../../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { classifyAssistantError } from '../CreativeAssistantErrors'
import { OpenCodeRuntimeAdapter } from './OpenCodeRuntimeAdapter'
import { OpenCodeRuntimeTransportError } from './OpenCodeRuntimeConnection'

type Prompt = { sessionId: string; inputId: string; signal: AbortSignal; finish(): void }
const local = vi.hoisted(() => ({
  children: [] as ChildProcess[], cwds: [] as string[], prompts: [] as Prompt[], messages: new Map<string, unknown[]>(),
  startupError: undefined as 'stdout' | 'stderr' | 'process' | undefined, nextSession: 0, kills: 0, sessionStartStuck: false, sessionSignals: [] as AbortSignal[],
}))
// Only the test executable hash is substituted. Product verification and the
// real fs/SQLite/Main paths remain in use; no native runtime/model is launched.
vi.mock('./contracts', async importOriginal => {
  const original = await importOriginal<typeof import('./contracts')>(), { createHash } = await import('node:crypto')
  return { ...original, OPENCODE_WINDOWS_EXE_SHA256: createHash('sha256').update('local-transport-fixture').digest('hex') }
})
vi.mock('node:child_process', async importOriginal => {
  const original = await importOriginal<typeof import('node:child_process')>(), { PassThrough } = await import('node:stream'), { EventEmitter: Events } = await import('node:events')
  return { ...original, spawn: vi.fn((executable: string, _args: readonly string[], options: { cwd?: string }) => {
    if (executable === 'taskkill.exe') {
      local.kills++; const killer = new Events(); setImmediate(() => killer.emit('exit', 0)); return killer
    }
    const child = Object.assign(new Events(), { stdout: new PassThrough(), stderr: new PassThrough(), pid: 9_000_000 + local.children.length, exitCode: null as number | null, kill: vi.fn(() => { local.kills++; return true }) })
    local.children.push(child as unknown as ChildProcess)
    local.cwds.push(options.cwd ?? '')
    const startupError = local.startupError
    setImmediate(() => {
      if (startupError) (startupError === 'process' ? child : child[startupError]).emit('error', Object.assign(new Error('PRIVATE_PIPE_TEXT_AND_PATH'), { code: 'ENOTCONN' }))
      else child.stdout.write('OpenCode listening on http://127.0.0.1:18080\n')
    })
    return child
  }) }
})
vi.mock('@opencode-ai/sdk/v2/client', () => ({ createOpencodeClient: () => ({
  global: { health: async () => ({ data: { healthy: true, version: '1.19.5' } }) },
  session: {
    create: async (_input: unknown, {signal}: {signal:AbortSignal}) => {local.sessionSignals.push(signal);if(local.sessionStartStuck)return new Promise(()=>undefined);return { data: { id: `ses_local_transport_${++local.nextSession}` } }},
    list: async () => ({ data: [...local.messages.keys()].map(id => ({ id, title: id })) }),
    messages: async ({ sessionID }: { sessionID: string }) => ({ data: local.messages.get(sessionID) ?? [] }),
    prompt: ({ sessionID, messageID }: { sessionID: string; messageID: string }, { signal }: { signal: AbortSignal }) => new Promise(resolve => {
      local.messages.set(sessionID, [{ info: { id: messageID, role: 'user' }, parts: [] }])
      // Deliberately ignore AbortSignal settlement. The adapter must reject
      // this stuck request itself, and must never invoke prompt a second time.
      local.prompts.push({ sessionId: sessionID, inputId: messageID, signal, finish: () => {
        local.messages.set(sessionID, [...local.messages.get(sessionID)!, { info: { id: `reply_${messageID}`, role: 'assistant', time: { completed: 1 } }, parts: [{ type: 'text', text: 'Local SDK fixture reply.' }] }]); resolve({ data: {} })
      } })
    }),
    abort: async () => ({ data: true }),
  },
  event: { subscribe: async () => ({ stream: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => undefined), return: async () => ({ done: true }) }) } }) },
  permission: { reply: async () => ({ data: true }) }, question: { reply: async () => ({ data: true }) },
}) }))

const cleanup: (() => Promise<unknown> | void)[] = []
beforeEach(() => {
  // Tool helper copying is covered separately; this suite isolates child/SDK
  // transport behavior without installing another runtime or reading configs.
  vi.spyOn(OpenCodeRuntimeAdapter.prototype as unknown as { prepareEnvironment(): Promise<void> }, 'prepareEnvironment').mockResolvedValue()
})
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
  vi.restoreAllMocks(); local.children.splice(0); local.cwds.splice(0); local.prompts.splice(0); local.messages.clear(); local.startupError = undefined; local.nextSession = 0; local.kills = 0;local.sessionStartStuck=false;local.sessionSignals.splice(0)
})
const wait = async (check: () => boolean | Promise<boolean>) => { for (let n = 0; n < 200; n++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)) } throw new Error('pipe_fixture_timeout') }
async function fixture() {
  const parent = path.resolve('../../tmp/creative-assistant-ux-2026-11-09/runtime-pipe-tests'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), executablePath = path.join(directory, 'synthetic-runtime.exe')
  await writeFile(executablePath, 'local-transport-fixture'); return { directory, executablePath }
}
const model = () => ({ binding: { providerId: 'local-pipe-fixture', modelId: 'local-pipe-model', protocol: 'chat_completions' as const, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { throw new Error('No model transport is authorized in the pipe fixture.') } })
const MODEL_CONFIG_ID = 'local-pipe-model-config'
async function adapter() {
  const f = await fixture(), runtime = new OpenCodeRuntimeAdapter({ ...f, profileDirectory: path.join(f.directory, 'runtime'), ...model(), tools: { definitions: [], execute: async () => { throw new Error('No synthetic tool is requested.') } } })
  cleanup.push(() => runtime.close()); return runtime
}
async function service(projects: CreativeProjectService, f: Awaited<ReturnType<typeof fixture>>) {
  const extensions = new CreativeExtensions({ projects, root: path.join(f.directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const harness = new CreativeHarnessService({ projects, directory: path.join(f.directory, 'creative'), extensions, animation: {} as AnimationApi, ports: {}, runtimeCheck: async () => ({ version: '1.19.5', installed: true, state: 'ready' }), runtimeExecutable: async () => f.executablePath,
    listModels: async () => [{ modelConfigId: MODEL_CONFIG_ID, label: 'Local pipe model', providerLabel: 'Local transport fixture', state: 'ready' }],
    resolveModel: async settings => { expect(settings.modelId).toBe(MODEL_CONFIG_ID); return model() },
  })
  cleanup.push(() => harness.close()); await harness.initialize()
  // Configure the actual Main settings record before freezing input context.
  // Reopened SQLite keeps this same selection without another settings write.
  const initial = await harness.settings()
  if (!initial.settings.modelId) await harness.request({ type: 'saveSettings', operationId: 'pipe-model-settings', expectedRevision: initial.revision, settings: { ...initial.settings, modelId: MODEL_CONFIG_ID } })
  expect((await harness.settings()).settings.modelId).toBe(MODEL_CONFIG_ID)
  return harness
}
async function mainFixture() {
  const f = await fixture(), database = path.join(f.directory, 'generation.sqlite'), dataFile = path.join(f.directory, 'data.json'), repository = new SqliteGenerationRepository(database)
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)), harness = await service(projects, f)
  const created = await projects.createProject({ operationId: 'pipe-project', title: 'Pipe error isolation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  return { ...f, database, dataFile, repository, projects, harness, created }
}

describe('OpenCode child pipe errors remain structured and never replay input', () => {
  it('bounds a stuck first session before model submission and preserves the Main draft without an unknown gate', async () => {
    const originalTimeout=globalThis.setTimeout
    vi.spyOn(globalThis,'setTimeout').mockImplementation(((callback:()=>void,delay?:number,...args:unknown[])=>originalTimeout(callback,delay===30_000?10:delay,...args)) as typeof setTimeout)
    local.sessionStartStuck=true
    const f=await mainFixture(),sessionId=f.created.sessionId
    await f.harness.request({type:'send',operationId:'session-bootstrap-timeout',sessionId,text:'Keep the input before a native session exists.'})
    await wait(async()=>(await f.projects.get('operation','session-bootstrap-timeout'))?.value.phase==='failed_before_submit')
    const ready=(await f.harness.request({type:'readiness',sessionId})).result as CreativeReadiness
    expect(ready.run).toMatchObject({state:'failed_before_submit',turnId:'session-bootstrap-timeout',error:{code:'runtime_start_failed',scope:'runtime',retryable:false}})
    expect(ready.run.error?.messageEn).toContain('before any model request')
    expect((await f.projects.session(sessionId)).value.draft).toBe('Keep the input before a native session exists.')
    expect(local.sessionSignals).toHaveLength(1);expect(local.sessionSignals[0]!.aborted).toBe(true)
    expect(local.prompts).toHaveLength(0);expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
    local.sessionStartStuck=false
    await f.harness.request({type:'send',operationId:'explicit-after-session-timeout',sessionId,text:'A new explicit input.'})
    await wait(()=>local.prompts.length===1);local.prompts[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','explicit-after-session-timeout'))?.value.phase==='completed')
    expect(((await f.harness.request({type:'readiness',sessionId})).result as CreativeReadiness).run.error).toBeUndefined()
  })
  it.each(['stdout', 'stderr', 'process'] as const)('handles a startup %s error and consumes late shutdown errors', async channel => {
    local.startupError = channel; const runtime = await adapter()
    const error = await runtime.start().catch(error => error)
    expect(error).toBeInstanceOf(OpenCodeRuntimeTransportError)
    expect(error).toMatchObject({ phase: 'starting', channel, transportCode: 'ENOTCONN' })
    const detail = classifyAssistantError(error)
    expect(detail).toMatchObject({ code: 'runtime_start_failed', scope: 'runtime', retryable: false })
    expect(detail.messageZh).toMatch(/[\u4e00-\u9fff]/u); expect(detail.messageEn).toContain('local assistant')
    expect(JSON.stringify(detail)).not.toContain('PRIVATE_PIPE'); expect(runtime.diagnostics.running).toBe(false)
    await expect(runtime.start()).rejects.toBe(error)
    expect(local.children).toHaveLength(1); expect(local.prompts).toHaveLength(0)
    await runtime.close()
    for (const target of [local.children[0]!, local.children[0]!.stdout!, local.children[0]!.stderr!]) expect(() => (target as EventEmitter).emit('error', new Error('late close error'))).not.toThrow()
  })

  it.each(['stdout', 'stderr', 'exit'] as const)('rejects an active prompt and stuck event iterator after %s failure without restarting', async channel => {
    const runtime = await adapter(); await runtime.start(); const sessionId = await runtime.createSession({ title: 'Active pipe failure' })
    const observer = runtime.events(new AbortController().signal)[Symbol.asyncIterator](), observed = observer.next().catch((error: unknown) => error)
    const sending = runtime.send(sessionId, 'Keep this original operation.', 'msg_pipe_unknown').catch(error => error)
    await wait(() => local.prompts.length === 1)
    if (channel === 'exit') local.children[0]!.emit('exit', 1)
    else local.children[0]![channel]!.emit('error', Object.assign(new Error('PRIVATE_PIPE_ERROR'), { code: 'ENOTCONN' }))
    const [sendError, eventError] = await Promise.all([sending, observed])
    expect(sendError).toBeInstanceOf(OpenCodeRuntimeTransportError); expect(eventError).toBe(sendError)
    expect(sendError.phase).toBe('running'); expect(local.prompts[0]!.signal.aborted).toBe(true)
    expect(classifyAssistantError(sendError)).toMatchObject({ code: 'runtime_connection_interrupted', scope: 'runtime', retryable: false })
    await expect(runtime.send(sessionId, 'Keep this original operation.', 'msg_pipe_unknown')).rejects.toBe(sendError)
    await expect(runtime.start()).rejects.toBe(sendError)
    expect(local.prompts).toHaveLength(1); expect(local.children).toHaveLength(1)
    await runtime.close(); expect(local.kills).toBe(1)
  })

  it('closes an in-progress environment preparation without spawning behind the close or losing its gateway', async () => {
    const runtime = await adapter(); let entered = false, release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    vi.spyOn(runtime as unknown as { prepareEnvironment(): Promise<void> }, 'prepareEnvironment').mockImplementationOnce(async () => { entered = true; await held })
    const starting = runtime.start().catch((error: unknown) => error); await wait(() => entered)
    const closing = runtime.close(); release()
    expect(await starting).toMatchObject({ message: 'runtime_closed' }); await closing
    expect(local.children).toHaveLength(0); expect(runtime.diagnostics.running).toBe(false)
    expect((runtime as unknown as { gateway: unknown }).gateway).toBeUndefined()
  })

  it('allows an explicit clean close/start while late errors from the disposed child cannot poison its replacement', async () => {
    const runtime = await adapter(); await runtime.start(); const oldChild = local.children[0]!
    await runtime.close(); await runtime.start()
    oldChild.stdout!.emit('error', new Error('late old stdout')); oldChild.stderr!.emit('error', new Error('late old stderr')); oldChild.emit('error', new Error('late old child'))
    expect(await runtime.health()).toEqual({ healthy: true, version: '1.19.5' }); expect(runtime.diagnostics.running).toBe(true)
    expect(local.children).toHaveLength(2)
  })

  it('preserves a startup-rejected Main draft without blaming the model or creating an unknown-effect gate', async () => {
    local.startupError = 'stdout'; const f = await mainFixture(), sessionId = f.created.sessionId
    await f.harness.request({ type: 'send', operationId: 'startup-rejected', sessionId, text: '保留启动前的输入 / Preserve this input.' })
    await wait(async () => (await f.projects.get('operation', 'startup-rejected'))?.value.phase === 'failed_before_submit')
    expect((await f.projects.get('operation', 'startup-rejected'))!.value.error).toMatchObject({ code: 'runtime_start_failed', scope: 'runtime' })
    expect((await f.projects.session(sessionId)).value.draft).toBe('保留启动前的输入 / Preserve this input.')
    expect(await f.harness.gates.list(f.created.projectId)).toEqual([]); expect(local.prompts).toHaveLength(0)
    const operation=(await f.projects.get('operation','startup-rejected'))!
    await f.projects.commit('decorate-test-error',{},[{kind:'operation',id:operation.id,projectId:operation.projectId,expectedRevision:operation.revision,value:{...operation.value,error:{...operation.value.error as object,rawPayload:{secret:'NEVER_PROJECT_RUNTIME_PAYLOAD'}}}}],null)
    const failed=(await f.harness.request({type:'readiness',sessionId})).result as CreativeReadiness
    expect(failed.run).toMatchObject({state:'failed_before_submit',turnId:'startup-rejected',error:{code:'runtime_start_failed',scope:'runtime',retryable:false}})
    expect(JSON.stringify(failed.run)).not.toContain('NEVER_PROJECT_RUNTIME_PAYLOAD')
    const sibling=await f.projects.createSession({operationId:'failed-sibling',projectId:f.created.projectId,title:'No shared failure'}) as {sessionId:string}
    expect(((await f.harness.request({type:'readiness',sessionId:sibling.sessionId})).result as CreativeReadiness).run.error).toBeUndefined()
    local.startupError=undefined
    await f.harness.request({type:'send',operationId:'fresh-after-startup-failure',sessionId,text:'A new explicit input clears the old display error.'})
    await wait(()=>local.prompts.length===1)
    const running=(await f.harness.request({type:'readiness',sessionId})).result as CreativeReadiness
    expect(running.run).toMatchObject({state:'running',turnId:'fresh-after-startup-failure'});expect(running.run.error).toBeUndefined()
    expect(local.cwds.every(cwd=>cwd.length<=258)).toBe(true)
    local.prompts[0]!.finish();await wait(async()=>(await f.projects.get('operation','fresh-after-startup-failure'))?.value.phase==='completed')
    expect(((await f.harness.request({type:'readiness',sessionId})).result as CreativeReadiness).run.error).toBeUndefined()
  })

  it('persists A’s unknown gate/FIFO across SQLite reopen while B completes, and never replays A’s exact receipt', async () => {
    const f = await mainFixture(), a = f.created.sessionId, b = (await f.projects.createSession({ operationId: 'pipe-b', projectId: f.created.projectId, title: 'Unaffected B' }) as { sessionId: string }).sessionId
    const original = { type: 'send' as const, operationId: 'pipe-unknown-a', sessionId: a, text: 'Original A may already have effects.' }
    const firstReceipt = await f.harness.request(original); await wait(() => local.prompts.length === 1)
    await f.harness.request({ type: 'send', operationId: 'pipe-fifo-a', sessionId: a, text: 'A stays queued behind its unknown operation.' })
    await f.harness.request({ type: 'send', operationId: 'pipe-success-b', sessionId: b, text: 'B can finish independently.' }); await wait(() => local.prompts.length === 2)
    local.children[0]!.stderr!.emit('error', Object.assign(new Error('PRIVATE_PIPE_A'), { code: 'ENOTCONN' }))
    await wait(async () => (await f.projects.get('operation', original.operationId))?.value.phase === 'reconciliation_required')
    expect((await f.projects.get('operation', original.operationId))!.value.error).toMatchObject({ code: 'input_reconciliation_required', retryable: false })
    expect((await f.projects.get('operation', original.operationId))!.value.error).toMatchObject({ messageZh: expect.stringContaining('本地执行连接已中断'), messageEn: expect.stringContaining('local assistant connection was interrupted') })
    expect(((await f.harness.request({type:'readiness',sessionId:a})).result as CreativeReadiness).run).toMatchObject({state:'reconciliation_required',turnId:original.operationId,error:{code:'input_reconciliation_required'}})
    expect(((await f.harness.request({type:'readiness',sessionId:b})).result as CreativeReadiness).run.error).toBeUndefined()
    expect((await f.harness.gates.list(f.created.projectId)).some(gate => gate.value.level === 'session' && gate.value.targetId === a)).toBe(true)
    expect((await f.projects.get('operation', 'pipe-fifo-a'))!.value.phase).toBe('queued')
    expect(await f.harness.request(original)).toEqual(firstReceipt)
    await expect(f.harness.request({ type: 'control', operationId: 'pipe-resume-blocked', projectId: f.created.projectId, scope: 'session', sessionId: a, action: 'resume' })).rejects.toThrow('unknown outcome')
    local.prompts[1]!.finish(); await wait(async () => (await f.projects.get('operation', 'pipe-success-b'))?.value.phase === 'completed')
    expect(local.prompts).toHaveLength(2); const inputId = (await f.projects.get('operation', original.operationId))!.value.inputId
    await f.harness.close(); await f.repository.close()
    const reopenedRepository = new SqliteGenerationRepository(f.database); cleanup.push(() => reopenedRepository.close())
    const reopenedProjects = new CreativeProjectService(reopenedRepository, new VideoToolDataStore(f.dataFile)), reopened = await service(reopenedProjects, f)
    const state = (await reopened.request({ type: 'readiness', sessionId: a })).result as CreativeReadiness
    expect(state.run.state).toBe('reconciliation_required'); expect(state.queue.map(input => input.operationId)).toEqual(['pipe-fifo-a'])
    expect(state.run.error).toMatchObject({code:'input_reconciliation_required'})
    expect((await reopenedProjects.get('operation', original.operationId))!.value.inputId).toBe(inputId)
    expect((await reopenedProjects.get('operation', 'pipe-success-b'))!.value.phase).toBe('completed')
    expect(await reopened.request(original)).toEqual(firstReceipt); expect(local.prompts).toHaveLength(2)
    expect(local.children).toHaveLength(2)
  })
})
