import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readNativeCanvasSelectionProof } from './NativeCanvasSelectionProof'
import { createNativeTextVideoAudioChainFixture } from './NativeTextVideoAudioChainFixture'

const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/selection-proof-boundaries')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const boundary = {
  deterministicNativeMain: 'Passed',
  details: 'Actual production business ports, native configured video adapters, generation host/scheduler, SQLite selection/events/claims and local MP4 original. Only provider HTTP and media-download transports return deterministic content. The legacy fault changes one event payload in this isolated test profile.',
  autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
} as const

async function evidence(name: string, value: unknown) {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, name), JSON.stringify(value, null, 2))
}

async function fixture() {
  const f = await createNativeTextVideoAudioChainFixture(); cleanup.push(f.close)
  const graph = await f.getWorkflow(f.canvas.workflowId)
  const created = (await f.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision, nodes: [{ key: 'proof-video', kind: 'video', position: { x: 80, y: 160 }, prompt: 'A local blue paper boat approaches the harbor.' }] }, 'selection-proof-create')).result as CanvasCommandResult
  const nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'proof-video')!.permanentNodeId
  const generate = async (operationId: string) => {
    const current = await f.getWorkflow(graph.id)
    const run = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: current.revision }, operationId)).result as GenerationRun
    await f.host.waitForRun(run.id); await f.host.waitForIdle()
    const completed = await f.host.queries.requireRun(run.id)
    expect(completed.status).toBe('succeeded')
    const artifact = (await f.host.queries.getArtifacts(run.id))[0]!
    return { run: completed, artifact }
  }
  const read = () => readNativeCanvasSelectionProof(f.core.getGenerationStorageRuntime().store, graph.id, nodeId)
  return { f, workflowId: graph.id, nodeId, generate, read }
}

function nativeRows(databasePath: string) {
  const database = new DatabaseSync(databasePath)
  try {
    return Object.fromEntries(['workflows', 'workflow_event_retention', 'generation_runs', 'artifacts', 'selections', 'run_events', 'command_claims', 'run_artifact_refs'].map(table => [table, database.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]))
  } finally { database.close() }
}

describe('exact native Canvas selection proof compatibility boundaries', () => {
  it('keeps the actual human pin identity when a newer successful candidate changes only pinned metadata', async () => {
    const a = await fixture(), first = await a.generate('selection-proof-first-generation')
    const selected = (await a.f.host.queries.getSelection(a.workflowId, a.nodeId))!
    const pinned = await a.f.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'selection-proof-real-human-pin', workflowId: a.workflowId, nodeId: a.nodeId, runId: first.run.id, artifactId: first.artifact.id, expectedSelectionRevision: selected.revision })
    const pinProof = await a.read()
    expect(pinProof?.adoption).toMatchObject({ kind: 'pin', operationId: 'selection-proof-real-human-pin', runId: first.run.id, artifactId: first.artifact.id })
    const second = await a.generate('selection-proof-newer-generation'), proof = await a.read()
    expect(proof?.selection).toMatchObject({ policy: 'pinned', runId: first.run.id, artifactId: first.artifact.id, hasNewerVersion: true })
    expect(proof?.selection.revision).toBeGreaterThan(pinned.revision)
    expect(proof?.adoption).toEqual(pinProof?.adoption)
    expect(proof?.adoption?.operationId).not.toBe(second.run.commandId)
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(2)
    expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('pinned-newer-metadata.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, workflowId: a.workflowId, nodeId: a.nodeId, first, pinned, pinProof, second, proof, providerRequests: a.f.videoRequests })
  }, 60000)

  it('refuses the existing legacy transferred-history payload without changing native rows or submitting again', async () => {
    const a = await fixture(), original = await a.generate('selection-proof-legacy-source'), beforeFault = await a.read()
    expect(beforeFault?.adoption).toMatchObject({ kind: 'generation', operationId: original.run.commandId })
    if (!beforeFault?.adoption) throw new Error('The real native generation selection proof is missing.')
    const database = new DatabaseSync(a.f.f.databasePath)
    try {
      expect(database.prepare('UPDATE run_events SET payload_json = ? WHERE event_id = ? AND type = ?').run(JSON.stringify({ policy: beforeFault.selection.policy }), beforeFault.adoption.eventId, 'selection.updated').changes).toBe(1)
    } finally { database.close() }
    const before = nativeRows(a.f.f.databasePath), graphBefore = await a.f.getWorkflow(a.workflowId)
    await expect(a.read()).rejects.toMatchObject({ code: 'generation_selection_proof_invalid' })
    const after = nativeRows(a.f.f.databasePath)
    expect(after).toEqual(before)
    expect(await a.f.getWorkflow(a.workflowId)).toEqual(graphBefore)
    expect(await a.f.host.queries.getSelection(a.workflowId, a.nodeId)).toEqual(beforeFault.selection)
    expect(await a.f.host.queries.requireRun(original.run.id)).toEqual(original.run)
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
    expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('legacy-payload-refusal.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, workflowId: a.workflowId, nodeId: a.nodeId, original, beforeFault, legacyPayload: { policy: beforeFault.selection.policy }, refusal: { code: 'generation_selection_proof_invalid', nativeRowsUnchanged: true, nativeGraphUnchanged: true, selectionUnchanged: true, generationNotResubmitted: true }, before, after })
  }, 60000)
})
