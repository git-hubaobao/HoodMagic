import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasCommandIpcResponse } from '../../../../../shared/ipc/canvasCommands'
import { CanvasCommandClient, deriveCanvasOperations } from './CanvasCommandClient'

describe('CanvasCommandClient', () => {
  it('derives entity operations without persisting the complete workflow document', () => {
    const current = createPrimaryWorkflow('canvas-command-client')
    const prompt = current.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const updatedPrompt = {
      ...structuredClone(prompt),
      position: { x: 40, y: 50 },
      data: { ...prompt.data, text: 'Updated prompt' },
    }
    const next: WorkflowDocument = {
      ...structuredClone(current),
      nodes: current.nodes.map((node) => (node.id === 'prompt-1' ? updatedPrompt : structuredClone(node))),
    }

    expect(deriveCanvasOperations(current, next)).toEqual([
      { type: 'move_nodes', positions: { 'prompt-1': { x: 40, y: 50 } } },
      { type: 'replace_nodes', nodes: [next.nodes[0]] },
    ])
  })

  it('never derives a graph operation for the legacy workflow viewport', () => {
    const current = createPrimaryWorkflow('canvas-command-local-viewport')
    const next = {
      ...structuredClone(current),
      viewport: { x: 320, y: -180, zoom: 1.4 },
    }

    expect(deriveCanvasOperations(current, next)).toEqual([])
  })

  it('derives replace_groups for a Main-authoritative group rename without replacing members', () => {
    const current = createPrimaryWorkflow('canvas-command-group-rename')
    const grouped: WorkflowDocument = {
      ...current,
      nodes: current.nodes.map((node) => ({ ...node, groupId: 'group-opening' })),
      groups: [{ id: 'group-opening', name: '开场镜头' }],
    }
    const renamed: WorkflowDocument = {
      ...grouped,
      groups: [{ id: 'group-opening', name: '产品开场' }],
    }

    expect(deriveCanvasOperations(grouped, renamed)).toEqual([
      { type: 'replace_groups', groups: [{ id: 'group-opening', name: '产品开场' }] },
    ])
  })

  it('sends a durable batch and advances its acknowledged baseline', async () => {
    const initial = createPrimaryWorkflow('canvas-command-save')
    const saved = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: initial.nodes.map((node) =>
        node.id === 'prompt-1' ? { ...structuredClone(node), position: { x: 9, y: 10 } } : node,
      ),
    }
    const applyCanvasCommand = vi.fn(async () => ({
      ok: true as const,
      result: {
        commandId: 'command-1',
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: ['prompt-1'],
        changedEdgeIds: [],
        nodeIdentityAssignments: [],
        duplicate: false,
      },
    }))
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'command-1')

    await expect(client.save(saved, initial.revision)).resolves.toEqual(saved)
    expect(applyCanvasCommand).toHaveBeenCalledWith({
      commandId: 'command-1',
      workflowId: initial.id,
      expectedGraphRevision: initial.revision,
      operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 9, y: 10 } } }],
    })
    await expect(client.save(saved, saved.revision)).resolves.toEqual(saved)
    expect(applyCanvasCommand).toHaveBeenCalledTimes(1)
  })

  it('sends staged semantic operations without deriving a complete-document diff', async () => {
    const initial = createPrimaryWorkflow('canvas-command-semantic')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const replacement = {
      ...structuredClone(prompt),
      position: { x: 80, y: 120 },
      data: { ...prompt.data, text: 'Semantic replacement' },
    }
    const local = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === replacement.id ? replacement : structuredClone(node))),
    }
    const saved = { ...structuredClone(local), revision: initial.revision + 1 }
    const applyCanvasCommand = vi.fn(async () => ({
      ok: true as const,
      result: {
        commandId: 'semantic-command',
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: [replacement.id],
        changedEdgeIds: [],
        nodeIdentityAssignments: [],
        duplicate: false,
      },
    }))
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'semantic-command')
    const semanticOperations = [{ type: 'replace_nodes' as const, nodes: [replacement] }]

    client.stage(initial, local, semanticOperations)
    await expect(client.save(local, initial.revision)).resolves.toEqual(saved)

    expect(applyCanvasCommand).toHaveBeenCalledWith({
      commandId: 'semantic-command',
      workflowId: initial.id,
      expectedGraphRevision: initial.revision,
      operations: semanticOperations,
    })
  })

  it('coalesces sequential semantic use cases into one ordered command batch', async () => {
    const initial = createPrimaryWorkflow('canvas-command-coalesce')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (!prompt) throw new Error('Expected prompt node.')
    const moved = { ...structuredClone(prompt), position: { x: 25, y: 35 } }
    const afterMove = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === moved.id ? moved : structuredClone(node))),
    }
    const added = {
      ...structuredClone(prompt),
      id: 'prompt-semantic-added',
      position: { x: 300, y: 100 },
    }
    const afterAdd = { ...structuredClone(afterMove), nodes: [...afterMove.nodes, added] }
    const saved = { ...structuredClone(afterAdd), revision: initial.revision + 1 }
    const applyCanvasCommand = vi.fn(async () => ({
      ok: true as const,
      result: {
        commandId: 'semantic-coalesced',
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: [moved.id, added.id],
        changedEdgeIds: [],
        nodeIdentityAssignments: [],
        duplicate: false,
      },
    }))
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'semantic-coalesced')

    client.stage(initial, afterMove, [{ type: 'move_nodes', positions: { [moved.id]: moved.position } }])
    client.stage(afterMove, afterAdd, [{ type: 'add_nodes', nodes: [added] }])
    await client.save(afterAdd, initial.revision)

    expect(applyCanvasCommand).toHaveBeenCalledWith({
      commandId: 'semantic-coalesced',
      workflowId: initial.id,
      expectedGraphRevision: initial.revision,
      operations: [
        { type: 'move_nodes', positions: { [moved.id]: moved.position } },
        { type: 'add_nodes', nodes: [added] },
      ],
    })
  })

  it('rejects a semantic batch that does not produce the staged graph', () => {
    const initial = createPrimaryWorkflow('canvas-command-invalid-semantic')
    const client = new CanvasCommandClient({ applyCanvasCommand: vi.fn() }, initial)

    expect(() =>
      client.stage(
        initial,
        {
          ...structuredClone(initial),
          nodes: initial.nodes.map((node) =>
            node.id === 'prompt-1' ? { ...node, position: { x: 5, y: 6 } } : structuredClone(node),
          ),
        },
        [{ type: 'move_nodes', positions: { 'prompt-1': { x: 7, y: 8 } } }],
      ),
    ).toThrow('do not produce the staged workflow graph')
  })

  it('falls back to compatibility diff after an unstaged workflow supersedes a semantic plan', async () => {
    const initial = createPrimaryWorkflow('canvas-command-semantic-fallback')
    const staged = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) =>
        node.id === 'prompt-1' ? { ...node, position: { x: 5, y: 6 } } : structuredClone(node),
      ),
    }
    const superseding = {
      ...structuredClone(staged),
      nodes: staged.nodes.map((node) =>
        node.id === 'prompt-1' && node.type === 'prompt'
          ? { ...node, data: { ...node.data, text: 'Superseding legacy edit' } }
          : structuredClone(node),
      ),
    }
    const saved = { ...structuredClone(superseding), revision: initial.revision + 1 }
    const applyCanvasCommand = vi.fn(async () => ({
      ok: true as const,
      result: {
        commandId: 'semantic-fallback',
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: ['prompt-1'],
        changedEdgeIds: [],
        nodeIdentityAssignments: [],
        duplicate: false,
      },
    }))
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'semantic-fallback')

    client.stage(initial, staged, [{ type: 'move_nodes', positions: { 'prompt-1': { x: 5, y: 6 } } }])
    client.discardStagedOperations()
    await client.save(superseding, initial.revision)

    expect(applyCanvasCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        operations: [
          { type: 'move_nodes', positions: { 'prompt-1': { x: 5, y: 6 } } },
          { type: 'replace_nodes', nodes: [superseding.nodes[0]] },
        ],
      }),
    )
  })

  it('keeps the compatibility fallback when a semantic edit follows an unsaved legacy edit', async () => {
    const initial = createPrimaryWorkflow('canvas-command-mixed-migration')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const legacy = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) =>
        node.id === prompt.id
          ? { ...structuredClone(prompt), data: { ...prompt.data, text: 'Unsaved legacy edit' } }
          : structuredClone(node),
      ),
    }
    const semanticNode = { ...structuredClone(prompt), id: 'prompt-after-legacy', position: { x: 500, y: 100 } }
    const final = { ...structuredClone(legacy), nodes: [...legacy.nodes, semanticNode] }
    const saved = { ...structuredClone(final), revision: initial.revision + 1 }
    const applyCanvasCommand = vi.fn(async () => ({
      ok: true as const,
      result: {
        commandId: 'mixed-command',
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: [prompt.id, semanticNode.id],
        changedEdgeIds: [],
        nodeIdentityAssignments: [],
        duplicate: false,
      },
    }))
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'mixed-command')

    client.discardStagedOperations()
    expect(client.stage(legacy, final, [{ type: 'add_nodes', nodes: [semanticNode] }])).toBe(false)
    await client.save(final, initial.revision)

    expect(applyCanvasCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        operations: [
          { type: 'add_nodes', nodes: [semanticNode] },
          { type: 'replace_nodes', nodes: [legacy.nodes[0]] },
        ],
      }),
    )
  })

  it('replays an ambiguous command with the same id before applying later semantic operations', async () => {
    const initial = createPrimaryWorkflow('canvas-command-failed-flight')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (!prompt) throw new Error('Expected prompt node.')
    const moved = { ...structuredClone(prompt), position: { x: 11, y: 12 } }
    const afterMove = {
      ...structuredClone(initial),
      nodes: initial.nodes.map((node) => (node.id === moved.id ? moved : structuredClone(node))),
    }
    const added = { ...structuredClone(prompt), id: 'prompt-after-failure', position: { x: 500, y: 100 } }
    const final = { ...structuredClone(afterMove), nodes: [...afterMove.nodes, added] }
    const savedMove = { ...structuredClone(afterMove), revision: initial.revision + 1 }
    const saved = { ...structuredClone(final), revision: initial.revision + 2 }
    let rejectFirst: ((reason: Error) => void) | undefined
    const firstRequest = new Promise<never>((_resolve, reject) => {
      rejectFirst = reject
    })
    const applyCanvasCommand = vi
      .fn()
      .mockImplementationOnce(() => firstRequest)
      .mockResolvedValueOnce({
        ok: true as const,
        result: {
          commandId: 'semantic-attempt-1',
          workflow: savedMove,
          graphRevision: savedMove.revision,
          changedNodeIds: [moved.id],
          changedEdgeIds: [],
          nodeIdentityAssignments: [],
          duplicate: true,
        },
      })
      .mockResolvedValueOnce({
        ok: true as const,
        result: {
          commandId: 'semantic-attempt-2',
          workflow: saved,
          graphRevision: saved.revision,
          changedNodeIds: [added.id],
          changedEdgeIds: [],
          nodeIdentityAssignments: [],
          duplicate: false,
        },
      })
    const commandIds = ['semantic-attempt-1', 'semantic-attempt-2']
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => {
      const commandId = commandIds.shift()
      if (!commandId) throw new Error('Unexpected command id request.')
      return commandId
    })
    client.stage(initial, afterMove, [{ type: 'move_nodes', positions: { [moved.id]: moved.position } }])

    const failedSave = client.save(afterMove, initial.revision)
    client.stage(afterMove, final, [{ type: 'add_nodes', nodes: [added] }])
    rejectFirst?.(new Error('transport failed'))
    await expect(failedSave).rejects.toThrow('transport failed')
    const retry = client.getPlannedOperationEnvelope()
    expect(retry).toEqual({
      operationBase: afterMove,
      operations: [{ type: 'add_nodes', nodes: [added] }],
      workflow: final,
    })
    expect(client.stage(retry?.operationBase ?? initial, retry?.workflow ?? final, retry?.operations ?? [])).toBe(true)
    await expect(client.save(final, initial.revision)).resolves.toEqual(saved)

    expect(applyCanvasCommand).toHaveBeenNthCalledWith(2, {
      commandId: 'semantic-attempt-1',
      workflowId: initial.id,
      expectedGraphRevision: initial.revision,
      operations: [{ type: 'move_nodes', positions: { [moved.id]: moved.position } }],
    })
    expect(applyCanvasCommand).toHaveBeenNthCalledWith(3, {
      commandId: 'semantic-attempt-2',
      workflowId: initial.id,
      expectedGraphRevision: savedMove.revision,
      operations: [{ type: 'add_nodes', nodes: [added] }],
    })
  })

  it('turns a structured conflict into the autosave conflict contract', async () => {
    const initial = createPrimaryWorkflow('canvas-command-conflict')
    const latest = { ...structuredClone(initial), revision: initial.revision + 1 }
    const client = new CanvasCommandClient(
      {
        applyCanvasCommand: vi.fn(async () => ({
          ok: false as const,
          conflict: {
            code: 'graph_revision_conflict' as const,
            expectedGraphRevision: initial.revision,
            currentGraphRevision: latest.revision,
            latestWorkflow: latest,
          },
        })),
      },
      initial,
      () => 'command-conflict',
    )

    await expect(
      client.save(
        {
          ...initial,
          nodes: initial.nodes.map((node) => (node.id === 'prompt-1' ? { ...node, position: { x: 1, y: 2 } } : node)),
        },
        initial.revision,
      ),
    ).rejects.toMatchObject({
      name: 'StaleWorkflowRevisionError',
      latestWorkflow: latest,
    })
  })

  it('remaps staged work that follows an accepted draft creation', async () => {
    const initial = createPrimaryWorkflow('canvas-command-identity-remap')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const draft = { ...structuredClone(prompt), id: 'renderer-draft-prompt', position: { x: 80, y: 120 } }
    const local = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const moved = {
      ...local,
      nodes: local.nodes.map((node) =>
        node.id === draft.id ? { ...node, position: { x: 420, y: 300 } } : structuredClone(node),
      ),
    }
    const assignment = { draftNodeId: draft.id, permanentNodeId: 'prompt-2' } as const
    const saved = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: assignment.permanentNodeId }],
    }
    let resolveFirst: ((value: CanvasCommandIpcResponse) => void) | undefined
    const firstRequest = new Promise<CanvasCommandIpcResponse>((resolve) => {
      resolveFirst = resolve
    })
    const client = new CanvasCommandClient(
      {
        applyCanvasCommand: vi.fn(() => firstRequest),
      },
      initial,
      () => 'identity-command',
    )

    client.stage(initial, local, [{ type: 'add_nodes', nodes: [draft] }])
    const acknowledgement = client.saveAcknowledgement(local, initial.revision)
    client.stage(local, moved, [{ type: 'move_nodes', positions: { [draft.id]: { x: 420, y: 300 } } }])
    resolveFirst?.({
      ok: true,
      result: {
        commandId: 'identity-command',
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: [assignment.permanentNodeId],
        changedEdgeIds: [],
        nodeIdentityAssignments: [assignment],
        duplicate: false,
      },
    })

    await expect(acknowledgement).resolves.toEqual({
      workflow: saved,
      nodeIdentityAssignments: [assignment],
    })
    expect(client.getPlannedOperationEnvelope()).toEqual({
      operationBase: saved,
      workflow: {
        ...moved,
        nodes: moved.nodes.map((node) => (node.id === draft.id ? { ...node, id: assignment.permanentNodeId } : node)),
      },
      operations: [{ type: 'move_nodes', positions: { [assignment.permanentNodeId]: { x: 420, y: 300 } } }],
    })
  })

  it('uses a document_updated acknowledgement before an IPC retry can resend the accepted command', async () => {
    const initial = createPrimaryWorkflow('canvas-command-document-first')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const draft = { ...structuredClone(prompt), id: 'renderer-draft-prompt' }
    const local = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const assignment = { draftNodeId: draft.id, permanentNodeId: 'prompt-2' } as const
    const saved = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: assignment.permanentNodeId }],
      appliedCanvasCommands: [
        {
          commandId: 'document-first-command',
          graphRevision: initial.revision + 1,
          changedNodeIds: [assignment.permanentNodeId],
          changedEdgeIds: [],
          nodeIdentityAssignments: [assignment],
          appliedAt: initial.updatedAt,
        },
      ],
    }
    let rejectFirst: ((error: Error) => void) | undefined
    const firstRequest = new Promise<never>((_resolve, reject) => {
      rejectFirst = reject
    })
    const applyCanvasCommand = vi.fn(() => firstRequest)
    const client = new CanvasCommandClient({ applyCanvasCommand }, initial, () => 'document-first-command')

    client.stage(initial, local, [{ type: 'add_nodes', nodes: [draft] }])
    const pending = client.saveAcknowledgement(local, initial.revision)
    expect(client.acceptInFlightCommandDocumentEvent(saved)).toEqual({
      workflow: saved,
      nodeIdentityAssignments: [assignment],
    })
    rejectFirst?.(new Error('IPC response lost after document event'))

    await expect(pending).resolves.toEqual({
      workflow: saved,
      nodeIdentityAssignments: [assignment],
    })
    expect(applyCanvasCommand).toHaveBeenCalledTimes(1)
  })
})
