import {
  createCanvasPrimaryWorkflow, reduceCanvasOperations,
  type WorkflowDocument, type WorkflowEdge, type WorkflowNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { ChatResultCanvasTransferredEvent } from '../../../../../shared/ipc/chatResultCanvasTransfer'
import { createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { integrateCanvasTransferHistory } from './canvasTransferHistory'

const fixture = () => {
  const before = createCanvasPrimaryWorkflow('canvas-history')
  const node = {
    id: 'node-2',
    type: 'image_generation' as const,
    position: { x: 100, y: 100 },
    data: {
      label: 'Image',
      prompt: 'Original accepted prompt',
      modelConfigId: 'original-model',
      providerProfileId: 'provider',
      size: '1024x1024',
      quality: 'high' as const,
      outputFormat: 'png' as const,
      count: 4,
    },
  }
  const workflow = { ...before, revision: 1, nodes: [node] }
  const event: ChatResultCanvasTransferredEvent = {
    beforeWorkflow: before,
    workflow,
    receipt: {
      operationId: 'operation-A',
      state: 'published',
      targetWorkspaceItemId: before.projectId,
      targetTitle: 'Canvas',
      workflowId: before.id,
      nodeId: node.id,
      runId: 'run-v1',
      artifactId: 'artifact-v1',
      graphRevision: 1,
    },
  }
  return { before, node, event }
}
const promptNode = (id: string, text = id) => ({
  id, type: 'prompt' as const, position: { x: 0, y: 0 }, data: { label: id, text },
})
const promptEdge = (id: string, sourceNodeId: string, targetNodeId: string): WorkflowEdge => ({
  id, sourceNodeId, sourceHandle: 'text', targetNodeId, targetHandle: 'prompt', order: 0,
})
const canonicalRoundtrip = <T,>(value: T): T => JSON.parse(JSON.stringify(value, (_key, item: unknown) =>
  item !== null && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)))
    : item,
))
describe('Canvas transfer and local History/Autosave integration', () => {
  it.each(['graph → V1', 'V1 → roots', 'roots → publication'])(
    'keeps an unrelated committed addition during %s with a pre-insertion acknowledgement',
    (_stage) => {
      const f = fixture()
      const interleaved = promptNode('interleaved-unrelated-node', 'Committed while transfer was publishing')
      const publication: WorkflowDocument = { ...f.event.workflow, revision: 2, nodes: [f.node, interleaved] }
      const event = { ...f.event, workflow: publication, receipt: { ...f.event.receipt, graphRevision: 2 } }
      const result = integrateCanvasTransferHistory(createHistory(f.before), f.before, event)
      expect(result.history.present).toEqual(publication)
      expect(result.operationsToSave).toEqual([])
      const undone = undoHistory(result.history)
      expect(undone.present.nodes).toEqual([interleaved])
      expect(redoHistory(undone).present).toEqual(publication)
      expect(result.history.pastOperations[0]?.inverse).toEqual([{ type: 'remove_nodes', nodeIds: [f.node.id] }])
      expect(result.history.pastOperations[0]?.forward[0]).toMatchObject({
        type: 'restore_nodes', nodes: [{ id: f.node.id }],
      })
      expect(event.receipt).toMatchObject({ runId: 'run-v1', artifactId: 'artifact-v1' })
    },
  )

  it('merges all publication deltas and disjoint local node/edge/group fields without destructive autosave', () => {
    const f = fixture()
    const edited = { ...promptNode('edited', 'Saved text'), groupId: 'shared-group' }
    const consumer = { ...f.node, id: 'consumer' }
    const otherConsumer = { ...f.node, id: 'other-consumer' }
    const remoteDeleted = promptNode('remote-deleted')
    const localDeleted = promptNode('local-deleted')
    const remoteAdded = promptNode('remote-added')
    const localDraft = promptNode('draft:local-only', 'Do not drop this local draft')
    const changedEdge = promptEdge('shared-edge', edited.id, consumer.id)
    const removedEdge = promptEdge('remote-removed-edge', remoteDeleted.id, consumer.id)
    const base: WorkflowDocument = {
      ...f.before,
      nodes: [edited, consumer, otherConsumer, remoteDeleted, localDeleted],
      edges: [changedEdge, removedEdge],
      groups: [
        { id: 'shared-group', name: 'Saved name', color: 'neutral' },
        { id: 'remote-group', name: 'Saved remote group' },
        { id: 'remote-deleted-group', name: 'Remove remotely' },
      ],
    }
    const local: WorkflowDocument = {
      ...base,
      nodes: [
        { ...edited, data: { ...edited.data, text: 'Local unsaved text' } },
        consumer, otherConsumer, remoteDeleted, localDraft,
      ],
      edges: [
        { ...changedEdge, order: 4 }, removedEdge,
        promptEdge('local-edge', localDraft.id, consumer.id),
      ],
      groups: [
        { ...base.groups![0]!, name: 'Local group rename' }, base.groups![1]!, base.groups![2]!,
        { id: 'local-group', name: 'Local new group' },
      ],
      viewport: { x: 10, y: 20, zoom: 0.75 },
    }
    const publication: WorkflowDocument = {
      ...base, revision: 5, name: 'Latest published name',
      nodes: [
        { ...edited, position: { x: 900, y: 250 } }, consumer, otherConsumer, localDeleted,
        f.node, remoteAdded,
      ],
      edges: [
        { ...changedEdge, targetNodeId: otherConsumer.id },
        promptEdge('remote-edge', remoteAdded.id, consumer.id),
      ],
      groups: [
        { ...base.groups![0]!, color: 'blue' }, { ...base.groups![1]!, name: 'Remote group rename' },
        { id: 'new-remote-group', name: 'Remote new group' },
      ],
    }
    const event = { ...f.event, beforeWorkflow: base, workflow: publication }
    const input = createHistory(local)
    const result = integrateCanvasTransferHistory(input, base, event)
    const present = result.history.present
    expect(present.nodes).toEqual([
      { ...edited, position: { x: 900, y: 250 }, data: { ...edited.data, text: 'Local unsaved text' } },
      consumer, otherConsumer, f.node, remoteAdded, localDraft,
    ])
    expect(present.edges).toEqual([
      { ...changedEdge, targetNodeId: otherConsumer.id, order: 4 },
      promptEdge('remote-edge', remoteAdded.id, consumer.id),
      promptEdge('local-edge', localDraft.id, consumer.id),
    ])
    expect(present.groups).toEqual([
      { id: 'shared-group', name: 'Local group rename', color: 'blue' },
      { id: 'remote-group', name: 'Remote group rename' },
      { id: 'new-remote-group', name: 'Remote new group' },
      { id: 'local-group', name: 'Local new group' },
    ])
    expect(present).toMatchObject({ revision: 5, name: publication.name, viewport: local.viewport })
    expect(result.operationsToSave.filter((operation) => operation.type === 'remove_nodes')).toEqual([
      { type: 'remove_nodes', nodeIds: [localDeleted.id] },
    ])
    const saved = reduceCanvasOperations(publication, result.operationsToSave).workflow
    expect(saved.nodes).toEqual(present.nodes)
    expect(saved.edges).toEqual(present.edges)
    expect(saved.groups).toEqual(present.groups)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes).toEqual(present.nodes.filter((node) => node.id !== f.node.id))
    expect(undone.present.edges).toEqual(present.edges)
    expect(undone.present.groups).toEqual(present.groups)
    expect(redoHistory(undone).present).toEqual(present)
    expect(result.history.pastOperations[0]?.inverse).toEqual([{ type: 'remove_nodes', nodeIds: [f.node.id] }])
    expect(input).toEqual(createHistory(local))
    expect(event.workflow).toEqual(publication)
  })

  it('keeps same-receipt-node dirty config and position after graph acknowledgement while publication advances', () => {
    const f = fixture()
    const selected = {
      ...f.node, data: { ...f.node.data, selectedRunId: 'run-v1', selectedOutputId: 'artifact-v1' },
    }
    const acknowledged: WorkflowDocument = { ...f.event.workflow, nodes: [selected] }
    const edited = {
      ...selected, position: { x: 700, y: 200 },
      data: { ...selected.data, prompt: 'A local edit after graph insertion', count: 2 },
    }
    const draft = promptNode('draft:later-local')
    const local: WorkflowDocument = { ...acknowledged, nodes: [edited, draft] }
    const interleaved = promptNode('later-remote')
    const publication: WorkflowDocument = {
      ...acknowledged, revision: 4,
      nodes: [{ ...selected, groupId: 'remote-group' }, interleaved],
      groups: [{ id: 'remote-group', name: 'Group created during publication' }],
    }
    const event = { ...f.event, workflow: publication }
    const result = integrateCanvasTransferHistory(createHistory(local), acknowledged, event)
    expect(result.history.present.nodes).toEqual([{ ...edited, groupId: 'remote-group' }, interleaved, draft])
    expect(result.operationsToSave.some((operation) => operation.type === 'remove_nodes')).toBe(false)
    const saved = reduceCanvasOperations(publication, result.operationsToSave).workflow
    expect(saved.nodes).toEqual(result.history.present.nodes)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes).toEqual([interleaved, draft])
    expect(undone.present.groups).toEqual(publication.groups)
    expect(redoHistory(undone).present.nodes[0]).toEqual({ ...edited, groupId: 'remote-group' })
    expect(result.history.pastOperations[0]?.forward[0]).toMatchObject({
      type: 'restore_nodes', nodes: [{ id: f.node.id, data: { selectedRunId: 'run-v1', selectedOutputId: 'artifact-v1' } }],
    })
  })

  it('conversion undo reverses only Main handles/bindings, keeping publication/local endpoints, edge order, nodes and groups', () => {
    const f = fixture()
    const legacy: WorkflowNode = {
      id: f.node.id, type: 'image_result', position: f.node.position, groupId: 'legacy-group',
      data: {
        name: 'Original',
        binding: { mode: 'pinned', sourceNodeId: 'old-source', runId: 'old-run', artifactId: 'old-artifact' },
      },
    }
    const consumer = { ...f.node, id: 'consumer' }
    const otherConsumer = { ...f.node, id: 'other-consumer' }
    const prompt = promptNode('consumer-prompt', 'Saved')
    const oldEdge: WorkflowEdge = {
      id: 'converted-edge', sourceNodeId: legacy.id, sourceHandle: 'image',
      targetNodeId: consumer.id, targetHandle: 'referenceImages', order: 0,
      binding: { mode: 'imported', sourceNodeId: legacy.id, snapshotId: 'old-snapshot', outputId: 'old-output' },
    }
    const removed = { ...oldEdge, id: 'remote-removed-incident-edge' }
    const base: WorkflowDocument = {
      ...f.before, nodes: [legacy, consumer, otherConsumer, prompt], edges: [oldEdge, removed],
      groups: [{ id: 'legacy-group', name: 'Saved group' }],
    }
    const local: WorkflowDocument = {
      ...base,
      nodes: [
        { ...legacy, position: { x: 600, y: 900 } }, consumer, otherConsumer,
        { ...prompt, data: { ...prompt.data, text: 'Local unsaved prompt' } },
      ],
      edges: [{ ...oldEdge, order: 7 }, removed],
    }
    const remoteAdded = promptNode('remote-added')
    const publication: WorkflowDocument = {
      ...base, revision: 6,
      nodes: [{ ...f.node, groupId: 'remote-group' }, consumer, otherConsumer, prompt, remoteAdded],
      edges: [
        { ...oldEdge, targetNodeId: otherConsumer.id, binding: { mode: 'follow_active', sourceNodeId: legacy.id } },
        { ...oldEdge, id: 'new-incident-edge', binding: { mode: 'follow_active', sourceNodeId: legacy.id } },
        promptEdge('new-unrelated-edge', remoteAdded.id, consumer.id),
      ],
      groups: [{ id: 'legacy-group', name: 'Published rename' }, { id: 'remote-group', name: 'New remote group' }],
    }
    const event = { ...f.event, beforeWorkflow: base, workflow: publication, receipt: { ...f.event.receipt, conversion: true } }
    const result = integrateCanvasTransferHistory(createHistory(local), base, event)
    const present = result.history.present
    expect(present.nodes[0]).toEqual({ ...f.node, position: { x: 600, y: 900 }, groupId: 'remote-group' })
    expect(present.nodes.at(-1)).toEqual(remoteAdded)
    expect(present.nodes.find((node) => node.id === prompt.id)?.data).toMatchObject({ text: 'Local unsaved prompt' })
    expect(present.edges[0]).toEqual({ ...publication.edges[0]!, order: 7 })
    const saved = reduceCanvasOperations(publication, result.operationsToSave).workflow
    expect(saved.nodes).toEqual(present.nodes)
    expect(saved.edges).toEqual(present.edges)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes[0]).toEqual({ ...legacy, position: { x: 600, y: 900 }, groupId: 'remote-group' })
    expect(undone.present.nodes.slice(1)).toEqual(present.nodes.slice(1))
    expect(undone.present.edges).toEqual([
      { ...oldEdge, targetNodeId: otherConsumer.id, order: 7 }, ...present.edges.slice(1),
    ])
    expect(undone.present.groups).toEqual(publication.groups)
    expect(redoHistory(undone).present).toEqual(present)
    expect(result.history.pastOperations[0]?.inverse.map((operation) => operation.type)).toEqual([
      'replace_nodes', 'replace_edges',
    ])
    expect(result.history.pastOperations[0]?.inverse[1]).toEqual({
      type: 'replace_edges', edges: [{ ...oldEdge, targetNodeId: otherConsumer.id, order: 7 }],
    })
  })

  it('loaded publication conversion undo also keeps connections independently added/removed during publication', () => {
    const f = fixture()
    const legacy: WorkflowNode = {
      id: f.node.id, type: 'image_result', position: f.node.position,
      data: {
        name: 'Original',
        binding: { mode: 'pinned', sourceNodeId: 'old-source', runId: 'old-run', artifactId: 'old-artifact' },
      },
    }
    const consumer = { ...f.node, id: 'consumer' }
    const oldEdge: WorkflowEdge = {
      id: 'converted-edge', sourceNodeId: legacy.id, sourceHandle: 'image',
      targetNodeId: consumer.id, targetHandle: 'referenceImages', order: 0,
      binding: { mode: 'imported', sourceNodeId: legacy.id, snapshotId: 'old-snapshot', outputId: 'old-output' },
    }
    const before = { ...f.before, nodes: [legacy, consumer], edges: [oldEdge, { ...oldEdge, id: 'removed-later' }] }
    const remote = promptNode('remote-added')
    const converted = { ...f.node, position: { x: 900, y: 300 }, groupId: 'new-group' }
    const publication: WorkflowDocument = {
      ...f.event.workflow, revision: 4, nodes: [converted, consumer, remote],
      edges: [
        { ...oldEdge, order: 3, binding: { mode: 'follow_active', sourceNodeId: legacy.id } },
        { ...oldEdge, id: 'new-later', binding: { mode: 'follow_active', sourceNodeId: legacy.id } },
        promptEdge('new-unrelated', remote.id, consumer.id),
      ],
      groups: [{ id: 'new-group', name: 'Published group' }],
    }
    const event = { ...f.event, beforeWorkflow: before, workflow: publication, receipt: { ...f.event.receipt, conversion: true } }
    const result = integrateCanvasTransferHistory(createHistory(publication), publication, event)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes).toEqual([{ ...legacy, position: converted.position, groupId: converted.groupId }, consumer, remote])
    expect(undone.present.edges).toEqual([{ ...oldEdge, order: 3 }, ...publication.edges.slice(1)])
    expect(undone.present.groups).toEqual(publication.groups)
    expect(redoHistory(undone).present).toEqual(publication)
    expect(result.operationsToSave).toEqual([])
  })

  it.each(['node', 'edge', 'group'] as const)(
    'fails closed for a same-field %s conflict introduced after beforeWorkflow without mutating either graph',
    (kind) => {
      const f = fixture()
      const prompt = promptNode('conflicting-prompt', 'Saved')
      const consumer = { ...f.node, id: 'consumer' }
      const edge = promptEdge('conflicting-edge', prompt.id, consumer.id)
      const base: WorkflowDocument = {
        ...f.before, nodes: [prompt, consumer], edges: [edge], groups: [{ id: 'conflicting-group', name: 'Saved' }],
      }
      const local = structuredClone(base)
      const publication: WorkflowDocument = { ...structuredClone(base), revision: 3, nodes: [prompt, consumer, f.node] }
      if (kind === 'node') {
        local.nodes[0] = { ...prompt, data: { ...prompt.data, text: 'Local' } }
        publication.nodes[0] = { ...prompt, data: { ...prompt.data, text: 'Remote' } }
      } else if (kind === 'edge') {
        local.edges[0] = { ...edge, order: 2 }
        publication.edges[0] = { ...edge, order: 4 }
      } else {
        local.groups = [{ id: 'conflicting-group', name: 'Local' }]
        publication.groups = [{ id: 'conflicting-group', name: 'Remote' }]
      }
      const input = createHistory(local)
      const frozenInput = structuredClone(input)
      const event = { ...f.event, beforeWorkflow: base, workflow: publication }
      const frozenEvent = structuredClone(event)
      expect(() => integrateCanvasTransferHistory(input, base, event)).toThrow('Stale workflow revision')
      expect(input).toEqual(frozenInput)
      expect(event).toEqual(frozenEvent)
    },
  )

  it.each(['remote-deletion', 'local-deletion'] as const)('does not silently drop a dirty node in an edit versus %s conflict', (kind) => {
    const f = fixture()
    const prompt = promptNode('edit-delete-conflict', 'Saved')
    const base = { ...f.before, nodes: [prompt] }
    const local = { ...base, nodes: kind === 'local-deletion' ? [] : [{ ...prompt, data: { ...prompt.data, text: 'Local' } }] }
    const publication = {
      ...f.event.workflow, revision: 3,
      nodes: kind === 'remote-deletion' ? [f.node] : [{ ...prompt, data: { ...prompt.data, text: 'Remote' } }, f.node],
    }
    expect(() => integrateCanvasTransferHistory(createHistory(local), base, { ...f.event, beforeWorkflow: base, workflow: publication }))
      .toThrow('Stale workflow revision')
  })

  it('handles a canonical sorted frozen publication with identical-value hydrated local nodes', () => {
    const f = fixture()
    const prompt = promptNode('roundtrip-prompt', 'Saved')
    const base = { ...f.before, nodes: [prompt] }
    const local = { ...base, nodes: [{ ...prompt, data: { ...prompt.data, text: 'Local unsaved text' } }] }
    const remote = promptNode('remote-added')
    const event = canonicalRoundtrip({
      ...f.event, beforeWorkflow: base,
      workflow: { ...base, revision: 5, nodes: [{ ...prompt, position: { x: 90, y: 40 } }, f.node, remote] },
    })
    const result = integrateCanvasTransferHistory(createHistory(local), base, event)
    expect(result.history.present.nodes).toEqual([
      { ...local.nodes[0]!, position: { x: 90, y: 40 } }, f.node, remote,
    ])
    expect(reduceCanvasOperations(event.workflow, result.operationsToSave).workflow.nodes).toEqual(result.history.present.nodes)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes).toEqual(result.history.present.nodes.filter((node) => node.id !== f.node.id))
    expect(redoHistory(undone).present).toEqual(result.history.present)
  })

  it('keeps missing/undefined distinct and false/zero values when disjoint fields merge', () => {
    const f = fixture()
    const prompt = promptNode('source')
    const consumer = { ...f.node, id: 'consumer' }
    const video = {
      id: 'other-video', type: 'video_generation' as const, position: { x: 0, y: 0 },
      data: {
        label: 'Video', resolution: '720p' as const, ratio: '16:9' as const, duration: 5,
        generateAudio: true, enableWebSearch: false, watermark: false, returnLastFrame: false, seed: undefined,
      },
    }
    const edge = { ...promptEdge('edge', prompt.id, consumer.id), order: 3 }
    const base = { ...f.before, nodes: [prompt, consumer, video], edges: [edge] }
    const { seed: _seed, ...withoutSeed } = video.data
    const local = {
      ...base, nodes: [prompt, consumer, { ...video, data: { ...withoutSeed, generateAudio: false } }],
      edges: [{ ...edge, order: 0 }],
    }
    const publication = {
      ...base, revision: 3,
      nodes: [prompt, consumer, { ...video, data: { ...video.data, duration: 8 } }, f.node],
      edges: [{ ...edge, targetNodeId: f.node.id }],
    }
    const result = integrateCanvasTransferHistory(createHistory(local), base, { ...f.event, beforeWorkflow: base, workflow: publication })
    const merged = { ...edge, order: 0, targetNodeId: f.node.id }
    expect(result.history.present.edges).toEqual([merged])
    expect(result.history.present.nodes[2]?.data).toEqual({ ...withoutSeed, generateAudio: false, duration: 8 })
    expect(Object.hasOwn(result.history.present.nodes[2]!.data, 'seed')).toBe(false)
    const saved = reduceCanvasOperations(publication, result.operationsToSave).workflow
    expect(saved.edges).toEqual([merged])
    expect(saved.nodes).toEqual(result.history.present.nodes)
    const undone = undoHistory(result.history)
    expect(undone.present.edges).toEqual([])
    expect(redoHistory(undone).present.edges).toEqual([merged])
  })

  it('does not combine independently reordered or edited configuration arrays', () => {
    const f = fixture()
    const recipe = {
      version: 1 as const, source: 'chat_result' as const, missingFields: ['prompt', 'size'], inputs: [],
    }
    const other = { ...f.node, id: 'other', data: { ...f.node.data, transferRecipe: recipe } }
    const base = { ...f.before, nodes: [other] }
    const local = {
      ...base, nodes: [{ ...other, data: { ...other.data, transferRecipe: { ...recipe, missingFields: ['size', 'prompt'] } } }],
    }
    const publication = {
      ...base, revision: 3, nodes: [
        { ...other, data: { ...other.data, transferRecipe: { ...recipe, missingFields: ['size'] } } }, f.node,
      ],
    }
    expect(() => integrateCanvasTransferHistory(createHistory(local), base, { ...f.event, beforeWorkflow: base, workflow: publication }))
      .toThrow('same node')
  })

  it('never mixes a dirty legacy configuration into the new converted generation schema', () => {
    const f = fixture()
    const legacy: WorkflowNode = {
      id: f.node.id, type: 'image_result', position: f.node.position,
      data: {
        name: 'Original',
        binding: { mode: 'pinned', sourceNodeId: 'old-source', runId: 'old-run', artifactId: 'old-artifact' },
      },
    }
    const base = { ...f.before, nodes: [legacy] }
    const local = { ...base, nodes: [{ ...legacy, data: { ...legacy.data, name: 'Unsaved local rename' } }] }
    const event = { ...f.event, beforeWorkflow: base, receipt: { ...f.event.receipt, conversion: true } }
    const input = createHistory(local)
    expect(() => integrateCanvasTransferHistory(input, base, event)).toThrow('same node')
    expect(input.present).toEqual(local)
    expect(input.past).toEqual([])
  })

  it('fails closed rather than discard a publication connection to a locally removed node', () => {
    const f = fixture()
    const prompt = promptNode('locally-removed')
    const base = { ...f.before, nodes: [prompt] }
    const local = { ...base, nodes: [] }
    const publication = {
      ...base, revision: 3, nodes: [prompt, f.node],
      edges: [promptEdge('remote-added-edge', prompt.id, f.node.id)],
    }
    expect(() => integrateCanvasTransferHistory(createHistory(local), base, { ...f.event, beforeWorkflow: base, workflow: publication }))
      .toThrow('pending connection references a removed node')
  })

  it('creates an undo entry when the Canvas first loads after the transfer without reverting later remote content', () => {
    const f = fixture()
    const remote = {
      id: 'unrelated-remote-node', type: 'prompt' as const, position: { x: 0, y: 0 },
      data: { label: 'Remote', text: 'A later remote edit, not a Chat draft' },
    }
    const loaded = {
      ...f.event.workflow, revision: 5, name: 'Later remote name', nodes: [remote, f.node],
      groups: [{ id: 'remote-group', name: 'Later remote group' }], viewport: { x: 20, y: 30, zoom: 1.25 },
    }
    const result = integrateCanvasTransferHistory(createHistory(loaded), loaded, f.event)
    expect(result.history.present).toEqual(loaded)
    expect(result.history.past).toHaveLength(1)
    const undone = undoHistory(result.history)
    expect(undone.present).toMatchObject({
      revision: 5, name: loaded.name, nodes: [remote], groups: loaded.groups, viewport: loaded.viewport,
    })
    expect(redoHistory(undone).present).toEqual(loaded)
    expect(result.history.pastOperations[0]?.forward[0]?.type).toBe('restore_nodes')
    expect(result.operationsToSave).toEqual([])
  })

  it('records one undoable addition with permanent identities and restore_nodes redo', () => {
    const f = fixture()
    const result = integrateCanvasTransferHistory(createHistory(f.before), f.before, f.event)
    expect(result.history.past).toHaveLength(1)
    expect(undoHistory(result.history).present.nodes).toHaveLength(0)
    expect(redoHistory(undoHistory(result.history)).present.nodes[0]!.id).toBe(f.node.id)
    expect(result.history.pastOperations[0]!.forward[0]!.type).toBe('restore_nodes')
    expect(result.operationsToSave).toEqual([])
  })
  it('retains unrelated dirty edits and undo removes only the transferred node', () => {
    const f = fixture()
    const prompt = {
      id: 'node-1',
      type: 'prompt' as const,
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'Saved prompt' },
    }
    const base = { ...f.before, nodes: [prompt] }
    const local: WorkflowDocument = {
      ...base,
      nodes: [{ ...prompt, data: { ...prompt.data, text: 'Unsent local edit' } }],
    }
    const event = { ...f.event, beforeWorkflow: base, workflow: { ...f.event.workflow, nodes: [prompt, f.node] } }
    const result = integrateCanvasTransferHistory(createHistory(local), base, event)
    expect(result.history.present.nodes[0]!.data).toMatchObject({ text: 'Unsent local edit' })
    expect(undoHistory(result.history).present.nodes).toEqual(local.nodes)
    expect(reduceCanvasOperations(event.workflow, result.operationsToSave).workflow.nodes).toEqual(
      result.history.present.nodes,
    )
  })
  it('refuses conflicting edits instead of overwriting another author', () => {
    const f = fixture()
    const prompt = {
      id: 'node-1',
      type: 'prompt' as const,
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'Original' },
    }
    const base = { ...f.before, nodes: [prompt] }
    const local = { ...base, nodes: [{ ...prompt, data: { ...prompt.data, text: 'Local' } }] }
    const remote = { ...base, nodes: [{ ...prompt, data: { ...prompt.data, text: 'Remote' } }] }
    const event = {
      ...f.event,
      beforeWorkflow: remote,
      workflow: { ...f.event.workflow, nodes: [...remote.nodes, f.node] },
    }
    expect(() => integrateCanvasTransferHistory(createHistory(local), base, event)).toThrow('Stale workflow revision')
  })
  it('merges unrelated group renames while preserving a single undoable transfer', () => {
    const f = fixture()
    const groups = [
      { id: 'local-group', name: 'Local original' },
      { id: 'remote-group', name: 'Remote original' },
    ]
    const base = { ...f.before, groups }
    const local = { ...base, groups: [{ ...groups[0]!, name: 'Local edit' }, groups[1]!] }
    const remote = { ...base, groups: [groups[0]!, { ...groups[1]!, name: 'Remote edit' }] }
    const event = { ...f.event, beforeWorkflow: remote, workflow: { ...f.event.workflow, groups: remote.groups } }
    const result = integrateCanvasTransferHistory(createHistory(local), base, event)
    expect(result.history.present.groups).toEqual(
      expect.arrayContaining([
        { id: 'local-group', name: 'Local edit' },
        { id: 'remote-group', name: 'Remote edit' },
      ]),
    )
    expect(undoHistory(result.history).present.groups).toEqual(result.history.present.groups)
  })
  it('refuses concurrent edits to the same group', () => {
    const f = fixture()
    const base = { ...f.before, groups: [{ id: 'group-A', name: 'Original' }] }
    const local = { ...base, groups: [{ id: 'group-A', name: 'Local' }] }
    const remote = { ...base, groups: [{ id: 'group-A', name: 'Remote' }] }
    const event = { ...f.event, beforeWorkflow: remote, workflow: { ...f.event.workflow, groups: remote.groups } }
    expect(() => integrateCanvasTransferHistory(createHistory(local), base, event)).toThrow('same group')
  })
  it('undo and redo restore a converted node and its exact imported connection binding', () => {
    const f = fixture()
    const legacy = {
      id: f.node.id,
      type: 'image_result' as const,
      position: f.node.position,
      data: {
        name: 'Original',
        binding: { mode: 'pinned' as const, sourceNodeId: 'old-node', runId: 'old-run', artifactId: 'old-artifact' },
      },
    }
    const consumer = { ...f.node, id: 'consumer' }
    const oldEdge = {
      id: 'edge-A',
      sourceNodeId: legacy.id,
      sourceHandle: 'image' as const,
      targetNodeId: consumer.id,
      targetHandle: 'referenceImages' as const,
      order: 0,
      binding: {
        mode: 'imported' as const,
        sourceNodeId: legacy.id,
        snapshotId: 'old-snapshot',
        outputId: 'old-output',
      },
    }
    const before = { ...f.before, nodes: [legacy, consumer], edges: [oldEdge] }
    const newEdge = { ...oldEdge, binding: { mode: 'follow_active' as const, sourceNodeId: legacy.id } }
    const event = {
      ...f.event,
      beforeWorkflow: before,
      workflow: { ...f.event.workflow, nodes: [f.node, consumer], edges: [newEdge] },
      receipt: { ...f.event.receipt, conversion: true },
    }
    const integrated = integrateCanvasTransferHistory(createHistory(before), before, event).history
    const undone = undoHistory(integrated)
    expect(undone.present.nodes).toEqual(before.nodes)
    expect(undone.present.edges).toEqual(before.edges)
    const redone = redoHistory(undone)
    expect(redone.present.nodes[0]).toEqual(f.node)
    expect(redone.present.edges).toEqual([newEdge])
  })
})
