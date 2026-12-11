import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProductionNativeMediaObservation } from './createProductionNativeMediaObservation'
import type { NativeMediaObservationRequest } from './NativeMediaObservation'
import { createNativeTextVideoAudioChainFixture } from './NativeTextVideoAudioChainFixture'

const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/observation-original-boundaries')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const boundary = {
  deterministicNativeMain: 'Passed',
  details: 'Actual production business ports, configured video adapter, generation host/scheduler/SQLite, production original-reader authorization and controlled artifact path, real local MP4 and native ffmpeg frame extraction. Only provider HTTP and download transports return deterministic content. No Electron or autonomous model is involved.',
  autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
} as const
async function evidence(name: string, value: unknown) {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, name), JSON.stringify(value, null, 2))
}

async function fixture() {
  const f = await createNativeTextVideoAudioChainFixture(); cleanup.push(f.close)
  const graph = await f.getWorkflow(f.canvas.workflowId)
  const created = (await f.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision, nodes: [{ key: 'observation-video', kind: 'video', position: { x: 80, y: 160 }, prompt: 'A blue local paper boat.' }] }, 'observation-boundary-create')).result as CanvasCommandResult
  const nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'observation-video')!.permanentNodeId
  const current = await f.getWorkflow(graph.id)
  const accepted = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: current.revision }, 'observation-boundary-generate')).result as GenerationRun
  await f.host.waitForRun(accepted.id); await f.host.waitForIdle()
  const completed = await f.host.queries.requireRun(accepted.id), artifact = (await f.host.queries.getArtifacts(accepted.id))[0]!
  expect(completed.status).toBe('succeeded')
  const original = await f.video.resolveArtifact(artifact.id, artifact.contentIdentity)
  if (!original) throw new Error('The actual native local MP4 original is missing.')
  const input: NativeMediaObservationRequest = { source: { kind: 'generation_run', id: completed.id, revision: completed.revision }, artifactId: artifact.id, expectedContentHash: artifact.contentIdentity.replace(/^sha256:/u, ''), method: 'video_frames', frameTimesSeconds: [0], scope: { ...f.created, operationId: 'observation-boundary-read' } }
  const service = createProductionNativeMediaObservation({ core: f.core, workflows: f.workflows, projects: f.projects })
  return { f, accepted, completed, artifact, original, input, service }
}

describe('D08 production native media original boundaries', () => {
  it('refuses a temporarily missing real original and observes only that same original after restoration without regeneration', async () => {
    const a = await fixture(), initial = await a.service.observe(a.input)
    expect(initial.observation).toMatchObject({ sourceHash: a.input.expectedContentHash, sourceRevision: a.completed.revision })
    const heldPath = `${a.original.filePath}.observation-test-held`
    await rename(a.original.filePath, heldPath)
    try {
      await expect(a.service.observe(a.input)).rejects.toMatchObject({ code: 'native_observation_original_unavailable', outcome: 'not_executed' })
      expect(await a.f.host.queries.requireRun(a.completed.id)).toEqual(a.completed)
      expect((await a.f.host.queries.getArtifacts(a.completed.id))[0]).toEqual(a.artifact)
    } finally { await rename(heldPath, a.original.filePath) }
    const restored = await a.service.observe(a.input)
    expect(restored.observation).toEqual(initial.observation)
    expect(restored.media).toEqual(initial.media)
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
    expect(await a.f.projects.list('observation', a.f.created.projectId)).toEqual([])
    expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('missing-restored-original.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, input: a.input, accepted: a.accepted, completed: a.completed, artifact: a.artifact, original: a.original, initial: initial.observation, restored: restored.observation, refusal: { code: 'native_observation_original_unavailable', generationNotResubmitted: true, sameOriginalRestored: true }, providerRequests: a.f.videoRequests })
  }, 60000)

  it('rejects the actual earlier accepted-run revision and does not replace it with the current successful revision', async () => {
    const a = await fixture()
    expect(a.completed.revision).toBeGreaterThan(a.accepted.revision)
    const stale: NativeMediaObservationRequest = { ...a.input, source: { ...a.input.source, revision: a.accepted.revision } }
    await expect(a.service.observe(stale)).rejects.toMatchObject({ code: 'native_observation_original_unavailable', outcome: 'not_executed' })
    expect(await a.f.host.queries.requireRun(a.completed.id)).toEqual(a.completed)
    const exact = await a.service.observe(a.input)
    expect(exact.observation).toMatchObject({ sourceHash: a.input.expectedContentHash, sourceRevision: a.completed.revision })
    expect(exact.media[0]).toMatchObject({ sourceRevision: a.completed.revision, sourceHash: a.input.expectedContentHash, requestedFrameTimeSeconds: 0, frameTimeSeconds: 0 })
    expect(a.f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
    expect(await a.f.projects.list('observation', a.f.created.projectId)).toEqual([])
    expect(a.f.f.notCalled).not.toHaveBeenCalled()
    await evidence('stale-actual-run-revision.json', { status: 'Passed', boundary, profileDirectory: a.f.f.root, accepted: a.accepted, completed: a.completed, artifact: a.artifact, stale, exact: exact.observation, refusal: { code: 'native_observation_original_unavailable', frozenRevisionNotSubstituted: true, generationNotResubmitted: true }, providerRequests: a.f.videoRequests })
  }, 60000)
})
