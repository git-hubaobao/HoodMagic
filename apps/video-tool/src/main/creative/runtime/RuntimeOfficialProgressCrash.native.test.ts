import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { creativeFingerprint } from '../CreativeStore'
import { OPENCODE_WINDOWS_EXE_SHA256, type RuntimeProgressState } from './contracts'

const executable = process.env.HOODMAGIC_OPENCODE_EXE
const repo = resolve('../..')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
type Json = Record<string, unknown>
type Boundary = 'before-correction-commit' | 'after-correction-commit' | 'before-stop-proof-commit' | 'after-stop-proof-commit'
type Row = { id: string; revision: number; value: Json }
type Snapshot = { input: Row; progress: Row; rootBudget: Row; documents: Row[]; session: Row; gates: Row[]; operations: Row[] }
type Crashed = { pid: number; boundary: Boundary; identity: { projectId: string; sessionId: string; inputOperationId: string; runtimeKey: string; runtimeSessionId: string; inputId: string }; runtime: { pid: number; profileDirectory: string; executablePath: string; executableSha256: string }; snapshot: Snapshot; requests: Json[]; linked: { tool: string; args: Json; callId: string; receipt: Json }[]; candidateState?: RuntimeProgressState; candidateStopProof?: Json; domainCreates: number; realGenerations: number }
type Recovered = { status: string; identity: Crashed['identity']; runtime: { pid: number; profileDirectory: string; health: { healthy: boolean; version: string } }; restored: RuntimeProgressState; afterBudget: Row; documentsBefore: Row[]; afterDocuments: Row[]; afterInput: Row; gates: Row[]; operationsAfterReadback: Row[]; sessionAfter: Row; modelRequestsAfterRestart: Json[]; messages: Json[]; explicitOriginalIdentityAdmissionWasReadOnly: boolean }
let fixtureRoot: string, bundle: string

