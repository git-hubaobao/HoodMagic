import {
  createCanvasPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { CanvasAnnotationEventJournal } from './CanvasAnnotationEventJournal'
import {
  annotationInverse,
  type CanvasAnnotationHistoryEvent,
  integrateCanvasAnnotationHistory,
  recoverCanvasAnnotationHistory,
} from './canvasAnnotationHistory'

const reference = (version: number) => ({ id: 'document', version, sourceRevision: 'source-v1' })
const fixture = (derived = false) => {
  const base = createCanvasPrimaryWorkflow('annotation-history')
  const node: WorkflowVideoGenerationNode = {
    id: 'video-edit',
    type: 'video_generation',
    position: { x: 100, y: 200 },
    data: {
      label: 'Video edit',
      functionMode: 'video_editor',
      generationMode: 'edit',
      prompt: 'Keep the background',
      primarySource: { kind: 'asset', assetId: 'original' },
      duration: 5,
      resolution: '720p',
      ratio: '16:9',
      modelConfigId: 'model-a',
      generateAudio: false,
      watermark: false,
      enableWebSearch: false,
      returnLastFrame: false,
      ...(derived ? {} : { annotationDocument: reference(1) }),
    },
  }
  const before: WorkflowDocument = { ...base, nodes: derived ? [] : [node] }
  const workflow: WorkflowDocument = {
    ...before,
    revision: 1,
    nodes: [{ ...node, data: { ...node.data, annotationDocument: reference(2) } }],
  }
  const event: CanvasAnnotationHistoryEvent = {
    beforeWorkflow: before,
    workflow,
    receipt: { operationId: 'save-1', document: reference(2), materials: [], targetNodeId: node.id, targetRevision: 1 },
  }
  return { before, workflow, node, event }
}
describe('durable annotation semantic history', () => {
  it('restores prompt, bindings and document together while retaining later unrelated parameters', () => {
    const f = fixture()
    const published = f.workflow.nodes[0] as WorkflowVideoGenerationNode
    const annotationPrompt = {
      schemaVersion: 1 as const,
      bindings: [
        {
          bindingId: 'annotation-entry',
          entryId: 'entry',
          frameId: 'frame',
          sourceRevision: 'source-v1',
          timestamp: 2,
        },
      ],
    }
    const prompt = '{{hoodmagic:material-ref:annotation-entry}}新正文'
    const workflow = { ...f.workflow, nodes: [{ ...published, data: { ...published.data, prompt, annotationPrompt } }] }
    const event = { ...f.event, workflow, receipt: { ...f.event.receipt, prompt, annotationPrompt } }
    const latest = {
      ...workflow,
      revision: 4,
      nodes: workflow.nodes.map((node) => ({
        ...node,
        data: { ...node.data, modelConfigId: 'later-model', outputFormat: 'mov' as const },
      })),
    }
    const recovered = recoverCanvasAnnotationHistory(createHistory(latest), [event])
    expect(recovered.conflicts).toEqual([])
    const undone = undoHistory(recovered.history).present.nodes[0]
    expect(undone?.data).toMatchObject({
      prompt: f.node.data.prompt,
      annotationDocument: reference(1),
      modelConfigId: 'later-model',
      outputFormat: 'mov',
    })
    expect(undone?.data).not.toHaveProperty('annotationPrompt')
    expect(redoHistory(undoHistory(recovered.history)).present.nodes).toEqual(latest.nodes)
  })
  it('retains a later local prompt conflict instead of restoring just the document from a unified save', () => {
    const f = fixture()
    const node = f.workflow.nodes[0] as WorkflowVideoGenerationNode
    const annotationPrompt = { schemaVersion: 1 as const, bindings: [] }
    const workflow = {
      ...f.workflow,
      nodes: [{ ...node, data: { ...node.data, prompt: 'remote saved', annotationPrompt } }],
    }
    const event = { ...f.event, workflow, receipt: { ...f.event.receipt, prompt: 'remote saved', annotationPrompt } }
    const live = {
      ...workflow,
      nodes: workflow.nodes.map((node) => ({ ...node, data: { ...node.data, prompt: 'later local' } })),
    }
    const recovered = recoverCanvasAnnotationHistory(createHistory(live), [event])
    expect(recovered.integrated).toEqual([])
    expect(recovered.conflicts).toEqual(['save-1'])
    expect(recovered.history.present).toEqual(live)
  })
  it('merges a live save into latest local prompt and creates one narrow undo', () => {
    const f = fixture()
    const local = {
      ...f.before,
      nodes: [
        {
          ...f.node,
          position: { x: 900, y: 30 },
          data: { ...f.node.data, prompt: 'New local prompt', modelConfigId: 'new-model' },
        },
      ],
    }
    const result = integrateCanvasAnnotationHistory(createHistory(local), f.before, f.event)
    expect(result.history.past).toHaveLength(1)
    const saved = result.history.present.nodes[0] as WorkflowVideoGenerationNode
    expect(saved).toMatchObject({
      position: { x: 900, y: 30 },
      data: { prompt: 'New local prompt', modelConfigId: 'new-model', annotationDocument: reference(2) },
    })
    const undone = undoHistory(result.history)
    expect(undone.present.nodes[0]).toMatchObject({
      data: { prompt: 'New local prompt', modelConfigId: 'new-model', annotationDocument: reference(1) },
    })
    expect(redoHistory(undone).present.nodes).toEqual(result.history.present.nodes)
    expect(result.operationsToSave.length).toBeGreaterThan(0)
  })
  it('reconstructs an unmounted existing-node save without undoing later unrelated settings', () => {
    const f = fixture(),
      node = f.workflow.nodes[0] as WorkflowVideoGenerationNode
    const latest = {
      ...f.workflow,
      revision: 4,
      nodes: [{ ...node, data: { ...node.data, prompt: 'Later prompt' }, position: { x: 12, y: 34 } }],
    }
    const result = recoverCanvasAnnotationHistory(createHistory(latest), [f.event])
    expect(result.integrated).toEqual(['save-1'])
    expect(result.conflicts).toEqual([])
    expect(undoHistory(result.history).present.nodes[0]).toMatchObject({
      position: { x: 12, y: 34 },
      data: { prompt: 'Later prompt', annotationDocument: reference(1) },
    })
    expect(result.history.present).toEqual(latest)
  })
  it('undoes a derived node creation and redoes the same permanent identity', () => {
    const f = fixture(true),
      result = recoverCanvasAnnotationHistory(createHistory(f.workflow), [f.event])
    expect(result.integrated).toEqual(['save-1'])
    const undone = undoHistory(result.history)
    expect(undone.present.nodes).toEqual([])
    expect(redoHistory(undone).present.nodes).toEqual(f.workflow.nodes)
  })
  it('recovers two saves in chronological undo order regardless of receipt delivery order', () => {
    const f = fixture(),
      node = f.workflow.nodes[0] as WorkflowVideoGenerationNode
    const second = {
      ...f.event,
      beforeWorkflow: f.workflow,
      workflow: {
        ...f.workflow,
        revision: 2,
        nodes: [{ ...node, data: { ...node.data, annotationDocument: reference(3) } }],
      },
      receipt: { ...f.event.receipt, operationId: 'save-2', document: reference(3), targetRevision: 2 },
    }
    const result = recoverCanvasAnnotationHistory(createHistory(second.workflow), [second, f.event])
    expect(result.integrated).toEqual(['save-1', 'save-2'])
    expect(result.history.past).toHaveLength(2)
    expect(undoHistory(result.history).present.nodes[0]).toMatchObject({ data: { annotationDocument: reference(2) } })
    expect(undoHistory(undoHistory(result.history)).present.nodes[0]).toMatchObject({
      data: { annotationDocument: reference(1) },
    })
  })
  it('refuses deleted, rebound or modified derived targets instead of recreating them', () => {
    const f = fixture(true),
      node = f.workflow.nodes[0] as WorkflowVideoGenerationNode
    for (const nodes of [
      [],
      [{ ...node, data: { ...node.data, prompt: 'Changed after save' } }],
      [{ ...node, data: { ...node.data, primarySource: { kind: 'asset' as const, assetId: 'another' } } }],
    ]) {
      const present = { ...f.workflow, nodes }
      expect(() => annotationInverse(present, f.event)).toThrow()
      const result = recoverCanvasAnnotationHistory(createHistory(present), [f.event])
      expect(result.integrated).toEqual([])
      expect(result.conflicts).toEqual(['save-1'])
      expect(result.history.present).toEqual(present)
    }
  })
  it('deduplicates persisted receipts across restart and ignores another workflow', () => {
    const f = fixture()
    let saved: string | null = null
    const storage = {
      getItem: () => saved,
      setItem: (_key: string, value: string) => {
        saved = value
      },
    }
    const journal = new CanvasAnnotationEventJournal(storage)
    journal.record(f.event)
    journal.record(f.event)
    expect(journal.pending(f.workflow.id)).toHaveLength(1)
    expect(journal.pending('other')).toEqual([])
    journal.consume(['save-1'])
    const restarted = new CanvasAnnotationEventJournal(storage)
    restarted.record(f.event)
    expect(restarted.pending(f.workflow.id)).toEqual([])
    expect(restarted.hasConsumed('save-1')).toBe(true)
  })
})
