import { execFile, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import { OPENCODE_WINDOWS_EXE_SHA256, type RuntimeMessage } from './runtime/contracts'
// @ts-expect-error Reusable local model fixture intentionally lives outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'

const execute = promisify(execFile), cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const dispose of cleanup.splice(0).reverse()) await dispose() })
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done }); return { promise, resolve } }
const waitFor = async (check: () => Promise<boolean>, label: string) => { const end = Date.now() + 90000; while (!await check()) { if (Date.now() > end) throw new Error(`external_kill_timeout:${label}`); await new Promise(resolve => setTimeout(resolve, 30)) } }
async function harness(root: string, projects: CreativeProjectService, origin: string, modelRequests: Record<string, unknown>[]) {
  const extensions = new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), extensions, ports: {}, animation: {} as AnimationApi,
    resolveModel: async settings => {
      requireFixtureAgentModel(settings.modelId)
      return { binding: { providerId: 'local-kill-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => { modelRequests.push(body); return fetch(`${origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }
    },
    runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state:'ready', version:'1.19.5' }),
  })
  cleanup.push(() => service.close()); await service.initialize(); await selectFixtureAgentModel(service); return service
}
type RuntimeContext = { projectId: string; ownerSessionId: string; runtimeKey: string; runtime: OpenCodeRuntimeAdapter }
type RuntimeAccess = { runtimes: Map<string, Promise<RuntimeContext>>; runtime(projectId: string, sessionId: string): Promise<RuntimeContext> }
const toolCalls = (messages: readonly RuntimeMessage[]) => messages.flatMap(message => message.parts).flatMap(part => {
  if (!part || typeof part !== 'object') return []
  const value = part as Record<string, unknown>
  return value.type === 'tool' && typeof value.tool === 'string' && typeof value.callID === 'string' ? [{ tool: value.tool, callId: value.callID }] : []
})
describe.skipIf(process.platform !== 'win32' || !process.env.HOODMAGIC_OPENCODE_EXE)('R07 external Windows runtime kill with production Main and SQLite', () => {
  it('kills the owned isolated native process after a real document/receipt commit but before its tool acknowledgment, then reconciles the original input without resubmission', async () => {
    const temporary = path.resolve('../../tmp/creative-harness/runtime-external-kill'); await mkdir(temporary, { recursive: true })
    const root = await mkdtemp(path.join(temporary, 'profile-')), databasePath = path.join(root, 'generation.sqlite'), dataPath = path.join(root, 'data.json')
    const repository = new SqliteGenerationRepository(databasePath); cleanup.push(() => repository.close())
    const data = new VideoToolDataStore(dataPath); await data.read()
    const projects = new CreativeProjectService(repository, data), modelRequests: Record<string, unknown>[] = []
    const fixture = await startCreativeHarnessFixture({ delayMs: 20, scenario: { steps: [{ match: 'EXTERNAL_RUNTIME_KILL', calls: [{ name: 'project_document', args: { title: 'OS kill preserved document', text: 'Actual production Main saved this editable original before an external runtime kill.', expectedRevision: 0 } }] }], exclusiveMatches: ['EXTERNAL_RUNTIME_KILL'] } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }; cleanup.push(() => fixture.close())
    const service = await harness(root, projects, fixture.origin, modelRequests)
    const created = (await service.request({ type: 'createProject', operationId: 'kill-project', title: 'Externally killed runtime', creationMode: 'mixed' })).result as { projectId: string; sessionId: string }
    const entered = deferred(), acknowledge = deferred(), commit = projects.commit.bind(projects)
    let heldCommit: { operationId: string; input: unknown; result: unknown; documentId: string } | undefined
    vi.spyOn(projects, 'commit').mockImplementation(async (...args) => {
      const result = await commit(...args), document = args[2].find(mutation => mutation.kind === 'document' && mutation.value.title === 'OS kill preserved document')
      if (document && !heldCommit) {
        heldCommit = { operationId: args[0], input: args[1], result, documentId: document.id }; entered.resolve(); await acknowledge.promise
      }
      return result
    })
    cleanup.push(() => acknowledge.resolve())
    const request = { type: 'send' as const, operationId: 'native-external-kill-input', sessionId: created.sessionId, text: 'EXTERNAL_RUNTIME_KILL: persist the actual document through Main before returning a tool acknowledgment.' }
    await service.request(request); await entered.promise
    expect(heldCommit).toBeDefined()
    const sessionBefore = await projects.session(created.sessionId), runtimeKey = sessionBefore.value.runtimeBinding
    expect(runtimeKey).toEqual(expect.any(String))
    const pendingContext = (service as unknown as RuntimeAccess).runtimes.get(runtimeKey!)
    expect(pendingContext).toBeDefined()
    const context = await pendingContext!, runtime = context.runtime
    expect(context).toMatchObject({ projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey })
    const privateRuntime = runtime as unknown as { child: ChildProcess; options: { executablePath: string; profileDirectory: string } }, child = privateRuntime.child, pid = child.pid!
    // Safety assertion precedes the external OS command. This is the exact
    // ChildProcess owned by this service and its repository-local profile.
    expect(Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid).toBe(true); expect(child.exitCode).toBeNull()
    const profile = await realpath(privateRuntime.options.profileDirectory), isolatedRelative = path.relative(await realpath(root), profile)
    expect(isolatedRelative && !path.isAbsolute(isolatedRelative) && isolatedRelative !== '..' && !isolatedRelative.startsWith(`..${path.sep}`)).toBeTruthy()
    const executable = await realpath(process.env.HOODMAGIC_OPENCODE_EXE!)
    expect(await realpath(privateRuntime.options.executablePath)).toBe(executable)
    expect(createHash('sha256').update(await readFile(executable)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
    const inspection = await execute('powershell.exe', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`], { windowsHide: true })
    const processIdentity = JSON.parse(inspection.stdout) as { ProcessId: number; ParentProcessId: number; ExecutablePath: string; CommandLine: string }
    expect(processIdentity.ProcessId).toBe(pid); expect(processIdentity.ParentProcessId).toBe(process.pid)
    expect(path.resolve(processIdentity.ExecutablePath).toLowerCase()).toBe(path.resolve(executable).toLowerCase()); expect(processIdentity.CommandLine).toContain('serve')
    const originalOperation = await projects.get('operation', request.operationId), inputId = String(originalOperation!.value.inputId), runtimeSessionId = sessionBefore.value.runtimeSessionId!
    expect(originalOperation!.value.runtimeKey).toBe(runtimeKey)
    expect(originalOperation!.value.sessionId).toBe(created.sessionId)
    const beforeKillMessages = await runtime.messages(runtimeSessionId)
    expect(beforeKillMessages.some(message => message.id === inputId)).toBe(true)
    const beforeKillToolCalls = toolCalls(beforeKillMessages)
    expect(beforeKillToolCalls.some(call => call.tool === 'project_document')).toBe(true)
    await waitFor(async () => (await projects.snapshot(created.projectId)).events.some(event => event.type === 'runtime_activity' && (event.data as { runtimeSessionId?: string; messageId?: string }).runtimeSessionId === runtimeSessionId && !!(event.data as { messageId?: string }).messageId), 'durable native message activity')
    const runtimeActivitiesBeforeKill = (await projects.snapshot(created.projectId)).events.filter(event => event.type === 'runtime_activity')
    expect((await projects.get('document', heldCommit!.documentId))!.revision).toBe(1)
    expect(await projects.replay(heldCommit!.operationId, heldCommit!.input)).toEqual({ result: heldCommit!.result })
    const submissionsBeforeKill = modelRequests.length; expect(submissionsBeforeKill).toBe(1)
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
    const kill = await execute('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })
    await exited; expect(child.exitCode !== null || child.signalCode !== null).toBe(true)
    acknowledge.resolve()
    await waitFor(async () => (await projects.get('operation', request.operationId))?.value.phase === 'reconciliation_required', 'production Main unknown original input')
    expect((await service.gates.list(created.projectId)).length).toBeGreaterThan(0)
    // The external taskkill above happened before any adapter/service close.
    // Closing now only releases the remaining host gateway and observers.
    await service.close(); await repository.close()
    const reopenedRepository = new SqliteGenerationRepository(databasePath); cleanup.push(() => reopenedRepository.close())
    const reopenedProjects = new CreativeProjectService(reopenedRepository, new VideoToolDataStore(dataPath)), reopened = await harness(root, reopenedProjects, fixture.origin, modelRequests)
    await expect(reopened.request({ type: 'control', operationId: 'no-unreconciled-restart', projectId: created.projectId, action: 'resume' })).rejects.toThrow('unknown outcome')
    expect(modelRequests).toHaveLength(submissionsBeforeKill)
    const recovered = await (reopened as unknown as RuntimeAccess).runtime(created.projectId, created.sessionId)
    expect(recovered).toMatchObject({ projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey })
    expect((await recovered.runtime.listSessions()).some(session => session.id === runtimeSessionId)).toBe(true)
    const recoveredMessages: readonly RuntimeMessage[] = await recovered.runtime.messages(runtimeSessionId)
    expect(recoveredMessages.some(message => message.id === inputId)).toBe(true)
    expect(toolCalls(recoveredMessages)).toEqual(expect.arrayContaining(beforeKillToolCalls))
    expect((await reopenedProjects.snapshot(created.projectId)).events).toEqual(expect.arrayContaining(runtimeActivitiesBeforeKill))
    expect((await reopenedProjects.session(created.sessionId)).value.runtimeSessionId).toBe(runtimeSessionId)
    expect((await reopenedProjects.get('document', heldCommit!.documentId))!.value.text).toBe('Actual production Main saved this editable original before an external runtime kill.')
    expect((await reopenedProjects.get('document', heldCommit!.documentId))!.revision).toBe(1)
    expect(await reopenedProjects.replay(heldCommit!.operationId, heldCommit!.input)).toEqual({ result: heldCommit!.result })
    const replay = await reopened.request(request)
    expect(replay.result).toMatchObject({ accepted: true, operationId: request.operationId })
    // Both layers reconcile exact original identities. Adapter.send reads the
    // already saved input; the Main request replays its admission receipt.
    expect((await recovered.runtime.send(runtimeSessionId, request.text, inputId)).some(message => message.id === inputId)).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(modelRequests).toHaveLength(submissionsBeforeKill)
    expect((await reopenedProjects.get('operation', request.operationId))!.value.phase).toBe('reconciliation_required')
    expect((await reopenedProjects.snapshot(created.projectId)).documents.filter(document => document.id === heldCommit!.documentId)).toHaveLength(1)
    const output = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ?? '../../output/creative-harness'); await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'runtime-external-kill-proof.json'), JSON.stringify({ status: 'Passed', evidenceClass: 'Actual Windows OpenCode 1.19.5 + official SDK + production Main/SQLite + local model fixture; external taskkill while a real document/receipt acknowledgment is held. Not Electron UI, not a paid provider, not a crash inside SQLite page publication.', projectId: created.projectId, sessionId: created.sessionId, runtimeSessionId, inputId, originalOperationId: request.operationId, toolOperationId: heldCommit!.operationId, documentId: heldCommit!.documentId, documentRevision: 1, externalKill: { tool: 'taskkill.exe', pid, parentProcessId: processIdentity.ParentProcessId, expectedExecutableHashVerified: true, executable: processIdentity.ExecutablePath, isolatedProfile: profile, isolatedProfileUnderTestRoot: true, beforeAnyAdapterClose: true, completed: !!kill.stdout }, beforeKillUserInputDurable: true, originalInputFoundAfterRestart: true, nativeToolCallsPreserved: beforeKillToolCalls, mainRuntimeActivitiesPreserved: runtimeActivitiesBeforeKill.map(event => ({ sequence: event.sequence, type: event.type, data: event.data })), exactMainAdmissionAndToolReceiptsPreserved: true, originalUnknownOperationStillRequiresReconciliation: true, modelSubmissionsBeforeKill: submissionsBeforeKill, modelSubmissionsAfterRestartAndOriginalIdentityReplay: modelRequests.length, newModelSubmissions: 0, mediaSupplierSubmissions: 0, paidRequests: 0, beforeKillMessageIds: beforeKillMessages.map(message => message.id), recoveredMessageIds: recoveredMessages.map(message => message.id), fixtureEvidence: fixture.evidence }, null, 2))
  }, 120000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'fixture-agent') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'fixture-agent') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'fixture-agent' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'fixture-agent', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}
