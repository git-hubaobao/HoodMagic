import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { WorkflowDocument, WorkflowEdge } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import type { CanvasLocalMediaReceipt } from '../../shared/ipc/canvasLocalMedia'
import type { CanvasLocalMediaService } from './CanvasLocalMediaService'
import type { AvStartRequest } from './CanvasAvRunJournal'
import { WorkflowInstanceRunner } from './WorkflowInstanceRunner'

const cwd = resolve(process.cwd(), '../..', 'tmp')
const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
const request: AvStartRequest = { workflowId: 'canvas-primary', expectedGraphRevision: 7, nodeId: 'film', operationId: 'named-1', action: { kind: 'run_recipe', name: 'Opening' } }
const auth = async () => {}
const pos = { x: 0, y: 0 }
const videoHash = 'a'.repeat(64), audioHash = 'b'.repeat(64)
const artifacts = [{ role: 'video', contentId: `${videoHash}.mp4`, previewUrl: 'video' }, { role: 'audio', contentId: `${audioHash}.wav`, previewUrl: 'audio' }] as const
const edge = (id: string, sourceNodeId: string, sourceHandle: WorkflowEdge['sourceHandle'], targetNodeId: string, targetHandle: WorkflowEdge['targetHandle']): WorkflowEdge =>
  ({ id, sourceNodeId, sourceHandle, targetNodeId, targetHandle, order: 0 })

async function setup() {
  const dataDirectory = await mkdtemp(join(cwd, 'av-runner-'))
  directories.push(dataDirectory)
  const document = { id: request.workflowId, projectId: 'canvas', revision: 7, nodes: [
    { id: 'source', type: 'video_asset', position: pos, data: { name: 'Video', assetId: 'original', assetUrl: 'local', namespace: 'public', status: 'Active' } },
    { id: 'separator', type: 'local_media_recipe', position: pos, data: { name: 'Separation', recipe: { kind: 'separate_av' } } },
    { id: 'unrelated', type: 'local_media_recipe', position: pos, data: { name: 'Other', recipe: { kind: 'separate_av' } } },
    { id: 'timeline', type: 'edit_sequence', position: pos, data: { name: 'Sequence', sequence: { id: 'sequence', revision: 2, tracks: [{ id: 'picture', kind: 'video', clips: [] }] } } },
    { id: 'film', type: 'local_media_recipe', position: pos, data: { name: 'Film', recipe: { kind: 'render_sequence', width: 640, height: 360, frameRate: { numerator: 24, denominator: 1 } } } },
  ], edges: [edge('input', 'source', 'video', 'separator', 'localMedia'), edge('picture-link', 'separator', 'silentVideo', 'timeline', 'sequencePicture'),
    edge('audio-link', 'separator', 'separatedAudio', 'timeline', 'sequenceAudio'), edge('render-link', 'timeline', 'sequence', 'film', 'localMedia'),
    edge('unrelated-link', 'source', 'video', 'unrelated', 'localMedia')], groups: [] } as unknown as WorkflowDocument
  const receipts = new Map<string, CanvasLocalMediaReceipt>()
  const inspect = async () => {
    const dir = join(dataDirectory, 'workflow-instance-runs')
    return JSON.parse(await readFile(join(dir, (await readdir(dir))[0]!), 'utf8')).entries.at(-1)
  }
  const start = vi.fn<CanvasLocalMediaService['start']>(async (input, actor, authorize) => {
    await authorize()
    expect(actor).toBe('workflow-av:actor')
    expect(await inspect()).toMatchObject({ upstreamDispatched: true, upstream: { operationId: input.operationId } })
    const receipt = { workflowId: input.workflowId, operationId: input.operationId, nodeId: input.nodeId, state: 'running' as const }
    receipts.set(input.operationId, receipt)
    return receipt
  })
  const get = vi.fn<CanvasLocalMediaService['get']>(async (id, _actor, authorize) => {
    await authorize()
    return receipts.get(id.operationId)
  })
  const resolveManagedArtifact = vi.fn<CanvasLocalMediaService['resolveManagedArtifact']>(async (id, role) => ({ contentHash: id.split('.')[0]!, durationMs: role === 'video' ? 5000 : 4999 }))
  const renderPrepared = vi.fn<CanvasLocalMediaService['renderPrepared']>(async (input, _actor, authorize) => {
    await authorize()
    expect(await inspect()).toMatchObject({ lineage: { inputs: [expect.objectContaining({ contentHash: videoHash }), expect.objectContaining({ contentHash: audioHash })] }, renderDispatched: true })
    const receipt = { workflowId: input.workflowId, nodeId: input.nodeId, operationId: input.operationId,
      sequenceRevision: input.action.expectedSequenceRevision, state: 'succeeded' as const, durationMs: 5000,
      artifacts: [{ ...artifacts[0], contentId: `${input.operationId}.mp4` }] }
    receipts.set(input.operationId, receipt)
    return receipt
  })
  const make = () => new WorkflowInstanceRunner({ dataDirectory, resolveInstance: async () => undefined, readWorkflow: async () => document,
    assertOwner: auth, media: { start, get }, avMedia: { start, get, renderPrepared, resolveManagedArtifact, cancel: vi.fn() } })
  const finish = (overrides?: Partial<CanvasLocalMediaReceipt>) => {
    const latest = start.mock.calls.at(-1)![0].operationId
    receipts.set(latest, { ...receipts.get(latest)!, state: 'succeeded', audioStatus: 'extracted', artifacts, current: true, ...overrides })
    return latest
  }
  return { make, start, get, inspect, document, finish, resolveManagedArtifact, renderPrepared }
}

