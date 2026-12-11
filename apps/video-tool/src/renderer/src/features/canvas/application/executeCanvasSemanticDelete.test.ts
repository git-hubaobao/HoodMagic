import type { AssetItem } from '@hoodmagic/video-core'
import {
  createPrimaryWorkflow,
  createStoryboardRowEdge,
  invertCanvasOperations,
  reduceCanvasOperations,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowStoryboardSourceNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  commitHistory,
  createHistory,
  rebaseCanvasHistoryOperations,
  redoHistory,
  undoHistory,
} from '../../../workflow/history'
import { bindCanvasMaterials } from './canvasMaterialBinding'

import type { CommitCanvasDocument } from './canvasSemanticOperations'
import { executeCanvasSemanticDelete } from './executeCanvasSemanticDelete'

const groupedWorkflow = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('semantic-group-delete', '2026-08-25T00:00:00.000Z')
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => ({ ...node, groupId: 'group-1' })),
    groups: [{ id: 'group-1', name: '产品开场镜头' }],
  }
}

describe('executeCanvasSemanticDelete', () => {
  it('deletes selected connected nodes and selected incident edges once and restores the complete transaction', () => {
    const seed = groupedWorkflow()
    const originalPrompt = seed.nodes.find(node => node.type === 'prompt')!
    const { groupId: _promptGroup, ...plainPrompt } = originalPrompt
    const { groupId: _videoGroup, ...plainVideo } = seed.nodes.find(node => node.type === 'video_generation')!
    const extraPrompt = { ...plainPrompt, id: 'kept-prompt' }
    const extraVideo = { ...plainVideo, id: 'kept-video' }
    const independentEdge = { ...seed.edges[0]!, id: 'separately-selected-edge', sourceNodeId: extraPrompt.id, targetNodeId: extraVideo.id }
    const workflow: WorkflowDocument = { ...seed, nodes: [...seed.nodes, extraPrompt, extraVideo], edges: [...seed.edges, independentEdge] }
    const commitDocument = vi.fn<CommitCanvasDocument>(() => true)
    expect(executeCanvasSemanticDelete({ command: { type: 'delete-selection' }, workflow, commitDocument,
      selectedNodeIds: new Set([originalPrompt.id]), selectedEdgeIds: new Set(workflow.edges.map(edge => edge.id)) })).toBe(true)
    const [next, operations] = commitDocument.mock.calls[0]!
    expect(commitDocument).toHaveBeenCalledTimes(1)
    expect(next.edges).toEqual([])
    expect(next.nodes.filter(node => node.id.startsWith('kept-'))).toEqual([extraPrompt, extraVideo])
    expect(operations.filter(operation => operation.type === 'disconnect_edges')).toEqual([{ type: 'disconnect_edges', edgeIds: [independentEdge.id] }])
    const history = commitHistory(createHistory(workflow), next, operations)
    const inverse = history.pastOperations[0]!.inverse
    expect(reduceCanvasOperations(next, inverse).workflow).toEqual(workflow)
    const restored = undoHistory(history)
    expect(restored.present).toEqual(workflow)
    const redone = redoHistory(restored)
    expect(redone.present).toEqual(next)
    expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(next)
    expect(JSON.parse(JSON.stringify(redone.present))).toEqual(next)
  })

  it.each(['delete-node', 'delete-selection'] as const)(
    'clears storyboard inputs through the real %s entry while preserving results, independent inputs and exact undo',
    (type) => {
      const seed = createPrimaryWorkflow('semantic-storyboard-delete', '2026-10-23T00:00:00.000Z')
      const video = seed.nodes.find((node) => node.type === 'video_generation')
      if (!video || video.type !== 'video_generation') throw new Error('Expected video fixture')
      const prompt = seed.nodes.find((node) => node.type === 'prompt')
      if (!prompt) throw new Error('Expected independent prompt fixture')
      const source: WorkflowStoryboardSourceNode = {
        id: 'storyboard-source',
        type: 'storyboard_source',
        position: { x: 0, y: 0 },
        data: { bookId: 'book', rowScope: { kind: 'all' } },
      }
      const reference: WorkflowNode = {
        id: 'independent-image',
        type: 'image_asset',
        position: { x: 0, y: 300 },
        data: {
          assetId: 'image-asset', assetUrl: 'asset://image-asset', name: 'Independent image',
          namespace: 'hoodmagic', status: 'Active',
        },
      }
      // An older binding can lack the navigation hint and still be disconnected by its exact edge.
      const target: WorkflowVideoGenerationNode = {
        ...video,
        data: {
          ...video.data,
          modelConfigId: 'chosen-model', provider: 'volcengine', model: 'doubao-seedance-2-5-260628',
          prompt: 'Shot input prompt', ratio: '9:16', resolution: '1080p', duration: 10,
          generateAudio: true, enableWebSearch: true, watermark: true, returnLastFrame: true, seed: 0,
          selectedRunId: 'current-run',
          selection: {
            policy: 'pinned', runId: 'current-run', artifactId: 'current-video',
            acceptedAt: '2026-10-23T00:00:00.000Z', availability: 'available', hasNewerVersion: false,
          },
          operationReferenceAssets: [{
            assetId: 'direct-image', assetUrl: 'asset://direct-image', name: 'Direct shot image',
            namespace: 'hoodmagic', status: 'Active', mediaType: 'Image',
          }],
          storyboardInput: {
            overrides: { configuration: { aspectRatio: '9:16' } },
            localDraft: { ...video.data, modelConfigId: 'obsolete-model', prompt: 'Obsolete local draft' },
          },
        },
      }
      const resultHistory = ['older-run', 'current-run'].map((runId, index): WorkflowNode => ({
        id: `result-${runId}`, type: 'video_result', position: { x: 800, y: index * 200 },
        data: {
          name: `Saved ${runId}`, source: { kind: 'node_run', workflowId: seed.id, runId },
          snapshot: {
            availability: 'available', localFilePath: `C:/fixture/${runId}.mp4`,
            localFileUrl: `hoodmagic-media://fixture/${runId}.mp4`,
            createdAt: `2026-10-23T00:00:0${index}.000Z`,
          },
        },
      }))
      const promptEdge: WorkflowEdge = {
        id: 'independent-prompt-edge', sourceNodeId: prompt.id, sourceHandle: 'text',
        targetNodeId: target.id, targetHandle: 'prompt', order: 0,
        binding: { mode: 'follow_active', sourceNodeId: prompt.id },
      }
      const referenceEdge: WorkflowEdge = {
        id: 'independent-image-edge', sourceNodeId: reference.id, sourceHandle: 'image',
        targetNodeId: target.id, targetHandle: 'referenceImages', order: 0,
        binding: { mode: 'asset', sourceNodeId: reference.id, assetId: reference.data.assetId },
      }
      const workflow: WorkflowDocument = {
        ...seed,
        nodes: [prompt, source, target, reference, ...resultHistory],
        edges: [promptEdge, createStoryboardRowEdge(source, 'row', video.id, 'shot-edge'), referenceEdge],
      }
      const original = structuredClone(workflow)
      const commitDocument = vi.fn<CommitCanvasDocument>(() => true)
      expect(
        executeCanvasSemanticDelete({
          command: type === 'delete-node' ? { type, nodeId: source.id } : { type },
          workflow,
          commitDocument,
          selectedEdgeIds: new Set(),
          selectedNodeIds: new Set([source.id]),
        }),
      ).toBe(true)
      const call = commitDocument.mock.calls[0]
      if (!call) throw new Error('Expected source deletion commit')
      const [next, operations] = call
      expect(commitDocument).toHaveBeenCalledTimes(1)
      expect(next.nodes.map((node) => node.id)).toEqual([prompt.id, target.id, reference.id, ...resultHistory.map((node) => node.id)])
      expect(next.edges).toEqual([promptEdge, referenceEdge])
      const survivingTarget = next.nodes.find((node) => node.id === target.id)
      expect(survivingTarget).toEqual({
        ...target,
        data: {
          label: target.data.label, labelMode: target.data.labelMode,
          modelConfigId: target.data.modelConfigId, provider: target.data.provider, model: target.data.model,
          selectedRunId: target.data.selectedRunId, selection: target.data.selection,
          prompt: '', generationMode: 'reference', ratio: '16:9', resolution: '720p', duration: 5,
          generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false,
        },
      })
      expect(survivingTarget?.data).not.toHaveProperty('storyboardInput')
      expect(survivingTarget?.data).not.toHaveProperty('operationReferenceAssets')
      expect(survivingTarget?.data).not.toHaveProperty('seed')
      expect(next.nodes.filter((node) => node.id !== target.id)).toEqual([prompt, reference, ...resultHistory])
      expect(workflow).toEqual(original)
      expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(next)
      const inverse = invertCanvasOperations(workflow, operations)
      expect(reduceCanvasOperations(next, inverse).workflow).toEqual(workflow)
      const history = commitHistory(createHistory(workflow), next, operations)
      expect(history.past).toEqual([workflow])
      expect(history.pastOperations).toEqual([{ forward: operations, inverse }])
      const undone = undoHistory(history)
      expect(undone.present).toEqual(workflow)
      expect(undone.future).toEqual([next])
      const rebasedInverse = rebaseCanvasHistoryOperations(next, undone.present, inverse)
      expect(reduceCanvasOperations(next, rebasedInverse).workflow).toEqual(workflow)
      expect(redoHistory(undone).present).toEqual(next)
    },
  )

  it('atomically removes singleton group membership and metadata when a member is deleted', () => {
    const workflow = groupedWorkflow()
    const commitDocument = vi.fn<CommitCanvasDocument>(() => true)

    expect(
      executeCanvasSemanticDelete({
        command: { type: 'delete-node', nodeId: 'prompt-1' },
        commitDocument,
        selectedEdgeIds: new Set(),
        selectedNodeIds: new Set(),
        workflow,
      }),
    ).toBe(true)

    const call = commitDocument.mock.calls[0]
    if (!call) throw new Error('Expected the group-member deletion to commit a document.')
    const [next, operations] = call
    expect(next).toMatchObject({ groups: [], nodes: [{ id: 'video-1' }] })
    expect(next.nodes[0]).not.toHaveProperty('groupId')
    expect(operations).toEqual([
      { type: 'remove_nodes', nodeIds: ['prompt-1'] },
      expect.objectContaining({ type: 'replace_nodes', nodes: [expect.objectContaining({ id: 'video-1' })] }),
      { type: 'replace_groups', groups: [] },
    ])
    expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(next)
  })

  it('does not materialize group metadata when an unrelated graph delete has no group member', () => {
    const workflow = createPrimaryWorkflow('semantic-plain-delete', '2026-08-25T00:00:00.000Z')
    const commitDocument = vi.fn<CommitCanvasDocument>(() => true)

    executeCanvasSemanticDelete({
      command: { type: 'delete-node', nodeId: 'prompt-1' },
      commitDocument,
      selectedEdgeIds: new Set(),
      selectedNodeIds: new Set(),
      workflow,
    })

    const call = commitDocument.mock.calls[0]
    if (!call) throw new Error('Expected the ungrouped deletion to commit a document.')
    expect(call[0]).not.toHaveProperty('groups')
    expect(call[1]).toEqual([{ type: 'remove_nodes', nodeIds: ['prompt-1'] }])
  })
})

