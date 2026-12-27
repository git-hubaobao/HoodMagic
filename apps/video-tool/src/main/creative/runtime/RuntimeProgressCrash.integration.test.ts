import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeEffectGateService } from '../CreativeEffectGate'
import { creativeRuntimeProgressPort, readCreativeRuntimeKnownStop } from '../CreativeRuntimeProgressStore'
import { RuntimeInputNoProgressError, RuntimeToolLoopGuard } from './RuntimeToolLoopGuard'
import type { RuntimeNoProgressProof, RuntimeProgressState } from './contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
let fixtureDirectory: string, bundle: string
beforeAll(async () => {
  // Keep the child bundle under the app so Node resolves its external workspace dependencies.
  const temporary = resolve('tmp/autonomy-r2-runtime/process-crash'); await mkdir(temporary, { recursive: true })
  fixtureDirectory = await mkdtemp(join(temporary, 'run-')); bundle = join(fixtureDirectory, 'runtime-progress-crash-child.cjs')
  await build({ configFile: false, logLevel: 'error', ssr: { noExternal: [/^@hoodmagic\//] }, build: { ssr: true, minify: false, emptyOutDir: false, outDir: fixtureDirectory, lib: { entry: resolve('src/main/creative/runtime/fixtures/RuntimeProgressCrashChild.ts'), formats: ['cjs'], fileName: () => basename(bundle) }, rollupOptions: { external: [/^node:/], output: { entryFileNames: basename(bundle), format: 'cjs' } } } })
}, 30000)

type Identity = { projectId: string; sessionId: string; runtimeKey: string; runtimeSessionId: string; inputId: string; inputOperationId: string; workItemId: string; continuationId: string }
type Saved = { identity: Identity; database: string; dataFile: string; prepared: RuntimeProgressState; correction: RuntimeProgressState; stopping?: RuntimeProgressState; proof?: RuntimeNoProgressProof; before: Record<string, unknown> }
function boundaryMessage(child: ChildProcess) {
  return new Promise<Record<string, unknown>>((done, reject) => {
    const timeout = setTimeout(() => reject(new Error('owned_crash_child_boundary_timeout')), 20000)
    child.on('message', value => {
      const message = value as Record<string, unknown>
      if (message.type === 'owned_crash_error') { clearTimeout(timeout); reject(new Error(String(message.message))) }
      if (message.type === 'owned_crash_boundary') { clearTimeout(timeout); done(message) }
    })
    child.once('error', error => { clearTimeout(timeout); reject(error) })
    child.once('exit', (code, signal) => { clearTimeout(timeout); reject(new Error(`owned_child_exited_before_boundary:${code}:${signal}`)) })
  })
}

describe('G06 actual owned process crash at production Main progress SQLite boundaries', () => {
  it.each(['before-correction-commit', 'after-correction-commit', 'before-stop-proof-commit', 'after-stop-proof-commit'] as const)('%s recovers the exact durable input without resubmitting any model or native effect', async boundary => {
    const directory = await mkdtemp(join(fixtureDirectory, `${boundary}-`))
    const child = spawn(process.execPath, [bundle, directory, boundary], { cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    cleanup.push(async () => { if (child.exitCode === null && child.signalCode === null) { const exited = new Promise<void>(done => child.once('exit', () => done())); child.kill('SIGKILL'); await exited } })
    let stderr = '', stdout = ''; child.stderr?.on('data', chunk => { stderr += chunk }); child.stdout?.on('data', chunk => { stdout += chunk })
    const reached = await boundaryMessage(child), saved = JSON.parse(await readFile(join(directory, 'identity-and-candidate.json'), 'utf8')) as Saved
    const ownedRoot = await realpath(fixtureDirectory), ownedDirectory = await realpath(directory), within = relative(ownedRoot, ownedDirectory)
    expect(within && !isAbsolute(within) && within !== '..' && !within.startsWith(`..${sep}`)).toBeTruthy()
    expect(child.pid).toBe(reached.pid); expect(child.pid).not.toBe(process.pid); expect(child.spawnfile).toBe(process.execPath); expect(child.exitCode).toBeNull()
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(done => child.once('exit', (code, signal) => done({ code, signal })))
    // Forcefully terminate only the exact ChildProcess created above. No
    // adapter/repository close or cooperative shutdown happens in the child.
    expect(child.kill('SIGKILL')).toBe(true)
    const exit = await exited
    expect(exit.code !== null || exit.signal !== null).toBe(true)
    const repository = new SqliteGenerationRepository(saved.database); cleanup.push(() => repository.close())
    const projects = new CreativeProjectService(repository, new VideoToolDataStore(saved.dataFile)), identity = saved.identity
    const port = creativeRuntimeProgressPort({ projects, gates: new CreativeEffectGateService(projects), projectId: identity.projectId, runtimeKey: identity.runtimeKey, serialize: async <T>(_session: string, run: () => Promise<T>) => run(), pendingMedia: async () => false })
    const restored = await port.restore!(identity.runtimeSessionId, identity.inputId)
    expect(restored).toEqual(boundary === 'before-correction-commit' ? saved.prepared : boundary === 'after-correction-commit' ? saved.correction : saved.stopping)
    if (boundary === 'before-correction-commit') expect(restored?.correction?.requestFingerprint).toBeUndefined()
    if (boundary === 'after-correction-commit') expect(restored?.correction?.requestFingerprint).toBe('deterministic-local-correction-receipt')
    const inputBeforeRecovery = await projects.get('operation', identity.inputOperationId), workBeforeRecovery = await projects.get('work', identity.workItemId), continuationBeforeRecovery = await projects.get('continuation', identity.continuationId)
    let committed: { operationId: string; revision: number } | undefined
    if (boundary.includes('stop-proof')) {
      const restoredProof = new RuntimeToolLoopGuard(identity.runtimeSessionId, identity.inputId, restored).stopProof()
      expect(restoredProof).toEqual(saved.proof)
      expect(inputBeforeRecovery?.value.phase).toBe(boundary.startsWith('after-') ? 'failed' : 'running')
      committed = await port.commitStop(restoredProof!)
      expect(committed).toBeDefined()
      expect(await port.commitStop(restoredProof!)).toEqual(committed)
      expect(await readCreativeRuntimeKnownStop(projects, identity, new RuntimeInputNoProgressError(restoredProof!, committed!))).toEqual({ operationId: committed!.operationId })
      expect((await projects.get('work', identity.workItemId))?.value).toMatchObject({ state: 'failed', deliveries: [{ operationId: 'original-saved-edit' }], internalStopOperationId: committed!.operationId })
      expect((await projects.get('continuation', identity.continuationId))?.value).toMatchObject({ state: 'cancelled', runtimeInputOperationId: identity.inputOperationId, dispatchClaimId: 'original-dispatch-claim' })
      expect((await projects.list('operation', identity.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toHaveLength(1)
    } else {
      expect(inputBeforeRecovery).toEqual(saved.before.input)
      expect(workBeforeRecovery).toEqual(saved.before.work)
      expect(continuationBeforeRecovery).toEqual(saved.before.continuation)
      expect((await projects.list('operation', identity.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toHaveLength(0)
      expect(new RuntimeToolLoopGuard(identity.runtimeSessionId, identity.inputId, restored).stopProof()).toBeUndefined()
    }
    expect(await projects.get('operation', 'next-original-FIFO')).toEqual(saved.before.fifo)
    expect(await projects.get('document', 'original-editable-content')).toEqual(saved.before.document)
    expect(await projects.get('session', identity.sessionId)).toEqual(saved.before.session)
    const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/process-crash', boundary); await mkdir(output, { recursive: true })
    await writeFile(join(output, `actual-process-crash-${Date.now()}.json`), JSON.stringify({ status: 'Passed', boundary, evidenceClass: 'Actual parent-spawned Node child forcefully killed while using production Main progress port, ProjectService and real disk SQLite. Deterministic guard/transport receipt data. Not an official-runtime/model/provider/Electron-package crash.', child: { pid: child.pid, parentPid: process.pid, spawnfile: child.spawnfile, bundle, isolatedProfile: directory, exactOwnedChild: true, killSignalRequested: 'SIGKILL', exit, beforeAnyRepositoryClose: true }, reached, identity, restored, inputBeforeRecovery, workBeforeRecovery, continuationBeforeRecovery, committed, afterInput: await projects.get('operation', identity.inputOperationId), afterWork: await projects.get('work', identity.workItemId), afterContinuation: await projects.get('continuation', identity.continuationId), nativeContentPreserved: true, nextFIFOPreserved: true, sessionNotPaused: true, modelRequests: 0, nativeSubmissions: 0, stderr, stdout, officialRuntime: 'Unrun', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' })
  }, 30000)
})
