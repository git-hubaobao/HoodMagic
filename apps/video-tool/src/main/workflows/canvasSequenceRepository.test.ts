import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createCanvasPrimaryWorkflow, editSequenceDurationMs, invertCanvasOperations,
  type EditSequenceOutputRef, type CanvasCommandEnvelope, type CanvasOperation, type WorkflowEditSequenceNode, type WorkflowVideoAssetNode } from '@hoodmagic/video-core'
import { WorkflowRepository } from './workflowRepository'

const asset = (id: string): WorkflowVideoAssetNode => ({
  id, type: 'video_asset', position: { x: 0, y: 0 }, data: {
    assetId: `asset-${id}`, assetUrl: `hoodmagic-test://videos/${id}`, name: id, status: 'Active', namespace: 'hoodmagic',
  },
})
const first = asset('first'), second = asset('second')
const facts = (node: WorkflowVideoAssetNode) => ({ nodeId: node.id, assetId: node.data.assetId,
  contentHash: (node.id === first.id ? 'a' : 'b').repeat(64), durationMs: 6000 })

async function fixture() {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const dataDirectory = await mkdtemp(join(tmp, 'timeline-repository-'))
  const resolveSequenceSource = vi.fn(async (_workflow, nodeId: string) => facts(nodeId === first.id ? first : second))
  const resolveSequenceOutput = vi.fn(async (_workflow, nodeId: string, output: EditSequenceOutputRef, current: boolean) => {
    if (current && output.operationId === 'stale') throw new Error('sequence_output_stale')
    const contentHash = (output.port === 'silentVideo' ? 'c' : output.operationId === 'old' ? 'd' : 'e').repeat(64)
    return { nodeId, assetId: `${contentHash}.${output.port === 'silentVideo' ? 'mp4' : 'wav'}`,
      contentHash, durationMs: output.operationId === 'short' && output.port === 'separatedAudio' ? 4000 : 6000, output }
  })
  const repository = new WorkflowRepository({ dataDirectory, canvasMutationBatch: false, frameInputValidation: {
    resolveSequenceSource, resolveSequenceOutput, getAsset: async () => undefined, getRun: async () => undefined, getArtifacts: async () => [],
    verifyAssetIdentity: async () => undefined, verifyArtifactIdentity: async () => undefined,
  } })
  const initial = await repository.getPrimaryWorkflow('sequence-test', (projectId, createdAt) => ({
    ...createCanvasPrimaryWorkflow(projectId, createdAt), nodes: [first, second],
  }))
  const sequenceNode: WorkflowEditSequenceNode = { id: 'draft-timeline', type: 'edit_sequence', position: { x: 450, y: 20 }, data: {
    name: 'Opening', sequence: { id: 'opener', revision: 1, tracks: [{ id: 'picture', kind: 'video', clips: [
      { id: 'one', source: facts(first), startMs: 0, inMs: 0, outMs: 2000, muted: false },
      { id: 'two', source: facts(second), startMs: 2000, inMs: 2000, outMs: 5000, muted: false },
    ] }] },
  } }
  const edges = [first, second].map((node, order) => ({ id: `e-${node.id}`, sourceNodeId: node.id, sourceHandle: 'video' as const,
    targetNodeId: sequenceNode.id, targetHandle: 'sequenceMedia' as const, order }))
  const command: CanvasCommandEnvelope = { commandId: 'native-open', workflowId: initial.id, expectedGraphRevision: initial.revision,
    operations: [{ type: 'add_nodes', nodes: [sequenceNode] }, { type: 'connect_edges', edges }] }
  return { dataDirectory, repository, initial, command, sequenceNode, edges, resolveSequenceSource, resolveSequenceOutput }
}

