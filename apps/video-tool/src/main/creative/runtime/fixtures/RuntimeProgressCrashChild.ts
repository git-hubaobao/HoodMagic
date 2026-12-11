import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SqliteGenerationRepository } from '../../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../../videoToolDataStore'
import { CreativeProjectService } from '../../CreativeProjectService'
import { CreativeEffectGateService } from '../../CreativeEffectGate'
import { creativeRuntimeProgressPort } from '../../CreativeRuntimeProgressStore'
import { RuntimeToolLoopGuard } from '../RuntimeToolLoopGuard'

async function main() {
  const [directory, boundary] = process.argv.slice(2)
  if (!directory || !['before-correction-commit', 'after-correction-commit', 'before-stop-proof-commit', 'after-stop-proof-commit'].includes(boundary ?? '')) throw new Error('owned_crash_fixture_arguments_invalid')
  const database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  const repository = new SqliteGenerationRepository(database), projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile))
  const created = await projects.createProject({ operationId: 'crash-fixture-project', title: 'Owned child process progress crash', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const runtimeKey = 'original-runtime-epoch', runtimeSessionId = 'original-runtime-session', inputId = 'original-input', inputOperationId = 'original-input-operation', workItemId = 'original-work', continuationId = 'original-continuation'
  await projects.commit('seed-original-identity-content-and-FIFO', {}, [
    { kind: 'operation', id: inputOperationId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, runtimeSessionId, runtimeKey, inputId, workItemId, continuationId, dispatchClaimId: 'original-dispatch-claim' } },
    { kind: 'work', id: workItemId, projectId: created.projectId, expectedRevision: 0, value: { state: 'running', sessionId: created.sessionId, runtimeSessionId, inputId, deliveries: [{ operationId: 'original-saved-edit', state: 'completed' }] } },
    { kind: 'continuation', id: continuationId, projectId: created.projectId, expectedRevision: 0, value: { state: 'dispatching', sessionId: created.sessionId, workItemId, runtimeInputOperationId: inputOperationId, dispatchClaimId: 'original-dispatch-claim' } },
    { kind: 'document', id: 'original-editable-content', projectId: created.projectId, expectedRevision: 0, value: { kind: 'document', text: 'This saved editable content survives the actual child process crash.' } },
    { kind: 'operation', id: 'next-original-FIFO', projectId: created.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: created.sessionId, inputId: 'next-original-input' } },
  ], null)
  const port = creativeRuntimeProgressPort({ projects, gates: new CreativeEffectGateService(projects), projectId: created.projectId, runtimeKey, serialize: async <T>(_session: string, run: () => Promise<T>) => run(), pendingMedia: async () => false })
  const guard = new RuntimeToolLoopGuard(runtimeSessionId, inputId)
  const read = (index: number) => guard.returned({ sessionId: runtimeSessionId, inputId, messageId: `message-${index}`, callId: `call-${index}`, toolName: 'canvas_read', args: { workflowId: 'original-native-work' } }, { operationId: `read-${index}`, state: 'read', targetRefs: [], result: { id: 'original-native-work', revision: 1, nodes: [], edges: [] } })
  read(0); read(1); read(2)
  const prepared = guard.snapshot(); await port.persist(runtimeSessionId, inputId, prepared)
  // This fixture isolates persistence/process boundaries. The transport receipt
  // is deterministic data; no autonomous model or network request is claimed.
  guard.transported('deterministic-local-correction-receipt', 'responses')
  const correction = guard.snapshot()
  const stopBoundary = boundary!.includes('stop-proof')
  if (stopBoundary) { await port.persist(runtimeSessionId, inputId, correction); read(3); read(4); guard.freeze(); await port.persist(runtimeSessionId, inputId, guard.snapshot()) }
  const stopping = stopBoundary ? guard.snapshot() : undefined, proof = stopBoundary ? guard.stopProof() : undefined
  const identity = { ...created, runtimeKey, runtimeSessionId, inputId, inputOperationId, workItemId, continuationId }
  const before = { input: await projects.get('operation', inputOperationId), work: await projects.get('work', workItemId), continuation: await projects.get('continuation', continuationId), fifo: await projects.get('operation', 'next-original-FIFO'), document: await projects.get('document', 'original-editable-content'), session: await projects.get('session', created.sessionId) }
  await writeFile(join(directory, 'identity-and-candidate.json'), JSON.stringify({ identity, database, dataFile, prepared, correction, stopping, proof, before }, null, 2))
  const holdForParentKill = async (where: string): Promise<never> => {
    const keepalive = setInterval(() => {}, 1000)
    await new Promise<void>((resolve, reject) => process.send?.({ type: 'owned_crash_boundary', boundary, where, pid: process.pid, identity, database, candidateHash: proof?.stateHash }, undefined, undefined, error => error ? reject(error) : resolve()))
    await new Promise<never>(() => {})
    clearInterval(keepalive)
    throw new Error('owned_crash_fixture_unreachable')
  }
  const commit = projects.commit.bind(projects)
  projects.commit = async (...args) => {
    const selected = stopBoundary ? args[0].startsWith('no-progress-stop:') : args[2].some(mutation => mutation.kind === 'operation' && mutation.value.kind === 'runtime_progress' && JSON.stringify(mutation.value.state) === JSON.stringify(correction))
    if (selected && boundary!.startsWith('before-')) await holdForParentKill('before-production-sqlite-commit')
    const result = await commit(...args)
    if (selected && boundary!.startsWith('after-')) await holdForParentKill('after-production-sqlite-commit-before-ack')
    return result
  }
  if (stopBoundary) await port.commitStop(proof!)
  else await port.persist(runtimeSessionId, inputId, correction)
  throw new Error('owned_crash_boundary_not_reached')
}

void main().catch(error => { process.send?.({ type: 'owned_crash_error', message: error instanceof Error ? error.stack : String(error) }); process.exitCode = 1 })
