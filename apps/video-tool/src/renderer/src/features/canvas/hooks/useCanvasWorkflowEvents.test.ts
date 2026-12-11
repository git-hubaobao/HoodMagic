import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import { createPrimaryWorkflow, reduceCanvasOperations } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { acknowledgeCanvasHistory, createHistory, undoHistory, redoHistory } from '../../../workflow/history'
import { CanvasCommandClient } from '../application/CanvasCommandClient'
import { applyCanvasWorkflowDocumentEvent } from './useCanvasWorkflowEvents'

describe('applyCanvasWorkflowDocumentEvent', () => {
  it('records an annotation save once and keeps unrelated local edits through undo', () => {
    const initial = createPrimaryWorkflow('annotation-history')
    const video = initial.nodes.find(node => node.type === 'video_generation')!
    const prompt = initial.nodes.find(node => node.type === 'prompt')!
    const localPrompt = { ...prompt, data: { ...prompt.data, text: 'Unsaved local prompt' } }
    const localOps: CanvasOperation[] = [{ type: 'replace_nodes', nodes: [localPrompt] }]
    const local = reduceCanvasOperations(initial, localOps).workflow
    const annotations = { ...video, data: { ...video.data, annotationDocument: { id: 'document', version: 2, sourceRevision: 'revision' } } }
    const remoteOps: CanvasOperation[] = [{ type: 'replace_nodes', nodes: [annotations] }]
    const remote = { ...reduceCanvasOperations(initial, remoteOps).workflow, revision: initial.revision + 1,
      appliedCanvasCommands: [{ commandId: 'video-annotation-once', graphRevision: initial.revision + 1,
        changedNodeIds: [video.id], changedEdgeIds: [], appliedAt: initial.updatedAt }] }
    const historyRef = { current: createHistory(local) }
    const client = new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial)
    client.stage(initial, local, localOps)
    const options = { acknowledgeCanvasWorkflow: vi.fn(), autosave: new WorkflowAutosaveQueue(initial, vi.fn()),
      canvasCommandClient: client, historyRef, languageRef: { current: 'en' as const }, onError: vi.fn(),
      reconcileSelection: vi.fn(), replaceHistory: (value: typeof historyRef.current) => { historyRef.current = value },
      scheduleAutosave: vi.fn() }
    applyCanvasWorkflowDocumentEvent(remote, options)
    expect(historyRef.current.past).toHaveLength(1)
    const undone = undoHistory(historyRef.current)
    expect(undone.present.nodes.find(node => node.id === video.id)).toEqual(video)
    expect(undone.present.nodes.find(node => node.id === prompt.id)).toEqual(localPrompt)
    expect(redoHistory(undone).present.nodes.find(node => node.id === video.id)).toEqual(annotations)
  })

  it('records a whole imported subgraph once, preserving existing nodes on undo and IDs on redo', () => {
    const initial = createPrimaryWorkflow('project-import-history')
    const first = { ...structuredClone(initial.nodes[0]!), id: 'imported-first' }
    const second = { ...structuredClone(initial.nodes[0]!), id: 'imported-second' }
    const operations: CanvasOperation[] = [{ type: 'restore_nodes', nodes: [first, second] }]
    const remote = { ...reduceCanvasOperations(initial, operations).workflow, revision: initial.revision + 1, appliedCanvasCommands: [{ commandId: 'project-import:one', graphRevision: initial.revision + 1, changedNodeIds: [first.id, second.id], changedEdgeIds: [], appliedAt: '2026-10-09T00:00:00Z' }] }
    const historyRef = { current: createHistory(initial) }
    const options = { acknowledgeCanvasWorkflow: vi.fn(), autosave: new WorkflowAutosaveQueue(initial, vi.fn()), canvasCommandClient: new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial), historyRef, languageRef: { current: 'en' as const }, onError: vi.fn(), reconcileSelection: vi.fn(), replaceHistory: (value: typeof historyRef.current) => { historyRef.current = value }, scheduleAutosave: vi.fn() }
    applyCanvasWorkflowDocumentEvent(remote, options)
    applyCanvasWorkflowDocumentEvent(remote, options)
    expect(historyRef.current.past).toHaveLength(1)
    expect(historyRef.current.pastOperations[0]?.forward).toEqual(operations)
    const undone = undoHistory(historyRef.current)
    expect(undone.present.nodes).toEqual(initial.nodes)
    expect(undone.present.edges).toEqual(initial.edges)
    expect(redoHistory(undone).present.nodes).toEqual(remote.nodes)
    expect(options.scheduleAutosave).not.toHaveBeenCalled()
  })

  it('records a Main material conversion once and restores its node, incoming edges and parameters on undo/redo', () => {
    const initial = createPrimaryWorkflow('material-history')
    const video = initial.nodes.find(node => node.type === 'video_generation')!
    const operations: CanvasOperation[] = [{ type: 'replace_nodes', nodes: [{ ...video, type: 'video_asset', data: { assetId: 'new-video', assetUrl: 'hoodmagic-media://asset/new-video', name: 'Video', status: 'Active', namespace: 'hoodmagic' } }] }, { type: 'disconnect_edges', edgeIds: initial.edges.filter(edge => edge.targetNodeId === video.id).map(edge => edge.id) }]
    const remote = { ...reduceCanvasOperations(initial, operations).workflow, revision: initial.revision + 1, appliedCanvasCommands: [{ commandId: 'canvas-material:one', graphRevision: initial.revision + 1, changedNodeIds: [video.id], changedEdgeIds: initial.edges.map(edge => edge.id), appliedAt: '2026-10-09T00:00:00Z' }] }
    const historyRef = { current: createHistory(initial) }
    const options = { acknowledgeCanvasWorkflow: vi.fn(), autosave: new WorkflowAutosaveQueue(initial, vi.fn()), canvasCommandClient: new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial), historyRef, languageRef: { current: 'en' as const }, onError: vi.fn(), reconcileSelection: vi.fn(), replaceHistory: (value: typeof historyRef.current) => { historyRef.current = value }, scheduleAutosave: vi.fn() }
    applyCanvasWorkflowDocumentEvent(remote, options)
    applyCanvasWorkflowDocumentEvent(remote, options)
    expect(historyRef.current.past).toHaveLength(1)
    const undone = undoHistory(historyRef.current)
    expect(undone.present.nodes).toEqual(initial.nodes)
    expect(undone.present.edges).toEqual(initial.edges)
    expect(redoHistory(undone).present.nodes).toEqual(remote.nodes)
    expect(redoHistory(undone).present.edges).toEqual(remote.edges)
    expect(options.scheduleAutosave).not.toHaveBeenCalled()
  })
  it('rebases staged local operations onto an authoritative runtime update', () => {
    const initial = createPrimaryWorkflow('canvas-workflow-event')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    const video = initial.nodes.find((node) => node.id === 'video-1')
    if (prompt?.type !== 'prompt' || video?.type !== 'video_generation') {
      throw new Error('Expected primary Canvas nodes.')
    }
    const localPrompt = { ...structuredClone(prompt), data: { ...prompt.data, text: 'local edit' } }
    const local = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === prompt.id ? localPrompt : structuredClone(node))),
    }
    const remote = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: initial.nodes.map((node) =>
        node.id === video.id && node.type === 'video_generation'
          ? { ...structuredClone(node), data: { ...node.data, selectedRunId: 'run-selected' } }
          : structuredClone(node),
      ),
    }
    const operations = [{ type: 'replace_nodes' as const, nodes: [localPrompt] }]
    const client = new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial)
    client.stage(initial, local, operations)
    const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
    const historyRef = { current: createHistory(local) }
    const scheduleAutosave = vi.fn()
    const replaceHistory = vi.fn((history: typeof historyRef.current) => {
      historyRef.current = history
    })

    applyCanvasWorkflowDocumentEvent(remote, {
      acknowledgeCanvasWorkflow: vi.fn(),
      autosave,
      canvasCommandClient: client,
      historyRef,
      languageRef: { current: 'en' as InterfaceLanguage },
      onError: vi.fn(),
      reconcileSelection: vi.fn(),
      replaceHistory,
      scheduleAutosave,
    })

    expect(scheduleAutosave).toHaveBeenCalledOnce()
    const [workflow, rebased, operationBase] = (scheduleAutosave.mock.calls[0] ?? []) as [
      WorkflowDocument,
      readonly CanvasOperation[],
      WorkflowDocument,
    ]
    expect(operationBase).toEqual(remote)
    expect(rebased).toEqual([{ type: 'replace_nodes', nodes: [workflow.nodes[0]] }])
    expect(reduceCanvasOperations(operationBase, rebased).workflow.nodes).toEqual(workflow.nodes)
    expect(workflow.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe('run-selected')
  })

  it('enters conflict instead of falling back when local graph changes have no journal', () => {
    const initial = createPrimaryWorkflow('canvas-workflow-event-missing-journal')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const local = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) =>
        node.id === prompt.id
          ? { ...structuredClone(prompt), data: { ...prompt.data, text: 'untracked edit' } }
          : structuredClone(node),
      ),
    }
    const remote = { ...structuredClone(initial), revision: initial.revision + 1 }
    const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
    const onError = vi.fn()
    const scheduleAutosave = vi.fn()

    applyCanvasWorkflowDocumentEvent(remote, {
      acknowledgeCanvasWorkflow: vi.fn(),
      autosave,
      canvasCommandClient: new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial),
      historyRef: { current: createHistory(local) },
      languageRef: { current: 'en' as InterfaceLanguage },
      onError,
      reconcileSelection: vi.fn(),
      replaceHistory: vi.fn(),
      scheduleAutosave,
    })

    expect(autosave.getSnapshot().status).toBe('conflict')
    expect(scheduleAutosave).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
  })

  it('accepts the matching in-flight Main command event when permanent node allocation remaps a Renderer draft ID', async () => {
    const initial = createPrimaryWorkflow('canvas-workflow-event-main-allocated-node')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')

    const draft = { ...structuredClone(prompt), id: 'renderer-draft-text' }
    const local: WorkflowDocument = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const remote: WorkflowDocument = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: 'text-2' }],
      appliedCanvasCommands: [
        {
          commandId: 'main-allocated-text',
          graphRevision: initial.revision + 1,
          changedNodeIds: ['text-2'],
          changedEdgeIds: [],
          nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
          appliedAt: initial.updatedAt,
        },
      ],
    }
    const commandResponse = {
      ok: true as const,
      result: {
        commandId: 'main-allocated-text',
        workflow: remote,
        graphRevision: remote.revision,
        changedNodeIds: ['text-2'],
        changedEdgeIds: [],
        nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
        duplicate: false,
      },
    }
    let resolveCommand: ((value: typeof commandResponse) => void) | undefined
    const applyCanvasCommand = vi.fn(
      () =>
        new Promise<typeof commandResponse>((resolve) => {
          resolveCommand = resolve
        }),
    )
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'main-allocated-text')
    client.stage(initial, local, [{ type: 'add_nodes', nodes: [draft] }])
    const saving = client.save(local, initial.revision)
    const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
    const historyRef = { current: createHistory(local) }
    const onError = vi.fn()
    const scheduleAutosave = vi.fn()
    const replaceHistory = vi.fn((history: typeof historyRef.current) => {
      historyRef.current = history
    })
    const acknowledgeCanvasWorkflow = vi.fn((acknowledgement) => {
      autosave.acceptAcknowledgement(acknowledgement)
      historyRef.current = acknowledgeCanvasHistory(
        historyRef.current,
        acknowledgement.workflow,
        acknowledgement.nodeIdentityAssignments,
      )
    })

    applyCanvasWorkflowDocumentEvent(remote, {
      acknowledgeCanvasWorkflow,
      autosave,
      canvasCommandClient: client,
      historyRef,
      languageRef: { current: 'en' as InterfaceLanguage },
      onError,
      reconcileSelection: vi.fn(),
      replaceHistory,
      scheduleAutosave,
    })

    expect(autosave.getSnapshot().status).toBe('idle')
    expect(historyRef.current.present).toEqual(remote)
    expect(historyRef.current.present.nodes.some((node) => node.id === 'renderer-draft-text')).toBe(false)
    expect(acknowledgeCanvasWorkflow).toHaveBeenCalledWith({
      workflow: remote,
      nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
    })
    expect(onError).not.toHaveBeenCalled()
    expect(scheduleAutosave).not.toHaveBeenCalled()

    if (!resolveCommand) throw new Error('Canvas command did not enter the in-flight state.')
    resolveCommand(commandResponse)
    await expect(saving).resolves.toEqual(remote)
  })

  it('accepts a matching Main command event delivered after its permanent-ID IPC response resolves', async () => {
    const initial = createPrimaryWorkflow('canvas-workflow-event-delayed-main-allocation')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')

    const draft = { ...structuredClone(prompt), id: 'renderer-draft-text' }
    const local: WorkflowDocument = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const remote: WorkflowDocument = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: 'text-2' }],
      appliedCanvasCommands: [
        {
          commandId: 'main-allocated-text-after-response',
          graphRevision: initial.revision + 1,
          changedNodeIds: ['text-2'],
          changedEdgeIds: [],
          nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
          appliedAt: initial.updatedAt,
        },
      ],
    }
    const commandResponse = {
      ok: true as const,
      result: {
        commandId: 'main-allocated-text-after-response',
        workflow: remote,
        graphRevision: remote.revision,
        changedNodeIds: ['text-2'],
        changedEdgeIds: [],
        nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
        duplicate: false,
      },
    }
    const client = new CanvasCommandClient(
      { applyCanvasCommand: vi.fn(async () => commandResponse) },
      initial,
      () => 'main-allocated-text-after-response',
    )
    client.stage(initial, local, [{ type: 'add_nodes', nodes: [draft] }])
    await expect(client.save(local, initial.revision)).resolves.toEqual(remote)

    const autosave = new WorkflowAutosaveQueue(initial, vi.fn())
    const historyRef = { current: createHistory(local) }
    const onError = vi.fn()
    const scheduleAutosave = vi.fn()
    const replaceHistory = vi.fn((history: typeof historyRef.current) => {
      historyRef.current = history
    })
    const acknowledgeCanvasWorkflow = vi.fn((acknowledgement) => {
      autosave.acceptAcknowledgement(acknowledgement)
      historyRef.current = acknowledgeCanvasHistory(
        historyRef.current,
        acknowledgement.workflow,
        acknowledgement.nodeIdentityAssignments,
      )
    })

    applyCanvasWorkflowDocumentEvent(remote, {
      acknowledgeCanvasWorkflow,
      autosave,
      canvasCommandClient: client,
      historyRef,
      languageRef: { current: 'en' as InterfaceLanguage },
      onError,
      reconcileSelection: vi.fn(),
      replaceHistory,
      scheduleAutosave,
    })

    expect(autosave.getSnapshot().status).toBe('idle')
    expect(historyRef.current.present).toEqual(remote)
    expect(historyRef.current.present.nodes.some((node) => node.id === 'renderer-draft-text')).toBe(false)
    expect(acknowledgeCanvasWorkflow).toHaveBeenCalledWith({
      workflow: remote,
      nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: 'text-2' }],
    })
    expect(onError).not.toHaveBeenCalled()
    expect(scheduleAutosave).not.toHaveBeenCalled()
  })
})