describe('persisted native edit sequence', () => {
  it('creates a five second editable graph, trims and locally undoes, then cold reads identical originals', async () => {
    const f = await fixture()
    const created = await f.repository.applyCanvasCommand(f.command)
    const nodeId = created.nodeIdentityAssignments[0]!.permanentNodeId
    expect(created.workflow.edges).toMatchObject(f.edges.map(edge => ({ ...edge, targetNodeId: nodeId })))
    const operations: CanvasOperation[] = [{ type: 'sequence_patch', nodeId, expectedSequenceRevision: 1, edits: [{ clipId: 'two', outMs: 4550 }] }]
    const inverse = invertCanvasOperations(created.workflow, operations)
    const apply = (commandId: string, expectedGraphRevision: number, patch: readonly CanvasOperation[]) =>
      f.repository.applyCanvasCommand({ commandId, workflowId: f.initial.id, expectedGraphRevision, operations: patch })
    const edit = await apply('native-trim', created.graphRevision, operations)
    const readSequence = (nodes: readonly unknown[]) => (nodes.find(node => (node as WorkflowEditSequenceNode).id === nodeId) as WorkflowEditSequenceNode).data.sequence
    expect(editSequenceDurationMs(readSequence(edit.workflow.nodes))).toBe(4550)
    await expect(apply('stale-sequence', edit.graphRevision, operations)).rejects.toMatchObject({ name: 'CanvasCommandRejectedError' })
    await expect(apply('stale-graph', created.graphRevision, inverse)).rejects.toMatchObject({ name: 'StaleWorkflowRevisionError' })
    const moved = await apply('unrelated-move', edit.graphRevision, [{ type: 'move_nodes', positions: { [second.id]: { x: 71, y: 15 } } }])
    await apply('native-trim-undo', moved.graphRevision, inverse)
    const cold = new WorkflowRepository({ dataDirectory: f.dataDirectory })
    const restored = await cold.getWorkflow(f.initial.id)
    expect(restored.nodes.find(node => node.id === second.id)?.position).toEqual({ x: 71, y: 15 })
    const recovered = readSequence(restored.nodes)
    expect(recovered).toEqual({ ...f.sequenceNode.data.sequence, revision: 3 })
    expect(editSequenceDurationMs(recovered)).toBe(5000)
    expect((await cold.applyCanvasCommand(f.command)).duplicate).toBe(true)
    expect(f.resolveSequenceSource).toHaveBeenCalledTimes(2)
  })

  it('verifies new source references added to a saved sequence and undoes the track insertion', async () => {
    const f = await fixture()
    const created = await f.repository.applyCanvasCommand(f.command)
    const nodeId = created.nodeIdentityAssignments[0]!.permanentNodeId
    const clip = { id: 'sound', source: facts(first), startMs: 0, inMs: 0, outMs: 1500, muted: false }
    const edit: CanvasOperation = { type: 'sequence_patch', nodeId, expectedSequenceRevision: 1,
      edits: [{ trackId: 'sound', trackKind: 'audio', insertClip: clip }] }
    const command = { workflowId: f.initial.id, expectedGraphRevision: created.graphRevision }
    await expect(f.repository.applyCanvasCommand({ ...command, commandId: 'wrong-hash', operations: [{ ...edit,
      edits: [{ trackId: 'sound', trackKind: 'audio', insertClip: { ...clip, source: { ...clip.source, contentHash: 'c'.repeat(64) } } }],
    }] })).rejects.toThrow()
    const applied = await f.repository.applyCanvasCommand({ ...command, commandId: 'insert-sound', operations: [edit] })
    const read = (graph: typeof created.workflow) => (graph.nodes.find(node => node.id === nodeId) as WorkflowEditSequenceNode).data.sequence
    expect(read(applied.workflow).tracks[1]).toEqual({ id: 'sound', kind: 'audio', clips: [clip] })
    const undone = await f.repository.applyCanvasCommand({ ...command, commandId: 'undo-sound', expectedGraphRevision: applied.graphRevision,
      operations: invertCanvasOperations(created.workflow, [edit]) })
    expect(read(undone.workflow)).toEqual({ ...f.sequenceNode.data.sequence, revision: 3 })
  })

  it('saves a Unicode cue, rejects overlapping cues, and undoes the original track insertion', async () => {
    const f = await fixture()
    const created = await f.repository.applyCanvasCommand(f.command)
    const nodeId = created.nodeIdentityAssignments[0]!.permanentNodeId
    const read = (graph: typeof created.workflow) => (graph.nodes.find(node => node.id === nodeId) as WorkflowEditSequenceNode).data.sequence
    const cue = { id: 'hello', startMs: 750, endMs: 1850, text: '\u4f60\u597d' }
    const patch: CanvasOperation = { type: 'sequence_patch', nodeId, expectedSequenceRevision: 1,
      edits: [{ subtitleTrackId: 'cc', subtitle: { cues: [cue] } }] }
    const command = { workflowId: f.initial.id, expectedGraphRevision: created.graphRevision }
    const applied = await f.repository.applyCanvasCommand({ ...command, commandId: 'cc-1', operations: [patch] })
    const cold = new WorkflowRepository({ dataDirectory: f.dataDirectory })
    expect(read(await cold.getWorkflow(f.initial.id)).tracks[1]?.cues).toEqual([cue])
    await expect(f.repository.applyCanvasCommand({ ...command, commandId: 'cc-invalid', expectedGraphRevision: applied.graphRevision,
      operations: [{ ...patch, expectedSequenceRevision: 2,
        edits: [{ subtitleTrackId: 'cc', subtitle: { cues: [cue, { ...cue, id: 'overlap' }] } }] }] })).rejects.toThrow()
    const undone = await f.repository.applyCanvasCommand({ ...command, commandId: 'cc-undo', expectedGraphRevision: applied.graphRevision,
      operations: invertCanvasOperations(created.workflow, [patch]) })
    expect(read(undone.workflow)).toEqual({ ...f.sequenceNode.data.sequence, revision: 3 })
  })

  it('splits and reorders without introducing new originals, then persists the split inverse', async () => {
    const f = await fixture()
    const created = await f.repository.applyCanvasCommand(f.command)
    const nodeId = created.nodeIdentityAssignments[0]!.permanentNodeId
    const sequence = (workflow: typeof created.workflow) =>
      (workflow.nodes.find(node => node.id === nodeId) as WorkflowEditSequenceNode).data.sequence
    const apply = (commandId: string, graph: typeof created, operations: readonly CanvasOperation[]) =>
      f.repository.applyCanvasCommand({ commandId, workflowId: f.initial.id, expectedGraphRevision: graph.graphRevision, operations })
    const split: CanvasOperation = { type: 'sequence_patch', nodeId, expectedSequenceRevision: 1,
      edits: [{ clipId: 'two', splitAtMs: 3200, newClipId: 'two-right' }] }
    const undoSplit = invertCanvasOperations(created.workflow, [split])
    const applied = await apply('timeline-split', created, [split])
    const clips = sequence(applied.workflow).tracks[0]!.clips
    expect(clips.map(({ id, startMs, inMs, outMs }) => [id, startMs, inMs, outMs])).toEqual([
      ['one', 0, 0, 2000], ['two', 2000, 2000, 3200], ['two-right', 3200, 3200, 5000],
    ])
    expect(clips[1]!.source).toEqual(clips[2]!.source)
    expect(editSequenceDurationMs(sequence(applied.workflow))).toBe(5000)
    await apply('timeline-undo-split', applied, undoSplit)
    const cold = new WorkflowRepository({ dataDirectory: f.dataDirectory })
    expect(sequence(await cold.getWorkflow(f.initial.id))).toEqual({ ...f.sequenceNode.data.sequence, revision: 3 })
    const swapped = await f.repository.applyCanvasCommand({ commandId: 'timeline-swap', workflowId: f.initial.id,
      expectedGraphRevision: applied.graphRevision + 1, operations: [{ type: 'sequence_patch', nodeId,
        expectedSequenceRevision: 3, edits: [{ clipId: 'one', startMs: 3000 }, { clipId: 'two', startMs: 0 }] }] })
    expect(sequence(swapped.workflow).tracks[0]!.clips.map(clip => clip.startMs)).toEqual([3000, 0])
    expect(editSequenceDurationMs(sequence(swapped.workflow))).toBe(5000)
  })

  it('rejects forged identities, bad connections, source overflow and legacy replacements without modifying the graph', async () => {
    const f = await fixture()
    await expect(f.repository.applyCanvasCommand({ ...f.command, commandId: 'not-connected', operations: f.command.operations.slice(0, 1) }))
      .rejects.toMatchObject({ rejection: { code: 'canvas_reference_invalid', field: 'sequence.clips.one.source' } })
    const fake = structuredClone(f.sequenceNode)
    fake.data.sequence = { ...fake.data.sequence, tracks: [{ ...fake.data.sequence.tracks[0]!, clips: [
      { ...fake.data.sequence.tracks[0]!.clips[0]!, source: { ...facts(first), durationMs: 5001 } },
    ] }] }
    await expect(f.repository.applyCanvasCommand({ ...f.command, commandId: 'forged', operations: [{ type: 'add_nodes', nodes: [fake] }, f.command.operations[1]!] }))
      .rejects.toMatchObject({ rejection: { code: 'canvas_reference_invalid', field: 'sequence.clips.one.source' } })
    const created = await f.repository.applyCanvasCommand(f.command)
    const node = created.workflow.nodes.find(({ type }) => type === 'edit_sequence')!
    const input = { workflowId: created.workflow.id, expectedGraphRevision: created.graphRevision }
    await expect(f.repository.applyCanvasCommand({ ...input, commandId: 'overflow', operations: [{ type: 'sequence_patch',
      nodeId: node.id, expectedSequenceRevision: 1, edits: [{ clipId: 'two', outMs: 6100 }] }] })).rejects.toThrow('canvas_graph_invalid')
    await expect(f.repository.saveWorkflow({ expectedRevision: created.graphRevision, workflow: { ...created.workflow,
      nodes: created.workflow.nodes.filter(item => item.id !== node.id), edges: [] } })).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ code: 'sequence_write_requires_command' })]),
    })
    expect((await f.repository.getWorkflow(created.workflow.id)).revision).toBe(created.graphRevision)
  })
})

