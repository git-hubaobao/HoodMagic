import { reduceCanvasOperations, validateWorkflowArchiveDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { isReferenceTargetHandle } from '../../../workflow/canvasAssetBindings'
import { commitHistory, createHistory, redoHistory, sequenceHistoryPatch, undoHistory } from '../../../workflow/history'
import { toFlowEdges } from '../../../workflow/workflowAdapter'
import { CanvasCommandClient, CanvasCommandOutcomeUnknownError } from './CanvasCommandClient'
import { openingSequence, openingWorkflow } from './sequenceEditorFixture'
import { initiallySelectedClip, moveSequenceClip, sequenceDuration, trimEdit, type Sequence, type SequencePatch } from './sequenceEditorModel'

const sequence = openingSequence.data.sequence
const second = sequence.tracks[0]!.clips[1]!
const patch: SequencePatch = { type: 'sequence_patch', nodeId: openingSequence.id, expectedSequenceRevision: sequence.revision, edits: [{ clipId: second.id, outMs: 4500 }] }

describe('Canvas native timeline', () => {
  it('projects the saved source edges, keeps source audio, and initially selects the second clip', () => {
    expect(validateWorkflowArchiveDocument(openingWorkflow()).ok).toBe(true)
    expect(sequenceDuration(sequence)).toBe(5000)
    expect(initiallySelectedClip(sequence)).toBe(second.id)
    expect(second).toMatchObject({ startMs: 2000, inMs: 2000, outMs: 5000, muted: false })
    expect(toFlowEdges(openingWorkflow().edges)).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: second.source.nodeId, sourceHandle: 'reference-out', target: openingSequence.id, targetHandle: 'sequenceMedia' }),
    ]))
    expect(isReferenceTargetHandle('sequenceMedia')).toBe(false)
  })

  it('keeps the existing right edge on a left trim and clamps against other video tracks and the source', () => {
    expect(trimEdit(sequence, second, 'in', 2600)).toEqual({ clipId: second.id, inMs: 2600, startMs: 2600 })
    expect(trimEdit(sequence, second, 'in', -1000)).toBeUndefined()
    expect(trimEdit(sequence, second, 'in', 5000)).toEqual({ clipId: second.id, inMs: 4999, startMs: 4999 })
    expect(trimEdit(sequence, second, 'out', 12345)).toEqual({ clipId: second.id, outMs: 8000 })
    const adjacent = { ...sequence, tracks: [...sequence.tracks, { id: 'other', kind: 'video' as const, clips: [{ ...second, id: 'third', startMs: 5400 }] }] }
    expect(trimEdit(adjacent, second, 'out', 6500)).toEqual({ clipId: second.id, outMs: 5400 })
  })

  it('moves only the selected named output and never swaps it with the intro', () => {
    const picture = { ...second, muted: true, source: { ...second.source,
      output: { port: 'silentVideo' as const, operationId: 'separate' } } }
    const audio = { ...picture, id: 'audio-output', muted: false, source: { ...picture.source,
      assetId: 'audio-product', output: { port: 'separatedAudio' as const, operationId: 'separate' } } }
    const intro = sequence.tracks[0]!.clips[0]!
    const composed: Sequence = { ...sequence, tracks: [
      { ...sequence.tracks[0]!, clips: [intro, picture] },
      { id: 'sound', kind: 'audio', clips: [audio] },
      { id: 'captions', kind: 'subtitle', clips: [], cues: [{ id: 'caption', startMs: 200, endMs: 700, text: 'Intro' }] },
    ] }
    expect(moveSequenceClip(composed, picture.id, -1)).toBeUndefined()
    expect(moveSequenceClip(composed, intro.id, 1)).toBeUndefined()
    expect(moveSequenceClip(composed, picture.id, 1)).toEqual([{ clipId: picture.id, startMs: 2100 }])
    expect(moveSequenceClip(composed, audio.id, -1)).toEqual([{ clipId: audio.id, startMs: 1900 }])
    expect(moveSequenceClip(sequence, second.id, -1)).toEqual([{ clipId: second.id, startMs: 0 }, { clipId: intro.id, startMs: 3000 }])
  })

  it('undoes and redoes native patches with new revisions and without touching unrelated edits', () => {
    const initial = openingWorkflow()
    const timeline = (document: typeof initial) => {
      const node = document.nodes.find(node => node.id === openingSequence.id)
      if (node?.type !== 'edit_sequence') throw new Error('Missing timeline')
      return node.data.sequence
    }
    const trimmed = reduceCanvasOperations(initial, [patch]).workflow
    const history = commitHistory(createHistory(initial), trimmed, [patch])
    const remoteMove = reduceCanvasOperations(history.present, [{ type: 'move_nodes', positions: { 'video-one': { x: 500, y: 400 } } }]).workflow
    const current = { ...history, present: remoteMove }
    expect(sequenceHistoryPatch(current, 'undo')).toMatchObject({ expectedSequenceRevision: 2, edits: [{ clipId: second.id, outMs: 5000 }] })
    const undone = undoHistory(current)
    expect(timeline(undone.present)).toEqual({ ...sequence, revision: 3 })
    expect(undone.present.nodes[0]?.position).toEqual({ x: 500, y: 400 })
    const redone = redoHistory(undone)
    expect(sequenceDuration(timeline(redone.present))).toBe(4500)
    expect(timeline(redone.present).revision).toBe(4)
    expect(timeline(undoHistory(redone).present)).toEqual({ ...sequence, revision: 5 })
    const agentEdited = reduceCanvasOperations(remoteMove, [{ ...patch, expectedSequenceRevision: 2, edits: [{ clipId: second.id, muted: true }] }]).workflow
    const stale = { ...current, present: agentEdited }
    expect(undoHistory(stale)).toBe(stale)
  })

  it('only reads the original command on uncertainty and recovers when its receipt becomes visible', async () => {
    const initial = openingWorkflow()
    const preview = reduceCanvasOperations(initial, [patch]).workflow
    const receipt = { commandId: 'original-patch', graphRevision: initial.revision + 1, changedNodeIds: [openingSequence.id], changedEdgeIds: [], appliedAt: initial.updatedAt }
    const applied = { ...preview, revision: receipt.graphRevision, appliedCanvasCommands: [receipt] }
    const applyCanvasCommand = vi.fn(async () => { throw new Error('disconnected') })
    const getWorkflowForCanvasItem = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(applied)
    const client = new CanvasCommandClient({ applyCanvasCommand, getWorkflowForCanvasItem }, initial, () => receipt.commandId)
    expect(client.stage(initial, preview, [patch])).toBe(true)
    await expect(client.save(preview, initial.revision)).rejects.toThrow('disconnected')
    await expect(client.save(preview, initial.revision)).rejects.toBeInstanceOf(CanvasCommandOutcomeUnknownError)
    await expect(client.save(preview, initial.revision)).resolves.toEqual(applied)
    expect(getWorkflowForCanvasItem).toHaveBeenCalledTimes(2)
    expect(applyCanvasCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ commandId: receipt.commandId, operations: [patch] }))
  })

  it('refuses to derive a replacement write when the timeline operation journal is missing', async () => {
    const initial = openingWorkflow()
    const applyCanvasCommand = vi.fn()
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial)
    await expect(client.save(reduceCanvasOperations(initial, [patch]).workflow, initial.revision)).rejects.toThrow('revision is stale')
    expect(applyCanvasCommand).not.toHaveBeenCalled()
  })
})