it('journals address and adoption separately, resumes a cold handoff and never visits the unrelated node', async () => {
  const f = await setup()
  const initial = f.make()
  expect(await initial.startCanvasAv(request, 'actor', auth)).toMatchObject({ state: 'running', name: 'Opening', operationId: request.operationId })
  const upstreamOperationId = f.finish()
  expect(await f.inspect()).not.toHaveProperty('lineage')
  const cold = f.make()
  expect(await cold.getCanvasAv(request, 'other actor', auth, true)).toBeUndefined()
  expect(await cold.getCanvasAv(request, 'actor', auth, false)).toMatchObject({ state: 'running', errorCode: 'workflow_av_resume_required' })
  expect(f.renderPrepared).not.toHaveBeenCalled()
  const readDenied = async () => { throw Error('revoked') }
  await expect(cold.getCanvasAv(request, 'actor', readDenied, true)).rejects.toThrow('revoked')
  await expect(cold.getCanvasAv(request, 'actor', auth, true, { ...request, nodeId: 'unrelated' })).rejects.toThrow('local_media_identity_conflict')
  const completed = await cold.getCanvasAv(request, 'actor', auth, true, request)
  expect(completed).toMatchObject({ state: 'succeeded', lineage: { upstreamOperationId, graphRevision: 7, sequenceRevision: 2, inputs: [
    { edgeId: 'picture-link', targetTrack: 'sequencePicture', contentId: artifacts[0].contentId },
    { edgeId: 'audio-link', targetTrack: 'sequenceAudio', contentId: artifacts[1].contentId },
  ] } })
  expect(f.start.mock.calls.map(args => args[0].nodeId)).toEqual(['separator'])
  expect(f.renderPrepared.mock.calls[0]![3].sequence.tracks).toMatchObject([
    { kind: 'video', clips: [{ muted: true, outMs: 5000 }] }, { kind: 'audio', clips: [{ muted: false, outMs: 4999 }] },
  ])
  f.document.revision++
  expect(await f.make().getCanvasAv(request, 'actor', auth, true)).toEqual({ ...completed, current: false })
  expect(f.renderPrepared).toHaveBeenCalledTimes(1)
  expect(await cold.listCanvasAvFilms(request, 'human', auth)).toEqual([{ ...completed, current: false }])
  expect(await cold.listCanvasAvFilms(request, 'actor', auth)).toEqual([{ ...completed, current: false, ownedByHuman: true }])
  expect(await cold.readCanvasAvFilm(request, auth)).toEqual({ name: 'Opening', receipt: { ...completed, current: false } })
  await expect(cold.readCanvasAvFilm({ ...request, nodeId: 'unrelated' }, auth)).rejects.toThrow('local_media_original_unavailable')
  await expect(cold.listCanvasAvFilms(request, 'human', readDenied)).rejects.toThrow('revoked')
})

it.each(['no_audio_track', 'artifact_missing', 'revision_outdated'])('blocks precisely on %s without substituting another receipt', async reason => {
  const f = await setup()
  await f.make().startCanvasAv(request, 'actor', auth)
  f.finish(reason === 'no_audio_track' ? { audioStatus: 'no_track', artifacts: [artifacts[0]] } : undefined)
  if (reason === 'artifact_missing') f.resolveManagedArtifact.mockRejectedValueOnce(new Error('missing'))
  if (reason === 'revision_outdated') f.document.revision++
  expect(await f.make().getCanvasAv(request, 'actor', auth, true)).toMatchObject({ state: 'failed', errorCode: `workflow_av_${reason}` })
  expect(f.start).toHaveBeenCalledTimes(1)
  expect(f.renderPrepared).not.toHaveBeenCalled()
})

it('reports a disconnected upstream before executing, retaining the blocked operation', async () => {
  const f = await setup()
  f.document.edges = f.document.edges.filter(edge => edge.id !== 'input')
  expect(await f.make().startCanvasAv(request, 'actor', auth)).toMatchObject({ state: 'failed', errorCode: 'workflow_av_upstream_not_run' })
  expect(await f.make().getCanvasAv(request, 'actor', auth, true)).toMatchObject({ state: 'failed', errorCode: 'workflow_av_upstream_not_run' })
  expect(f.start).not.toHaveBeenCalled()
})

it.each(['upstream', 'render'] as const)('observes an indeterminate %s dispatch, never retries on read or resume', async stage => {
  const f = await setup()
  const method = stage === 'upstream' ? f.start : f.renderPrepared
  method.mockRejectedValueOnce(new Error('receipt lost'))
  await f.make().startCanvasAv(request, 'actor', auth)
  if (stage === 'render') f.finish()
  expect(await f.make().getCanvasAv(request, 'actor', auth, true)).toMatchObject({ state: 'unknown', errorCode: `workflow_av_${stage}_receipt_unknown` })
  expect(await f.make().getCanvasAv(request, 'actor', auth, true, request)).toMatchObject({ state: 'unknown' })
  await expect(f.make().cancelCanvasAv(request, 'actor', auth)).resolves.toBe(true)
  expect(await f.make().getCanvasAv(request, 'actor', auth, true)).toMatchObject({ state: 'unknown' })
  await expect(f.make().startCanvasAv({ ...request, operationId: 'replacement' }, 'actor', auth)).rejects.toThrow('workflow_av_receipt_pending')
  expect(method).toHaveBeenCalledTimes(1)
})