beforeAll(async () => {
  if (!executable) return
  const temporary = resolve('../../tmp/autonomy-r2-runtime/official-process-crash'); await mkdir(temporary, { recursive: true })
  fixtureRoot = await mkdtemp(join(temporary, 'run-'))
  // The bundle lives only under repository tmp/. Its installed dependencies
  // resolve through this owned junction to the existing workspace packages.
  await symlink(resolve('node_modules'), join(fixtureRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  bundle = join(fixtureRoot, 'official-runtime-progress-crash-child.mjs')
  await build({ configFile: false, logLevel: 'error', ssr: { noExternal: [/^@hoodmagic\//] }, build: { ssr: true, minify: false, emptyOutDir: false, outDir: fixtureRoot, lib: { entry: resolve('src/main/creative/runtime/fixtures/RuntimeOfficialProgressCrashChild.ts'), formats: ['es'], fileName: () => basename(bundle) }, rollupOptions: { external: [/^node:/], output: { entryFileNames: basename(bundle), format: 'es' } } } })
}, 30000)

function waitMessage(child: ChildProcess, selected: string, timeoutMs = 70000) {
  return new Promise<Json>((done, reject) => {
    const timer = setTimeout(() => reject(Error(`official_crash_child_message_timeout:${selected}`)), timeoutMs)
    const finish = (error?: Error, value?: Json) => { clearTimeout(timer); child.off('message', message); child.off('error', failed); child.off('exit', exited); if (error) reject(error); else done(value!) }
    const message = (value: unknown) => { const payload = value as Json; if (payload.type === 'official_crash_error') finish(Error(String(payload.message))); else if (payload.type === selected) finish(undefined, payload) }
    const failed = (error: Error) => finish(error)
    const exited = (code: number | null, signal: NodeJS.Signals | null) => finish(Error(`official_crash_child_exited_before_${selected}:${code}:${signal}`))
    child.on('message', message); child.once('error', failed); child.once('exit', exited)
  })
}
function exited(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null ? Promise.resolve({ code: child.exitCode, signal: child.signalCode }) : new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(done => child.once('exit', (code, signal) => done({ code, signal })))
}
async function killOwnedTree(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return { alreadyExited: true }
  if (!child.pid || child.pid === process.pid || child.spawnfile !== process.execPath) throw Error('official_crash_refused_unowned_process_kill')
  const exit = exited(child)
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = '', stderr = ''; killer.stdout?.on('data', value => { stdout += String(value) }); killer.stderr?.on('data', value => { stderr += String(value) })
    const result = await exited(killer)
    if (result.code !== 0) throw Error(`official_crash_exact_tree_kill_failed:${result.code}:${stderr}`)
    return { command: ['taskkill.exe', '/PID', String(child.pid), '/T', '/F'], onlyOwnedChildTree: true, result, childExit: await exit, stdout, stderr }
  }
  throw Error('official_crash_fixture_only_establishes_windows_owned_tree_semantics')
}

describe.skipIf(!executable || process.platform !== 'win32')('G06 official pinned runtime actual owned process-tree crash and original-profile restart', () => {
  it.each(['before-correction-commit', 'after-correction-commit', 'before-stop-proof-commit', 'after-stop-proof-commit'] as const)('%s preserves actual original runtime identity and shared root budget without replay', async boundary => {
    const directory = await mkdtemp(join(fixtureRoot, `${boundary}-`))
    const evidence = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/official-process-crash')
    await mkdir(evidence, { recursive: true }); const output = await mkdtemp(join(evidence, `${boundary}-`))
    const owned = await realpath(directory), within = relative(await realpath(fixtureRoot), owned)
    expect(within && !isAbsolute(within) && within !== '..' && !within.startsWith(`..${sep}`)).toBeTruthy()
    expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
    const start = (mode: 'run' | 'recover') => {
      const child = spawn(process.execPath, [bundle, mode, directory, output, repo, executable!, boundary], { cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, NODE_PATH: resolve('node_modules') } })
      cleanup.push(() => killOwnedTree(child))
      let stdout = '', stderr = ''; child.stdout?.on('data', value => { stdout += String(value) }); child.stderr?.on('data', value => { stderr += String(value) })
      return { child, logs: () => ({ stdout, stderr }) }
    }
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown, crash: Crashed | undefined, recovered: Recovered | undefined, kill: unknown, first: ReturnType<typeof start> | undefined, restarted: ReturnType<typeof start> | undefined, reached: Json | undefined
    try {
      first = start('run'); reached = await waitMessage(first.child, 'official_crash_boundary')
      crash = JSON.parse(await readFile(join(output, 'boundary-before-process-kill.json'), 'utf8')) as Crashed
      expect(first.child.pid).toBe(reached.pid); expect(crash.pid).toBe(first.child.pid)
      expect(crash.runtime.pid).toBe(reached.runtimePid); expect(crash.runtime.pid).not.toBe(first.child.pid); expect(crash.runtime.executablePath).toBe(executable)
      expect(crash.runtime.executableSha256).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      expect(crash.domainCreates).toBe(1); expect(crash.realGenerations).toBe(0)
      expect(crash.snapshot.documents).toHaveLength(1)
      expect(crash.requests.some(request => request.corrected && request.responseStatus === 200 && request.responseHeadersAt)).toBe(true)
      const durableState = crash.snapshot.progress.value.state as RuntimeProgressState
      expect(durableState.inputId).toBe(crash.identity.inputId); expect(durableState.sessionId).toBe(crash.identity.runtimeSessionId)
      expect((crash.snapshot.rootBudget.value.runtimeProgress as { ownerOperationId: string; state: RuntimeProgressState })).toMatchObject({ ownerOperationId: crash.identity.inputOperationId, state: durableState })
      expect(durableState.observations).toBeGreaterThanOrEqual(5)
      if (boundary === 'before-correction-commit') expect(durableState.correction?.transportedAt).toBeUndefined()
      else expect(durableState.correction).toMatchObject({ transportedAt: expect.any(String), requestFingerprint: expect.any(String), protocol: 'chat_completions' })
      kill = await killOwnedTree(first.child)
      restarted = start('recover'); await waitMessage(restarted.child, 'official_crash_recovered', 40000)
      const restartExit = await exited(restarted.child); expect(restartExit.code).toBe(0)
      recovered = JSON.parse(await readFile(join(output, 'actual-official-restart-readback.json'), 'utf8')) as Recovered
      expect(recovered.status).toBe('Passed'); expect(recovered.identity).toEqual(crash.identity)
      expect(recovered.runtime.pid).not.toBe(crash.runtime.pid); expect(recovered.runtime.profileDirectory).toBe(crash.runtime.profileDirectory)
      expect(recovered.runtime.health).toMatchObject({ healthy: true, version: '1.19.5' })
      expect(recovered.restored).toEqual(durableState)
      expect(creativeFingerprint(recovered.afterBudget)).toBe(creativeFingerprint(crash.snapshot.rootBudget))
      expect(recovered.afterDocuments).toEqual(crash.snapshot.documents)
      expect(recovered.modelRequestsAfterRestart).toEqual([])
      expect(recovered.explicitOriginalIdentityAdmissionWasReadOnly).toBe(true)
      expect(recovered.messages.some(message => message.id === crash!.identity.inputId && message.role === 'user')).toBe(true)
      const proofs = recovered.operationsAfterReadback.filter(row => row.value.kind === 'runtime_known_stop')
      if (boundary === 'after-stop-proof-commit') {
        expect(recovered.afterInput.value).toMatchObject({ phase: 'failed', inputId: crash.identity.inputId, runtimeSessionId: crash.identity.runtimeSessionId, internalStopOperationId: proofs[0]?.id })
        expect(proofs).toHaveLength(1); expect(proofs[0]!.value.proof).toEqual(crash.candidateStopProof)
        expect(recovered.gates.filter(gate => gate.value.active)).toEqual([])
      } else {
        expect(recovered.afterInput.value).toMatchObject({ phase: 'reconciliation_required', inputId: crash.identity.inputId, runtimeSessionId: crash.identity.runtimeSessionId })
        expect(proofs).toEqual([])
        expect(recovered.gates.some(gate => gate.value.active && JSON.stringify(gate.value).includes(crash!.identity.inputOperationId))).toBe(true)
      }
      expect(recovered.sessionAfter.value.paused).not.toBe(true)
      const writes = recovered.operationsAfterReadback.filter(row => row.value.tool === 'project_document' && row.value.phase === 'completed')
      expect(writes).toHaveLength(1)
      expect(recovered.operationsAfterReadback.filter(row => /generate|submit/.test(String(row.value.tool ?? '')))).toEqual([])
      status = 'Passed'
    } catch (error) { failure = { message: error instanceof Error ? error.message : String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await writeFile(join(output, 'official-process-crash-result.json'), JSON.stringify({ status, failure, boundary, evidenceClass: 'Actual owned Node process hosting production Main/Harness/Gateway/SQLite and its official pinned OpenCode child were forcefully killed at a real persisted correction or stop-proof transaction boundary; a new owned process started the same official runtime/profile and read the original session/input. Scripted authorized local model choices. No simulation of transport, progress state, stop proof or native document operation.', executable, executableSha256: OPENCODE_WINDOWS_EXE_SHA256, isolatedProfile: directory, bundle, originalPid: first?.child.pid, restartedPid: restarted?.child.pid, reached, kill, crash, recovered, originalLogs: first?.logs(), restartLogs: restarted?.logs(), realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronProcess: 'Unrun', actualPackagedUi: 'Unrun', physicalIme: 'Unrun' }, null, 2), { flag: 'wx' })
    }
  }, 120000)
})
