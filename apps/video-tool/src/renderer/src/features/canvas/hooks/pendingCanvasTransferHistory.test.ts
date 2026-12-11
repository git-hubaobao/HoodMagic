import {
  createCanvasPrimaryWorkflow, reduceCanvasOperations,
  type WorkflowDocument, type WorkflowImageGenerationNode, type WorkflowNode,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { ChatResultCanvasTransferredEvent } from '../../../../../shared/ipc/chatResultCanvasTransfer'
import { createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { CanvasTransferEventJournal } from '../../canvasTransfer/CanvasTransferEventJournal'
import { ChatResultCanvasTransferController, type CanvasTransferUiApi } from '../../canvasTransfer/ChatResultCanvasTransferController'
import { previewPendingCanvasTransferHistory } from './pendingCanvasTransferHistory'

const prompt = (id: string, text: string): WorkflowNode => ({
  id, type: 'prompt', position: { x: 0, y: 0 }, data: { label: id, text },
})
const image = (id: string): WorkflowImageGenerationNode => ({
  id, type: 'image_generation', position: { x: 100, y: 100 },
  data: {
    label: id, prompt: `Accepted ${id}`, modelConfigId: 'historical-model', providerProfileId: 'historical-provider',
    size: '1024x1024', quality: 'high', outputFormat: 'png', count: 4,
    selectedRunId: `V1-run-${id}`, selectedOutputId: `V1-artifact-${id}`,
  },
})
function addition(before: WorkflowDocument, id: string): ChatResultCanvasTransferredEvent {
  const node = image(id)
  const workflow = { ...before, revision: before.revision + 1, nodes: [...before.nodes, node] }
  return {
    beforeWorkflow: before, workflow,
    receipt: {
      operationId: `operation-${id}`, state: 'published', targetWorkspaceItemId: before.projectId,
      targetTitle: before.name, workflowId: before.id, nodeId: id,
      runId: node.data.selectedRunId!, artifactId: node.data.selectedOutputId!, graphRevision: workflow.revision,
    },
  }
}
function conversion() {
  const legacy: WorkflowNode = {
    id: 'legacy', type: 'image_result', position: { x: 0, y: 0 },
    data: {
      name: 'Original imported image',
      binding: { mode: 'pinned', sourceNodeId: 'original-source', runId: 'original-run', artifactId: 'original-artifact' },
    },
  }
  const consumer = image('consumer')
  const edge = {
    id: 'converted-edge', sourceNodeId: legacy.id, sourceHandle: 'image' as const,
    targetNodeId: consumer.id, targetHandle: 'referenceImages' as const, order: 0,
    binding: { mode: 'imported' as const, sourceNodeId: legacy.id, snapshotId: 'snapshot-old', outputId: 'output-old' },
  }
  const before = { ...createCanvasPrimaryWorkflow('target'), nodes: [legacy, consumer], edges: [edge] }
  // Main conversion preserves the old position. A later position change in
  // the frozen publication is independent work, not part of this conversion.
  const node = { ...image(legacy.id), position: structuredClone(legacy.position) }
  const workflow = {
    ...before, revision: 1, nodes: [node, consumer],
    edges: [{ ...edge, binding: { mode: 'follow_active' as const, sourceNodeId: legacy.id } }],
  }
  const event: ChatResultCanvasTransferredEvent = {
    beforeWorkflow: before, workflow,
    receipt: {
      operationId: 'operation-conversion', state: 'published', conversion: true,
      targetWorkspaceItemId: before.projectId, targetTitle: before.name, workflowId: before.id, nodeId: node.id,
      runId: node.data.selectedRunId!, artifactId: node.data.selectedOutputId!, graphRevision: 1,
    },
  }
  return { before, legacy, node, event }
}

function canonicalJsonRoundTrip<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
      : item,
  ))
}