it('disconnects first reference and reorders the remainder in one undoable transaction', () => {
  const seed = createPrimaryWorkflow('unlink')
  const target = seed.nodes.find((node) => node.type === 'video_generation')!
  const assets = ['a', 'b'].map(
    (id) =>
      ({
        id,
        name: id,
        assetType: 'Image',
        status: 'Active',
        namespace: 'hoodmagic',
        assetUrl: `asset://${id}`,
      }) as AssetItem,
  )
  const workflow = bindCanvasMaterials({ ...seed, nodes: [target], edges: [] }, target.id, assets, 'reference').next
  const first = workflow.edges[0]!
  const second = workflow.edges[1]!
  const commitDocument = vi.fn<CommitCanvasDocument>(() => true)
  executeCanvasSemanticDelete({
    command: { type: 'delete-edge', edgeId: first.id },
    workflow,
    commitDocument,
    selectedEdgeIds: new Set(),
    selectedNodeIds: new Set(),
  })
  const [next, operations] = commitDocument.mock.calls[0]!
  expect(next.nodes).toEqual(workflow.nodes)
  expect(next.edges).toEqual([{ ...second, order: 0 }])
  expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(next)
  const history = commitHistory(createHistory(workflow), next, operations)
  const undone = undoHistory(history)
  const inverse = rebaseCanvasHistoryOperations(next, undone.present, history.pastOperations[0]!.inverse)
  expect(reduceCanvasOperations(next, inverse).workflow.edges).toEqual(workflow.edges)
  expect(redoHistory(undone).present.edges).toEqual(next.edges)
})
