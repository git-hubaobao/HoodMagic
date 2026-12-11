import { reduceCanvasOperations, sanitizeEditSequenceOutputIntent,
  type CanvasCommandEnvelope, type CanvasOperation, type EditSequenceOutputPort, type WorkflowDocument } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasLegacyAutosave'
import { acknowledgeCanvasHistory, createHistory, redoHistory, sequenceHistoryPatch, undoHistory } from '../../../workflow/history'
import { CanvasCommandClient, CanvasCommandOutcomeUnknownError } from './CanvasCommandClient'
import { openingSequence, openingWorkflow } from './sequenceEditorFixture'
import type { SequencePatch } from './sequenceEditorModel'

const initial: WorkflowDocument = {
  ...openingWorkflow(),
  nodes: [...openingWorkflow().nodes, { id: 'splitter', type: 'local_media_recipe', position: { x: 0, y: 0 },
    data: { name: 'Split', recipe: { kind: 'separate_av' } } }],
  edges: [...openingWorkflow().edges, { id: 'picture-edge', sourceNodeId: 'splitter', sourceHandle: 'silentVideo',
    targetNodeId: openingSequence.id, targetHandle: 'sequencePicture', order: 0 },
  { id: 'audio-edge', sourceNodeId: 'splitter', sourceHandle: 'separatedAudio', targetNodeId: openingSequence.id, targetHandle: 'sequenceAudio', order: 0 }],
}
const source = (port: EditSequenceOutputPort, operationId: string) => {
  const contentHash = (operationId === 'run-one' ? 'c' : 'd').repeat(64)
  return { nodeId: 'splitter', assetId: contentHash + (port === 'silentVideo' ? '.mp4' : '.wav'), contentHash,
    durationMs: 7000, output: { port, operationId } }
}
const insert: SequencePatch = { type: 'sequence_patch', nodeId: openingSequence.id, expectedSequenceRevision: 1,
  edits: [{ outputInsert: [
    { nodeId: 'splitter', port: 'silentVideo', operationId: 'run-one', trackId: 'picture', clipId: 'v', startMs: 5000, inMs: 0, outMs: 3000 },
    { nodeId: 'splitter', port: 'separatedAudio', operationId: 'run-one', trackId: 'audio', clipId: 'a', startMs: 5000, inMs: 0, outMs: 3000 },
  ] }] }

function fixture() {
  let saved = initial
  let loseReply = false
  const apply = vi.fn(async (command: CanvasCommandEnvelope) => {
    expect(command.expectedGraphRevision).toBe(saved.revision)
    const operations: CanvasOperation[] = command.operations.map(operation => {
      if (operation.type !== 'sequence_patch') return operation
      const intent = sanitizeEditSequenceOutputIntent(operation.edits)?.[0]
      if (!intent) return operation
      return 'outputInsert' in intent ? { ...operation, edits: [{ clipChanges: intent.outputInsert.map(item => ({
        trackId: item.trackId, trackKind: item.port === 'silentVideo' ? 'video' : 'audio', insertClip: { id: item.clipId,
          source: source(item.port, item.operationId), startMs: item.startMs, inMs: item.inMs, outMs: item.outMs, muted: item.port === 'silentVideo' },
      })) }] } : { ...operation, edits: [{ clipChanges: intent.outputAdopt.map(item => ({
        clipId: item.clipId, source: source(item.clipId === 'v' ? 'silentVideo' : 'separatedAudio', item.operationId),
      })) }] }
    })
    const result = reduceCanvasOperations(saved, operations)
    const receipt = { commandId: command.commandId, graphRevision: saved.revision + 1, changedNodeIds: [...result.changedNodeIds],
      changedEdgeIds: [...result.changedEdgeIds], appliedAt: saved.updatedAt }
    saved = { ...result.workflow, revision: receipt.graphRevision, appliedCanvasCommands: [...(saved.appliedCanvasCommands ?? []), receipt] }
    if (loseReply) throw new Error('Lost reply')
    return { ok: true as const, result: { ...receipt, workflow: saved, nodeIdentityAssignments: [], duplicate: false } }
  })
  const read = vi.fn(async () => structuredClone(saved))
  let id = 0
  const client = new CanvasCommandClient({ applyCanvasCommand: apply, getWorkflowForCanvasItem: read }, initial, () => `command-${++id}`)
  let history = createHistory(initial)
  const queue = new WorkflowAutosaveQueue(initial, client.saveAcknowledgement, {
    hasPendingCommand: () => Boolean(client.exportPendingCommand()) || client.hasStagedSequenceOutput(),
    onAcknowledged: ack => { history = acknowledgeCanvasHistory(history, ack.workflow, ack.nodeIdentityAssignments, ack.sequenceOutputPatch) },
  })
  const submit = async (patch: SequencePatch) => {
    client.stageSequenceOutput(history.present, patch)
    await queue.flush(history.present)
  }
  const sequence = () => history.present.nodes.find(node => node.type === 'edit_sequence')!.data.sequence
  return { apply, read, client, queue, submit, sequence, history: () => history, saved: () => saved, loseReply: () => { loseReply = true } }
}