it('admits paired named output clips once, rejects stale or short adoption atomically, and restores historical bindings on undo', async () => {
  const f = await fixture()
  const originalTimeline = f.sequenceNode
  const [picture] = originalTimeline.data.sequence.tracks
  const intro = { ...picture!, clips: [picture!.clips[0]!] }
  const title = { id: 'titles', kind: 'subtitle' as const, clips: [], cues: [{ id: 'title', startMs: 100, endMs: 3600, text: 'Opening' }] }
  const base = await f.repository.applyCanvasCommand({ ...f.command, operations: [
    { type: 'add_nodes', nodes: [
      { ...originalTimeline, data: { ...originalTimeline.data, sequence: { ...originalTimeline.data.sequence, tracks: [intro, title] } } },
      { id: 'split-draft', type: 'local_media_recipe', position: { x: 200, y: 0 }, data: { name: 'Separate', recipe: { kind: 'separate_av' } } },
    ] },
    { type: 'connect_edges', edges: [f.edges[0]!,
      { id: 'split-input', sourceNodeId: second.id, sourceHandle: 'video', targetNodeId: 'split-draft', targetHandle: 'localMedia', order: 0 },
      { id: 'picture-output', sourceNodeId: 'split-draft', sourceHandle: 'silentVideo', targetNodeId: originalTimeline.id, targetHandle: 'sequencePicture', order: 0 },
      { id: 'audio-output', sourceNodeId: 'split-draft', sourceHandle: 'separatedAudio', targetNodeId: originalTimeline.id, targetHandle: 'sequenceAudio', order: 0 },
    ] },
  ] })
  const [nodeId, splitId] = base.nodeIdentityAssignments.map(assignment => assignment.permanentNodeId) as [string, string]
  const seq = (workflow: typeof base.workflow) => {
    const node = workflow.nodes.find(node => node.id === nodeId)
    if (node?.type !== 'edit_sequence') throw new Error('timeline missing')
    return node.data.sequence
  }
  expect(seq(base.workflow).tracks).toEqual([intro, title])
  const outputInsert = (['silentVideo', 'separatedAudio'] as const).map((port, index) => ({
    clipId: index ? 'sound-cut' : 'picture-cut', trackId: index ? 'sound' : intro.id, port, nodeId: splitId,
    operationId: 'old', startMs: 2000, inMs: 2000, outMs: 5000,
  }))
  const envelope = (commandId: string, workflow: typeof base.workflow, edits: Extract<CanvasOperation, {type:'sequence_patch'}>['edits']): CanvasCommandEnvelope => ({
    commandId, workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{
      type: 'sequence_patch', nodeId, expectedSequenceRevision: seq(workflow).revision, edits,
    }],
  })
  const insert = envelope('insert-outputs', base.workflow, [{ outputInsert }])
  const inserted = await f.repository.applyCanvasCommand(insert)
  expect(seq(inserted.workflow).tracks).toEqual([
    { ...intro, clips: [intro.clips[0], expect.objectContaining({ id: 'picture-cut', muted: true, startMs: 2000, inMs: 2000, outMs: 5000 })] }, title,
    { id: 'sound', kind: 'audio', clips: [expect.objectContaining({ id: 'sound-cut', muted: false, startMs: 2000, inMs: 2000, outMs: 5000 })] },
  ])
  expect(editSequenceDurationMs(seq(inserted.workflow))).toBe(5000)
  const cold = new WorkflowRepository({ dataDirectory: f.dataDirectory })
  expect(await cold.applyCanvasCommand(insert)).toMatchObject({ duplicate: true, graphRevision: inserted.graphRevision })
  expect(seq(await cold.getWorkflow(base.workflow.id))).toEqual(seq(inserted.workflow))
  const adopt = (operationId: string) => envelope(`adopt-${operationId}`, inserted.workflow, [{
    outputAdopt: outputInsert.map(({ clipId }) => ({ clipId, operationId })),
  }])
  await expect(f.repository.applyCanvasCommand(adopt('short'))).rejects.toMatchObject({ rejection: { sequenceIssue: expect.stringContaining('sequence_output_too_short: sound-cut') } })
  await expect(f.repository.applyCanvasCommand(adopt('stale'))).rejects.toMatchObject({ rejection: { sequenceIssue: 'sequence_output_stale' } })
  expect(seq(await cold.getWorkflow(base.workflow.id))).toEqual(seq(inserted.workflow))
  const adopting = adopt('new')
  const planned = await f.repository.prepareCanvasSequenceCommand(inserted.workflow, adopting)
  const applied = await f.repository.applyCanvasCommand(adopting)
  expect(seq(applied.workflow).tracks[2]?.clips[0]).toMatchObject({ id: 'sound-cut', inMs: 2000, outMs: 5000, source: { output: { operationId: 'new' } } })
  const reversed = await f.repository.applyCanvasCommand({ ...adopting, commandId: 'undo-adoption', expectedGraphRevision: applied.graphRevision,
    operations: invertCanvasOperations(inserted.workflow, planned.operations) })
  expect(seq(reversed.workflow).tracks).toEqual(seq(inserted.workflow).tracks)
})