describe('pending transfers captured while Canvas is unmounted', () => {
  it('recovers a canonical-sorted durable event against natural-order loaded JSON with one undo/redo and the original V1 identity', () => {
    const event = addition({ ...createCanvasPrimaryWorkflow('target'), nodes: [prompt('remote', 'Before')] }, 'image-A')
    const node = event.workflow.nodes[1]
    if (node?.type !== 'image_generation') throw new Error('Expected transferred image')
    // The production V1 is independently stored by Main, not fabricated into
    // node.data. Its durable receipt and permanent node identity survive redo.
    delete node.data.selectedRunId
    delete node.data.selectedOutputId
    const persistedEvent = canonicalJsonRoundTrip(event)
    expect(JSON.stringify(persistedEvent.workflow.nodes[1])).not.toBe(JSON.stringify(node))
    const loaded: WorkflowDocument = {
      ...structuredClone(event.workflow), revision: 5, name: 'Latest remote name',
      nodes: [prompt('remote', 'Later remote content'), node, prompt('other', 'Another remote node')],
      viewport: { x: 20, y: 30, zoom: 1.25 },
    }
    const journal = new CanvasTransferEventJournal()
    journal.record(persistedEvent)
    const recovered = previewPendingCanvasTransferHistory(createHistory(loaded), journal.pending(loaded.id))
    expect(recovered.conflicts).toEqual([])
    expect(recovered.integratedOperationIds).toEqual([event.receipt.operationId])
    expect(recovered.history.present).toEqual(loaded)
    expect(recovered.history.past).toHaveLength(1)
    const undone = undoHistory(recovered.history)
    expect(undone.present).toEqual({ ...loaded, nodes: [loaded.nodes[0], loaded.nodes[2]] })
    expect(redoHistory(undone).present).toEqual(loaded)
    expect(recovered.history.pastOperations[0]?.forward).toEqual([
      { type: 'restore_nodes', nodes: [node], insertAt: 1 },
    ])
    expect(persistedEvent.receipt).toEqual(event.receipt)
    expect(persistedEvent.receipt).toMatchObject({
      nodeId: node.id, runId: 'V1-run-image-A', artifactId: 'V1-artifact-image-A',
    })
    journal.consume(recovered.integratedOperationIds)
    expect(journal.record(event)).toBe(false)
    expect(journal.pending(loaded.id)).toEqual([])
  })

  it('root controller journals even another operation with no dialog/Canvas mounted, then first load can undo/redo it once', () => {
    const event = addition(createCanvasPrimaryWorkflow('target'), 'image-A')
    let listener!: Parameters<CanvasTransferUiApi['onChatResultCanvasTransferred']>[0]
    const api = {
      listChatResultCanvasTargets: vi.fn(), addChatResultToCanvas: vi.fn(), getChatResultCanvasTransferReceipt: vi.fn(),
      onChatResultCanvasTransferred: vi.fn((callback: Parameters<CanvasTransferUiApi['onChatResultCanvasTransferred']>[0]) => { listener = callback; return vi.fn() }),
    } satisfies CanvasTransferUiApi
    const journal = new CanvasTransferEventJournal()
    const controller = new ChatResultCanvasTransferController({ api, eventJournal: journal })
    const disconnect = controller.connect()
    listener(event)
    listener(structuredClone(event))
    expect(controller.snapshot()).toMatchObject({ open: false, receipt: undefined, request: undefined })
    expect(journal.pending(event.workflow.id)).toEqual([event])
    const result = previewPendingCanvasTransferHistory(createHistory(event.workflow), journal.pending(event.workflow.id))
    expect(result.integratedOperationIds).toEqual([event.receipt.operationId])
    expect(result.history.past).toHaveLength(1)
    expect(undoHistory(result.history).present.nodes).toEqual([])
    const redone = redoHistory(undoHistory(result.history))
    expect(redone.present.nodes).toEqual(event.workflow.nodes)
    expect(redone.present.nodes[0]?.data).toMatchObject({
      selectedRunId: event.receipt.runId, selectedOutputId: event.receipt.artifactId,
    })
    expect(result.history.pastOperations[0]?.forward).toEqual([
      { type: 'restore_nodes', nodes: event.workflow.nodes, insertAt: 0 },
    ])
    journal.consume(result.integratedOperationIds)
    listener(event)
    expect(journal.pending(event.workflow.id)).toEqual([])
    expect(api.addChatResultToCanvas).not.toHaveBeenCalled()
    disconnect()
  })

  it('rebuilds several additions chronologically while every unrelated current graph/metadata change survives both undos', () => {
    const before = { ...createCanvasPrimaryWorkflow('target'), nodes: [prompt('remote', 'Before')] }
    const first = addition(before, 'image-A')
    const second = addition(first.workflow, 'image-B')
    const current: WorkflowDocument = {
      ...second.workflow, revision: 9, name: 'Latest remote name',
      nodes: [prompt('remote', 'Latest remote text'), ...second.workflow.nodes.slice(1), prompt('other', 'Other remote node')],
      edges: [{ id: 'remote-edge', sourceNodeId: 'remote', sourceHandle: 'text', targetNodeId: 'other', targetHandle: 'prompt', order: 0 }],
      groups: [{ id: 'other-group', name: 'Latest remote group' }],
      viewport: { x: 29, y: 31, zoom: 1.25 },
    }
    const result = previewPendingCanvasTransferHistory(createHistory(current), [second, first, first])
    expect(result.history.present).toEqual(current)
    expect(result.integratedOperationIds).toEqual([first.receipt.operationId, second.receipt.operationId])
    expect(result.conflicts).toEqual([])
    const once = undoHistory(result.history), twice = undoHistory(once)
    expect(once.present.nodes.map((node) => node.id)).toEqual(['remote', 'image-A', 'other'])
    expect(twice.present).toEqual({ ...current, nodes: [current.nodes[0]!, current.nodes[3]!] })
    expect(redoHistory(redoHistory(twice)).present).toEqual(current)
    for (const [index, batch] of result.history.pastOperations.entries()) {
      expect(batch?.forward.every((operation) => operation.type !== 'add_nodes')).toBe(true)
      expect(reduceCanvasOperations(result.history.past[index]!, batch!.forward).workflow.nodes)
        .toEqual(index === 0 ? once.present.nodes : current.nodes)
    }
  })

  it('restores only a conversion and its old connection binding, not later unrelated remote edits', () => {
    const f = conversion()
    const current = {
      ...f.event.workflow, revision: 8, name: 'Latest name',
      nodes: [...f.event.workflow.nodes, prompt('other', 'New remote content')],
      groups: [{ id: 'new-group', name: 'Remote group' }],
    }
    const result = previewPendingCanvasTransferHistory(createHistory(current), [f.event])
    expect(result.history.present).toEqual(current)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes).toEqual([f.legacy, f.before.nodes[1], current.nodes[2]])
    expect(undone.present.edges).toEqual(f.before.edges)
    expect(undone.present.groups).toEqual(current.groups)
    expect(redoHistory(undone).present).toEqual(current)
  })

  it.each(['configuration', 'position', 'V2 selection', 'deleted', 'connection'] as const)(
    'refuses a changed transferred target (%s) without overwriting graph or creating a destructive undo',
    (change) => {
      const event = addition(createCanvasPrimaryWorkflow('target'), 'image-A')
      const current = structuredClone(event.workflow)
      current.revision = 7
      const node = current.nodes[0]!
      if (node.type !== 'image_generation') throw new Error('Expected exact transferred image')
      if (change === 'configuration') node.data.prompt = 'Remote edit after transfer'
      if (change === 'position') node.position.x += 5
      if (change === 'V2 selection') {
        node.data.selectedRunId = 'V2-run'
        node.data.selectedOutputId = 'V2-artifact'
      }
      if (change === 'deleted') current.nodes = []
      if (change === 'connection') {
        current.nodes.push(image('downstream'))
        current.edges.push({
          id: 'new-connection', sourceNodeId: node.id, sourceHandle: 'image',
          targetNodeId: 'downstream', targetHandle: 'referenceImages', order: 0,
        })
      }
      const result = previewPendingCanvasTransferHistory(createHistory(current), [canonicalJsonRoundTrip(event)])
      expect(result.history).toEqual(createHistory(current))
      expect(result.integratedOperationIds).toEqual([])
      expect(result.conflicts).toHaveLength(1)
    },
  )

  it('recovers an independent addition even when an older transferred target now conflicts', () => {
    const first = addition(createCanvasPrimaryWorkflow('target'), 'image-A')
    const second = addition(first.workflow, 'image-B')
    const current = structuredClone(second.workflow)
    current.revision = 8
    const edited = current.nodes[0]
    if (edited?.type !== 'image_generation') throw new Error('Expected first transfer')
    edited.data.prompt = 'Preserve later edited target'
    const result = previewPendingCanvasTransferHistory(createHistory(current), [first, second])
    expect(result.history.present).toEqual(current)
    expect(result.integratedOperationIds).toEqual([second.receipt.operationId])
    expect(result.conflicts[0]?.operationId).toBe(first.receipt.operationId)
    expect(undoHistory(result.history).present.nodes).toEqual([edited])
  })

  it('keeps another Canvas untouched and waits for events published after the loaded graph revision', () => {
    const current = createCanvasPrimaryWorkflow('target')
    const ownFuture = addition(current, 'future')
    const foreign = addition(createCanvasPrimaryWorkflow('other-canvas'), 'foreign')
    const result = previewPendingCanvasTransferHistory(createHistory(current), [foreign, ownFuture])
    expect(result).toEqual({ history: createHistory(current), integratedOperationIds: [], conflicts: [] })
  })

  it('does not consume during repeated/StrictMode preview and persists consumed tombstones across renderer recreation', () => {
    const values = new Map<string, string>()
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
    const event = addition(createCanvasPrimaryWorkflow('target'), 'image-A')
    const journal = new CanvasTransferEventJournal(storage)
    journal.record(event)
    const restored = new CanvasTransferEventJournal(storage)
    const preview = () => previewPendingCanvasTransferHistory(createHistory(event.workflow), restored.pending(event.workflow.id))
    expect(preview().history.past).toHaveLength(1)
    expect(preview().history.past).toHaveLength(1)
    expect(restored.pending(event.workflow.id)).toHaveLength(1)
    restored.consume(preview().integratedOperationIds)
    const restarted = new CanvasTransferEventJournal(storage)
    expect(restarted.hasConsumed(event.receipt.operationId)).toBe(true)
    expect(restarted.record(event)).toBe(false)
    expect(restarted.pending(event.workflow.id)).toEqual([])
    expect([...values.values()].join('')).not.toContain('Accepted image-A')
  })

  it('rejects corrupted/cross-owner events and retains the live inbox when optional storage is unavailable', () => {
    const event = addition(createCanvasPrimaryWorkflow('target'), 'image-A')
    const storage = { getItem: () => '{corrupted', setItem: () => { throw new Error('Storage denied') } }
    const journal = new CanvasTransferEventJournal(storage)
    expect(journal.record({ ...event, receipt: { ...event.receipt, workflowId: 'wrong-workflow' } })).toBe(false)
    expect(journal.record(event)).toBe(true)
    event.workflow.nodes[0]!.position.x = 999
    expect(journal.pending(event.workflow.id)[0]!.workflow.nodes[0]!.position.x).toBe(100)
  })
})