it('stages a singleton intent against the confirmed graph and journals resolved insert/adopt for undo and redo', async () => {
  const f = fixture()
  await f.submit(insert)
  expect(f.apply.mock.calls[0]![0].operations).toEqual([insert])
  expect(f.sequence().tracks.flatMap(track => track.clips).slice(-2).map(clip => clip.source.output)).toEqual([
    { port: 'silentVideo', operationId: 'run-one' }, { port: 'separatedAudio', operationId: 'run-one' },
  ])
  const adopt: SequencePatch = { ...insert, expectedSequenceRevision: 2,
    edits: [{ outputAdopt: [{ clipId: 'v', operationId: 'run-two' }, { clipId: 'a', operationId: 'run-two' }] }] }
  await f.submit(adopt)
  expect(f.apply.mock.calls[1]![0].operations).toEqual([adopt])
  const undone = undoHistory(f.history())
  expect(sequenceHistoryPatch(f.history(), 'undo')?.edits).toMatchObject([{ clipChanges: [
    { clipId: 'a', source: source('separatedAudio', 'run-one') }, { clipId: 'v', source: source('silentVideo', 'run-one') },
  ] }])
  expect(sequenceHistoryPatch(undone, 'redo')?.edits).toEqual([{ clipChanges: [
    { clipId: 'v', source: source('silentVideo', 'run-two') }, { clipId: 'a', source: source('separatedAudio', 'run-two') },
  ] }])
  expect(redoHistory(undone).present.nodes.find(node => node.type === 'edit_sequence')?.data.sequence.tracks).toEqual(f.sequence().tracks)
  expect(undoHistory(undone).present.nodes.find(node => node.type === 'edit_sequence')?.data.sequence.tracks).toEqual(openingSequence.data.sequence.tracks)
})

it('recovers a lost reply from the exact command journal without retrying the edit', async () => {
  const f = fixture()
  f.loseReply()
  await expect(f.submit(insert)).rejects.toThrow('Lost reply')
  expect(f.history().present).toEqual(initial)
  const pending = f.client.exportPendingCommand()
  expect(pending?.envelope).toEqual(f.apply.mock.calls[0]![0])
  f.read.mockResolvedValueOnce(initial)
  await expect(f.queue.flush(f.history().present)).rejects.toBeInstanceOf(CanvasCommandOutcomeUnknownError)
  expect(f.client.exportPendingCommand()).toEqual(pending)
  await f.queue.flush(f.history().present)
  expect(f.apply).toHaveBeenCalledTimes(1)
  expect(f.history().present).toEqual(f.saved())
  expect(f.history().past).toHaveLength(1)
  expect(f.client.exportPendingCommand()).toBeUndefined()
})

it('accepts an authoritative late document event for the saved original and releases recovery', async () => {
  const f = fixture()
  f.loseReply()
  await expect(f.submit(insert)).rejects.toThrow('Lost reply')
  const ack = f.client.acceptInFlightCommandDocumentEvent(f.saved())!
  expect(f.queue.acceptAcknowledgement(ack)).toBe(true)
  expect(f.queue.getSnapshot().status).toBe('idle')
  expect(f.client.exportPendingCommand()).toBeUndefined()
  await f.queue.flush(f.history().present)
  expect(f.apply).toHaveBeenCalledTimes(1)
  expect(f.history().past).toHaveLength(1)
})

it('reconciles a retained unresolved command after recreating the client and queue', async () => {
  const f = fixture()
  f.loseReply()
  await expect(f.submit(insert)).rejects.toThrow('Lost reply')
  const restarted = new CanvasCommandClient({ applyCanvasCommand: f.apply, getWorkflowForCanvasItem: f.read }, initial)
  restarted.restorePendingCommand(f.client.exportPendingCommand())
  let history = createHistory(initial)
  const queue = new WorkflowAutosaveQueue(initial, restarted.saveAcknowledgement, {
    hasPendingCommand: () => Boolean(restarted.exportPendingCommand()),
    onAcknowledged: ack => { history = acknowledgeCanvasHistory(history, ack.workflow, ack.nodeIdentityAssignments, ack.sequenceOutputPatch) },
  })
  await queue.flush(history.present)
  expect(f.apply).toHaveBeenCalledOnce()
  expect(history.present).toEqual(f.saved())
  expect(sequenceHistoryPatch(history, 'undo')).toMatchObject({ edits: [{ clipChanges: [{ removeClipId: 'a' }, { removeClipId: 'v' }] }] })
})
