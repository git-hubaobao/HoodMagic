import {
  createCanvasPrimaryWorkflow,
  createPrimaryWorkflow,
  type VideoGenerationRequest,
  type WorkflowDocument,
  type WorkflowEvent,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { describe, expect, test, vi } from 'vitest'

import { CANVAS_COMMAND_IPC_CHANNEL } from '../../shared/ipc/canvasCommands'
import { registerWorkflowIpc, WORKFLOW_IPC_CHANNELS, type WorkflowIpcHandler } from './registerWorkflowIpc'
import { StaleWorkflowRevisionError } from './workflowRepository'

const createRun = (workflowId: string): WorkflowVideoNodeRun => {
  const request: VideoGenerationRequest = {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'Animate the city at night.',
    mode: 'text_only',
    content: [{ type: 'text', text: 'Animate the city at night.' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: true,
  }

  return {
    id: 'run-1',
    commandId: 'command-1',
    workflowId,
    nodeId: 'video-1',
    status: 'queued',
    inputSnapshot: {
      promptNodeId: 'prompt-1',
      prompt: request.prompt,
      references: [],
      provider: request.provider ?? 'hoodmagic',
      providerProfileFingerprint: 'profile-1',
      model: request.model,
      resolution: request.resolution,
      ratio: request.ratio,
      duration: request.duration,
      generateAudio: request.generateAudio,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
    inputFingerprint: 'input-1',
    request,
    taskId: 'task-1',
    createdAt: '2026-07-12T10:00:00.000Z',
    updatedAt: '2026-07-12T10:00:01.000Z',
  }
}

const createHandlerHarness = () => {
  const handlers = new Map<string, WorkflowIpcHandler>()
  return {
    handlers,
    registrar: {
      handle: (channel: string, handler: WorkflowIpcHandler): void => {
        handlers.set(channel, handler)
      },
    },
    invoke: async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const handler = handlers.get(channel)
      if (!handler) {
        throw new Error(`Missing IPC handler: ${channel}`)
      }
      return handler({}, ...args)
    },
  }
}

const rejectUnexpectedCanvasCommand = async (): Promise<never> => {
  throw new Error('Canvas command was not expected in this test.')
}

const withImageReferenceOverflow = (workflow: ReturnType<typeof createPrimaryWorkflow>) => ({
  ...workflow,
  nodes: [
    ...workflow.nodes,
    {
      id: 'image-generation-1',
      type: 'image_generation' as const,
      position: { x: 800, y: 360 },
      data: {
        label: 'Image generation',
        providerProfileId: 'image-profile-1',
        modelConfigId: 'image-model-1',
        size: '1024x1024',
        quality: 'auto' as const,
        outputFormat: 'png' as const,
        count: 1,
      },
    },
    ...Array.from({ length: 17 }, (_, index) => ({
      id: `overflow-image-${index}`,
      type: 'image_asset' as const,
      position: { x: 100, y: 500 + index * 20 },
      data: {
        assetId: `overflow-asset-${index}`,
        assetUrl: `asset:overflow-asset-${index}`,
        publicUrl: `https://cdn.example.com/overflow-${index}.png`,
        previewUrl: `https://cdn.example.com/overflow-${index}.png`,
        name: `Overflow ${index}`,
        status: 'Active',
        namespace: 'hoodmagic',
      },
    })),
  ],
  edges: [
    ...workflow.edges,
    {
      id: 'edge-prompt-image-generation-1',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text' as const,
      targetNodeId: 'image-generation-1',
      targetHandle: 'prompt' as const,
      order: 0,
    },
    ...Array.from({ length: 17 }, (_, index) => ({
      id: `edge-overflow-${index}`,
      sourceNodeId: `overflow-image-${index}`,
      sourceHandle: 'image' as const,
      targetNodeId: 'image-generation-1',
      targetHandle: 'referenceImages' as const,
      order: index,
    })),
  ],
})

describe('registerWorkflowIpc', () => {
  test('applies strict canvas commands and returns a structured revision conflict', async () => {
    const workflow = createPrimaryWorkflow('canvas-command-ipc')
    const movedWorkflow = {
      ...workflow,
      revision: workflow.revision + 1,
      nodes: workflow.nodes.map((node) => (node.id === 'prompt-1' ? { ...node, position: { x: 10, y: 20 } } : node)),
    }
    const applyCanvasCommand = vi.fn(async () => ({
      commandId: 'move-1',
      workflow: movedWorkflow,
      graphRevision: movedWorkflow.revision,
      changedNodeIds: ['prompt-1'],
      changedEdgeIds: [],
      nodeIdentityAssignments: [],
      duplicate: false,
    }))
    const run = createRun(workflow.id)
    const publish = vi.fn<(event: WorkflowEvent) => void>()
    const validateInsertedImageArtifacts = vi.fn(async (_command: unknown): Promise<void> => undefined)
    const harness = createHandlerHarness()
    registerWorkflowIpc(harness.registrar, {
      validateInsertedImageArtifacts,
      repository: {
        getWorkflow: vi.fn(async () => workflow),
        applyCanvasCommand,
        getPrimaryWorkflow: vi.fn(async () => workflow),
        saveWorkflow: vi.fn(async () => workflow),
        listRuns: vi.fn(async () => [run]),
        selectRun: vi.fn(async () => workflow),
      },
      runner: {
        runNode: vi.fn(async () => run),
        retryRun: vi.fn(async () => run),
        cancelRun: vi.fn(async () => run),
      },
      getCanvasWorkflowOwner: vi.fn(async () => workflow.projectId),
      getLegacyPrimaryWorkflowOwner: vi.fn(async () => workflow.projectId),
      publish,
    })
    const command = {
      commandId: 'move-1',
      workflowId: workflow.id,
      expectedGraphRevision: workflow.revision,
      operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 10, y: 20 } } }],
    }

    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, command)).resolves.toMatchObject({
      ok: true,
      result: {
        graphRevision: movedWorkflow.revision,
        changedNodeIds: ['prompt-1'],
        nodeIdentityAssignments: [],
      },
    })
    expect(applyCanvasCommand).toHaveBeenCalledExactlyOnceWith(command)
    expect(validateInsertedImageArtifacts).toHaveBeenCalledExactlyOnceWith(command)
    expect(publish).toHaveBeenCalledWith({ type: 'document_updated', workflow: movedWorkflow })

    const colorCommand = { ...command, commandId: 'group-color', operations: [{ type: 'replace_groups', groups: [{ id: 'g', name: 'Group', color: 'blue' }] }] }
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, colorCommand)).resolves.toMatchObject({ ok: true })
    expect(applyCanvasCommand).toHaveBeenLastCalledWith(colorCommand)
    for (const color of ['#123456', 'red', null]) {
      await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, { ...colorCommand, operations: [{ type: 'replace_groups', groups: [{ id: 'g', name: 'Group', color }] }] })).resolves.toMatchObject({ ok: false, rejected: { code: 'canvas_request_invalid' } })
    }

    applyCanvasCommand.mockRejectedValueOnce(new StaleWorkflowRevisionError(workflow.revision, movedWorkflow))
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, { ...command, commandId: 'move-stale' })).resolves.toEqual({
      ok: false,
      conflict: {
        code: 'graph_revision_conflict',
        expectedGraphRevision: workflow.revision,
        currentGraphRevision: movedWorkflow.revision,
        latestWorkflow: movedWorkflow,
      },
    })
    await expect(
      harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, {
        ...command,
        commandId: 'invalid-command',
        operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 1, y: 2, z: 3 } } }],
      }),
    ).resolves.toMatchObject({ ok: false, rejected: { code: 'canvas_request_invalid' } })
    expect(applyCanvasCommand).toHaveBeenCalledTimes(3)

    const restoreCommand = {
      ...command,
      commandId: 'restore-leading-canvas-elements',
      operations: [
        { type: 'restore_nodes' as const, nodes: [workflow.nodes[0]], insertAt: 0 },
        { type: 'connect_edges' as const, edges: [workflow.edges[0]], insertAt: 0 },
      ],
    }
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, restoreCommand)).resolves.toMatchObject({ ok: true })
    expect(applyCanvasCommand).toHaveBeenLastCalledWith(restoreCommand)

    await expect(
      harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, {
        ...restoreCommand,
        commandId: 'restore-invalid-insertion-index',
        operations: [{ type: 'restore_nodes', nodes: [workflow.nodes[0]], insertAt: 0.5 }],
      }),
    ).resolves.toMatchObject({ ok: false, rejected: { code: 'canvas_request_invalid' } })
    await expect(
      harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, {
        ...restoreCommand,
        commandId: 'replace-rejects-insertion-index',
        operations: [{ type: 'replace_nodes', nodes: [workflow.nodes[0]], insertAt: 0 }],
      }),
    ).resolves.toMatchObject({ ok: false, rejected: { code: 'canvas_request_invalid' } })
    expect(applyCanvasCommand).toHaveBeenCalledTimes(4)
    validateInsertedImageArtifacts.mockRejectedValueOnce(new Error('The selected image is unavailable.'))
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, { ...command, commandId: 'missing-image' })).resolves.toMatchObject({ ok: false, rejected: { code: 'canvas_frame_dependency_invalid' } })
    expect(applyCanvasCommand).toHaveBeenCalledTimes(4)
    workflow.appliedCanvasCommands = [{ commandId: command.commandId, graphRevision: 1, changedNodeIds: [], changedEdgeIds: [], appliedAt: workflow.updatedAt }]
    validateInsertedImageArtifacts.mockRejectedValueOnce(new Error('dependency disappeared after commit'))
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, command)).resolves.toMatchObject({ ok: true })
    publish.mockImplementationOnce(() => { throw new Error('notification failed') })
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, { ...command, commandId: 'event-fails' })).resolves.toMatchObject({ ok: true })
  })

  test('acknowledges a document edit only after Main selection completion and retries the same intent on failure', async () => {
    const workflow = createPrimaryWorkflow('document-edit-ipc')
    const run = createRun(workflow.id)
    const harness = createHandlerHarness()
    const order: string[] = []
    const applyCanvasCommand = vi.fn(async () => {
      order.push('persist')
      return { commandId: 'document-edit', workflow, graphRevision: workflow.revision, changedNodeIds: ['text-1'], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false }
    })
    const completeTextDocumentEdits = vi.fn(async () => { order.push('selection') })
    const publish = vi.fn()
    registerWorkflowIpc(harness.registrar, {
      repository: { applyCanvasCommand, getPrimaryWorkflow: async () => workflow, saveWorkflow: async () => workflow, listRuns: async () => [run], selectRun: async () => workflow },
      runner: { runNode: async () => run, retryRun: async () => run, cancelRun: async () => run },
      getCanvasWorkflowOwner: async () => workflow.projectId, getLegacyPrimaryWorkflowOwner: async () => workflow.projectId,
      applyTextDocumentCommand: async command => { await completeTextDocumentEdits(); return applyCanvasCommand() }, publish,
    })
    const command = { commandId: 'document-edit', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'edit_text_document', nodeId: 'text-1', documentText: '# Revised document', selection: { revision: 2, runId: 'text-run', artifactId: 'text-artifact' } }] }
    completeTextDocumentEdits.mockRejectedValueOnce(new Error('selection revision conflict'))
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, command)).resolves.toMatchObject({ ok: false, unknown: { code: 'canvas_outcome_unknown' } })
    expect(publish).not.toHaveBeenCalled()
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, command)).resolves.toMatchObject({ ok: true })
    expect(completeTextDocumentEdits).toHaveBeenCalledTimes(2)
    expect(order).toEqual(['selection', 'persist'])
    expect(publish).toHaveBeenCalledOnce()
    await expect(harness.invoke(CANVAS_COMMAND_IPC_CHANNEL, { ...command, operations: [{ ...command.operations[0], documentText: 42 }] })).resolves.toMatchObject({ ok: false, rejected: { code: 'canvas_request_invalid' } })
    expect(applyCanvasCommand).toHaveBeenCalledTimes(1)
  })

  test('maps a legacy project folder to its default Canvas workflow owner', async () => {
    const workflow = createPrimaryWorkflow('canvas-new')
    const run = createRun(workflow.id)
    const getPrimaryWorkflow = vi.fn(async () => workflow)
    const getLegacyPrimaryWorkflowOwner = vi.fn(async (projectId: string) => {
      expect(projectId).toBe('folder-new')
      return 'canvas-new'
    })
    const harness = createHandlerHarness()

    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow,
        saveWorkflow: vi.fn(async () => workflow),
        listRuns: vi.fn(async () => [run]),
        selectRun: vi.fn(async () => workflow),
      },
      runner: {
        runNode: vi.fn(async () => run),
        retryRun: vi.fn(async () => run),
        cancelRun: vi.fn(async () => run),
      },
      getCanvasWorkflowOwner: vi.fn(async () => 'canvas-new'),
      getLegacyPrimaryWorkflowOwner,
      publish: vi.fn(),
    })

    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow, 'folder-new')).resolves.toEqual(workflow)
    expect(getLegacyPrimaryWorkflowOwner).toHaveBeenCalledWith('folder-new')
    expect(getPrimaryWorkflow).toHaveBeenCalledWith('canvas-new', createCanvasPrimaryWorkflow)
  })

  test('opens a canvas workflow through its stored owner and rejects chat items', async () => {
    const migratedWorkflow = createPrimaryWorkflow('legacy-project', '2026-07-12T09:00:00.000Z')
    const run = createRun(migratedWorkflow.id)
    const getPrimaryWorkflow = vi.fn(async () => migratedWorkflow)
    const getCanvasWorkflowOwner = vi.fn(async (itemId: string) => {
      if (itemId === 'chat-1') {
        throw new TypeError('Workspace item must be a canvas.')
      }
      return 'legacy-project'
    })
    const harness = createHandlerHarness()

    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow,
        saveWorkflow: vi.fn(async () => migratedWorkflow),
        listRuns: vi.fn(async () => [run]),
        selectRun: vi.fn(async () => migratedWorkflow),
      },
      runner: {
        runNode: vi.fn(async () => run),
        retryRun: vi.fn(async () => run),
        cancelRun: vi.fn(async () => run),
      },
      getCanvasWorkflowOwner,
      getLegacyPrimaryWorkflowOwner: vi.fn(async (projectId: string) => projectId),
      publish: vi.fn(),
    })

    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem, 'canvas-legacy')).resolves.toEqual(
      migratedWorkflow,
    )
    expect(migratedWorkflow.id).toBe('workflow-legacy-project-primary')
    expect(getCanvasWorkflowOwner).toHaveBeenCalledWith('canvas-legacy')
    expect(getPrimaryWorkflow).toHaveBeenCalledWith('legacy-project', createCanvasPrimaryWorkflow)

    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem, 'chat-1')).rejects.toThrow(/canvas/i)
    expect(getPrimaryWorkflow).toHaveBeenCalledTimes(1)
  })

  test('registers the exact command set and delegates successful requests with workflow events', async () => {
    const workflow = createPrimaryWorkflow('project-1', '2026-07-12T09:00:00.000Z')
    const savedWorkflow = { ...workflow, revision: 1, updatedAt: '2026-07-12T10:00:00.000Z' }
    const selectedWorkflow: WorkflowDocument = {
      ...savedWorkflow,
      revision: 2,
      updatedAt: '2026-07-12T10:01:00.000Z',
      nodes: savedWorkflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'run-1',
                selection: {
                  policy: 'pinned' as const,
                  runId: 'run-1',
                  artifactId: 'video:run-1',
                  acceptedAt: '2026-07-12T10:00:00.000Z',
                  availability: 'available' as const,
                  hasNewerVersion: false,
                },
              },
            }
          : node,
      ),
    }
    const run = createRun(workflow.id)
    const getPrimaryWorkflow = vi.fn(async () => workflow)
    const getCanvasWorkflowOwner = vi.fn(async () => 'project-1')
    const saveWorkflow = vi.fn(async () => savedWorkflow)
    const listRuns = vi.fn(async () => [run])
    const selectRun = vi.fn(async () => selectedWorkflow)
    const runNode = vi.fn(async () => run)
    const retryRun = vi.fn(async () => ({ ...run, id: 'run-retry', commandId: 'command-retry' }))
    const cancelRun = vi.fn(async () => ({ ...run, status: 'cancelled' as const }))
    const publish = vi.fn<(event: WorkflowEvent) => void>()
    const harness = createHandlerHarness()

    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow,
        saveWorkflow,
        listRuns,
        selectRun,
      },
      runner: { runNode, retryRun, cancelRun },
      getCanvasWorkflowOwner,
      getLegacyPrimaryWorkflowOwner: vi.fn(async (projectId: string) => projectId),
      publish,
    })

    expect([...harness.handlers.keys()]).toEqual([
      WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem,
      WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow,
      WORKFLOW_IPC_CHANNELS.saveWorkflow,
      WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial,
      CANVAS_COMMAND_IPC_CHANNEL,
      WORKFLOW_IPC_CHANNELS.runWorkflowNode,
      WORKFLOW_IPC_CHANNELS.retryWorkflowRun,
      WORKFLOW_IPC_CHANNELS.listWorkflowRuns,
      WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
      WORKFLOW_IPC_CHANNELS.cancelWorkflowRun,
    ])

    const saveRequest = { workflow, expectedRevision: 0 }
    const runRequest = {
      workflowId: workflow.id,
      nodeId: 'video-1',
      expectedRevision: 1,
      commandId: 'command-1',
    }
    const selectRequest = {
      workflowId: workflow.id,
      nodeId: 'video-1',
      runId: run.id,
      expectedRevision: savedWorkflow.revision,
    }
    const retryRequest = {
      workflowId: workflow.id,
      runId: run.id,
      expectedRevision: 1,
      commandId: 'command-retry',
    }
    const cancelRequest = { workflowId: workflow.id, runId: run.id }

    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow, 'project-1')).resolves.toEqual(workflow)
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.saveWorkflow, saveRequest)).resolves.toEqual(savedWorkflow)
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.runWorkflowNode, runRequest)).resolves.toEqual(run)
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.retryWorkflowRun, retryRequest)).resolves.toMatchObject({
      id: 'run-retry',
      commandId: 'command-retry',
    })
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.listWorkflowRuns, workflow.id, 'video-1')).resolves.toEqual([run])
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.selectWorkflowRun, selectRequest)).resolves.toEqual(
      selectedWorkflow,
    )
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.cancelWorkflowRun, cancelRequest)).resolves.toMatchObject({
      status: 'cancelled',
    })

    expect(getPrimaryWorkflow).toHaveBeenCalledWith('project-1', createCanvasPrimaryWorkflow)
    expect(saveWorkflow).toHaveBeenCalledWith(saveRequest)
    expect(runNode).toHaveBeenCalledWith(runRequest)
    expect(retryRun).toHaveBeenCalledWith(retryRequest)
    expect(listRuns).toHaveBeenCalledWith(workflow.id, 'video-1')
    expect(selectRun).toHaveBeenCalledWith(selectRequest)
    expect(cancelRun).toHaveBeenCalledWith(cancelRequest)
    expect(publish.mock.calls).toEqual([
      [{ type: 'document_updated', workflow: savedWorkflow }],
      [{ type: 'run_updated', run }],
      [
        {
          type: 'run_updated',
          run: { ...run, id: 'run-retry', commandId: 'command-retry' },
        },
      ],
      [{ type: 'document_updated', workflow: selectedWorkflow }],
      [
        {
          type: 'selection_updated',
          workflowId: workflow.id,
          nodeId: 'video-1',
          revision: selectedWorkflow.revision,
          selection: {
            policy: 'pinned',
            runId: 'run-1',
            artifactId: 'video:run-1',
            acceptedAt: '2026-07-12T10:00:00.000Z',
            availability: 'available',
            hasNewerVersion: false,
          },
          occurredAt: selectedWorkflow.updatedAt,
          source: 'user',
          selectedRunId: run.id,
        },
      ],
      [{ type: 'run_updated', run: { ...run, status: 'cancelled' } }],
    ])
  })

  test('forwards only exact discriminated material payloads when creating a Canvas generation node', async () => {
    const workflow = createPrimaryWorkflow('canvas-material-ipc')
    const create = vi.fn(async () => ({ workflow, nodeId: 'audio-1' }))
    const harness = createHandlerHarness()

    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow: vi.fn(async () => workflow),
        saveWorkflow: vi.fn(async () => workflow),
        listRuns: vi.fn(async () => []),
        selectRun: vi.fn(async () => workflow),
      },
      runner: {
        runNode: vi.fn(),
        retryRun: vi.fn(),
        cancelRun: vi.fn(),
      },
      getCanvasWorkflowOwner: vi.fn(async () => workflow.projectId),
      getLegacyPrimaryWorkflowOwner: vi.fn(async () => workflow.projectId),
      createCanvasGenerationNodeFromMaterial: { create },
      publish: vi.fn(),
    })

    const request = {
      commandId: 'create-material-1',
      workflowId: workflow.id,
      expectedWorkflowRevision: workflow.revision,
      position: { x: 120, y: 240 },
    }

    await expect(
      harness.invoke(WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial, {
        ...request,
        material: { kind: 'asset', assetId: 'audio-asset-1' },
      }),
    ).resolves.toEqual({ workflow, nodeId: 'audio-1' })
    await expect(
      harness.invoke(WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial, {
        ...request,
        commandId: 'create-material-2',
        material: { kind: 'text_library', textItemId: 'text-item-1' },
      }),
    ).resolves.toEqual({ workflow, nodeId: 'audio-1' })

    await expect(
      harness.invoke(WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial, {
        ...request,
        commandId: 'create-material-invalid-asset',
        material: { kind: 'asset', assetId: 'audio-asset-1', textItemId: 'text-item-1' },
      }),
    ).rejects.toThrow('unexpected field "textItemId"')
    await expect(
      harness.invoke(WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial, {
        ...request,
        commandId: 'create-material-invalid-text',
        material: { kind: 'text_library', assetId: 'audio-asset-1', textItemId: 'text-item-1' },
      }),
    ).rejects.toThrow('unexpected field "assetId"')

    expect(create).toHaveBeenCalledTimes(2)
    expect(create).toHaveBeenNthCalledWith(1, {
      ...request,
      material: { kind: 'asset', assetId: 'audio-asset-1' },
    })
    expect(create).toHaveBeenNthCalledWith(2, {
      ...request,
      commandId: 'create-material-2',
      material: { kind: 'text_library', textItemId: 'text-item-1' },
    })
  })

  test('keeps legacy video selection read-only while video generation V2 owns mutations', async () => {
    const workflow = createPrimaryWorkflow('legacy-video-selection')
    const run = { ...createRun(workflow.id), mediaKind: 'video' as const }
    const selectRun = vi.fn(async () => workflow)
    const harness = createHandlerHarness()

    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow: vi.fn(async () => workflow),
        saveWorkflow: vi.fn(async () => workflow),
        listRuns: vi.fn(async () => [run]),
        selectRun,
      },
      runner: {
        runNode: vi.fn(async () => run),
        retryRun: vi.fn(async () => run),
        cancelRun: vi.fn(async () => run),
      },
      getCanvasWorkflowOwner: vi.fn(async () => workflow.projectId),
      getLegacyPrimaryWorkflowOwner: vi.fn(async () => workflow.projectId),
      legacyVideoWritesEnabled: false,
      publish: vi.fn(),
    })

    await expect(
      harness.invoke(WORKFLOW_IPC_CHANNELS.selectWorkflowRun, {
        workflowId: workflow.id,
        nodeId: run.nodeId,
        runId: run.id,
        expectedRevision: workflow.revision,
      }),
    ).rejects.toThrow('Legacy video workflow selection is read-only while video generation V2 is enabled.')

    expect(selectRun).not.toHaveBeenCalled()
  })

  test('forwards image output selection atomically and publishes selectedOutputId only after success', async () => {
    const workflow = createPrimaryWorkflow('project-image-selection', '2026-07-17T09:00:00.000Z')
    const imageSelection = {
      policy: 'pinned' as const,
      runId: 'image-run-1',
      artifactId: 'image-artifact-1',
      acceptedAt: '2026-07-17T09:01:00.000Z',
      availability: 'available' as const,
      hasNewerVersion: false,
    }
    const selectedWorkflow: WorkflowDocument = {
      ...workflow,
      revision: workflow.revision + 1,
      updatedAt: '2026-07-17T09:01:00.000Z',
      nodes: [
        ...workflow.nodes,
        {
          id: 'image-1',
          type: 'image_generation' as const,
          position: { x: 400, y: 200 },
          data: {
            label: 'Image',
            providerProfileId: 'profile-1',
            modelConfigId: 'model-1',
            size: '1024x1024',
            quality: 'high',
            outputFormat: 'png',
            count: 1,
            selectedRunId: 'image-run-1',
            selectedOutputId: 'image-output-1',
            selection: imageSelection,
          },
        },
      ],
    }
    const selectRun = vi.fn(async () => selectedWorkflow)
    const publish = vi.fn<(event: WorkflowEvent) => void>()
    const harness = createHandlerHarness()
    const run = createRun(workflow.id)
    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow: vi.fn(async () => workflow),
        saveWorkflow: vi.fn(async () => workflow),
        listRuns: vi.fn(async () => [run]),
        selectRun,
      },
      runner: {
        runNode: vi.fn(async () => run),
        retryRun: vi.fn(async () => run),
        cancelRun: vi.fn(async () => run),
      },
      getCanvasWorkflowOwner: vi.fn(async () => workflow.projectId),
      getLegacyPrimaryWorkflowOwner: vi.fn(async () => workflow.projectId),
      publish,
    })
    const request = {
      workflowId: workflow.id,
      nodeId: 'image-1',
      runId: 'image-run-1',
      expectedRevision: 4,
      outputId: 'image-output-1',
    }

    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.selectWorkflowRun, request)).resolves.toEqual(selectedWorkflow)
    expect(selectRun).toHaveBeenCalledExactlyOnceWith(request)
    expect(publish.mock.calls).toEqual([
      [{ type: 'document_updated', workflow: selectedWorkflow }],
      [
        {
          type: 'selection_updated',
          workflowId: workflow.id,
          nodeId: 'image-1',
          revision: selectedWorkflow.revision,
          selection: imageSelection,
          occurredAt: selectedWorkflow.updatedAt,
          source: 'user',
          selectedRunId: 'image-run-1',
          selectedOutputId: 'image-output-1',
        },
      ],
    ])

    selectRun.mockRejectedValueOnce(new Error('stale revision'))
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.selectWorkflowRun, request)).rejects.toThrow('stale revision')
    expect(publish).toHaveBeenCalledTimes(2)
  })

  test.each([
    { name: 'negative token budget', dataPatch: { maxTokens: -1 } },
    { name: 'zero token budget', dataPatch: { maxTokens: 0 } },
    { name: 'fractional token budget', dataPatch: { maxTokens: 4096.5 } },
    { name: 'one token above the application limit', dataPatch: { maxTokens: 32769 } },
    { name: 'former 128000 token budget on a new text node', dataPatch: { maxTokens: 128000 } },
    { name: 'unsafe integer token budget', dataPatch: { maxTokens: Number.MAX_SAFE_INTEGER + 1 } },
    { name: 'string token budget', dataPatch: { maxTokens: '4096' } },
    { name: 'nonfinite token budget', dataPatch: { maxTokens: Infinity } },
    { name: 'negative temperature', dataPatch: { temperature: -0.1 } },
    { name: 'temperature above the accepted range', dataPatch: { temperature: 2.1 } },
    { name: 'string temperature', dataPatch: { temperature: '0.7' } },
    { name: 'nonfinite temperature', dataPatch: { temperature: Infinity } },
    { name: 'NaN temperature', dataPatch: { temperature: NaN } },
  ])('rejects $name through the registered save IPC before persistence or execution', async ({ dataPatch }) => {
    const workflow = createCanvasPrimaryWorkflow('project-1', '2026-10-29T09:00:00.000Z')
    const run = createRun(workflow.id)
    const saveWorkflow = vi.fn(async () => workflow)
    const runNode = vi.fn(async () => run)
    const retryRun = vi.fn(async () => run)
    const cancelRun = vi.fn(async () => run)
    const applyCanvasCommand = vi.fn(rejectUnexpectedCanvasCommand)
    const publish = vi.fn<(event: WorkflowEvent) => void>()
    const harness = createHandlerHarness()
    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand,
        getPrimaryWorkflow: vi.fn(async () => workflow),
        saveWorkflow,
        listRuns: vi.fn(async () => []),
        selectRun: vi.fn(async () => workflow),
      },
      runner: { runNode, retryRun, cancelRun },
      getCanvasWorkflowOwner: vi.fn(async () => workflow.projectId),
      getLegacyPrimaryWorkflowOwner: vi.fn(async () => workflow.projectId),
      publish,
    })
    const invalidWorkflow = {
      ...workflow,
      nodes: [{
        id: 'text-1', type: 'text_generation', position: { x: 0, y: 0 },
        data: { label: 'Text', prompt: 'Write a short response.', temperature: 0.7, maxTokens: 4096, ...dataPatch },
      }],
    }

    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.saveWorkflow, {
      workflow: invalidWorkflow, expectedRevision: workflow.revision,
    })).rejects.toMatchObject({ name: 'WorkflowIpcValidationError' })
    expect(saveWorkflow).not.toHaveBeenCalled()
    expect(applyCanvasCommand).not.toHaveBeenCalled()
    expect(runNode).not.toHaveBeenCalled()
    expect(retryRun).not.toHaveBeenCalled()
    expect(cancelRun).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
  })

  test.each([
    { name: 'lower boundaries', maxTokens: 1, temperature: 0 },
    { name: 'upper boundaries', maxTokens: 32768, temperature: 2 },
  ])('persists text parameter $name through the same registered save IPC', async ({ maxTokens, temperature }) => {
    const base = createCanvasPrimaryWorkflow('project-1', '2026-10-29T09:00:00.000Z')
    const workflow: WorkflowDocument = {
      ...base,
      nodes: [{
        id: 'text-1', type: 'text_generation', position: { x: 0, y: 0 },
        data: { label: 'Text', prompt: 'Write a short response.', providerId: '', model: '', temperature, maxTokens },
      }],
    }
    const saveWorkflow = vi.fn(async () => workflow)
    const runNode = vi.fn(async () => createRun(workflow.id))
    const publish = vi.fn<(event: WorkflowEvent) => void>()
    const harness = createHandlerHarness()
    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow: vi.fn(async () => workflow),
        saveWorkflow,
        listRuns: vi.fn(async () => []),
        selectRun: vi.fn(async () => workflow),
      },
      runner: { runNode, retryRun: runNode, cancelRun: runNode },
      getCanvasWorkflowOwner: vi.fn(async () => workflow.projectId),
      getLegacyPrimaryWorkflowOwner: vi.fn(async () => workflow.projectId),
      publish,
    })
    const request = { workflow, expectedRevision: workflow.revision }
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.saveWorkflow, request)).resolves.toEqual(workflow)
    expect(saveWorkflow).toHaveBeenCalledExactlyOnceWith(request)
    expect(publish).toHaveBeenCalledExactlyOnceWith({ type: 'document_updated', workflow })
    expect(runNode).not.toHaveBeenCalled()
  })

  test('rejects malformed payloads before delegating or publishing', async () => {
    const workflow = createPrimaryWorkflow('project-1', '2026-07-12T09:00:00.000Z')
    const run = createRun(workflow.id)
    const getPrimaryWorkflow = vi.fn(async () => workflow)
    const getCanvasWorkflowOwner = vi.fn(async () => 'project-1')
    const saveWorkflow = vi.fn(async () => workflow)
    const listRuns = vi.fn(async () => [run])
    const selectRun = vi.fn(async () => workflow)
    const runNode = vi.fn(async () => run)
    const retryRun = vi.fn(async () => run)
    const cancelRun = vi.fn(async () => run)
    const publish = vi.fn<(event: WorkflowEvent) => void>()
    const harness = createHandlerHarness()

    registerWorkflowIpc(harness.registrar, {
      repository: {
        applyCanvasCommand: rejectUnexpectedCanvasCommand,
        getPrimaryWorkflow,
        saveWorkflow,
        listRuns,
        selectRun,
      },
      runner: { runNode, retryRun, cancelRun },
      getCanvasWorkflowOwner,
      getLegacyPrimaryWorkflowOwner: vi.fn(async (projectId: string) => projectId),
      publish,
    })

    const malformedCalls: Array<{ channel: string; args: unknown[] }> = [
      { channel: WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow, args: [''] },
      {
        channel: WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem,
        args: ['canvas-1', 'unexpected'],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow,
        args: ['x'.repeat(201)],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.saveWorkflow,
        args: [{ workflow, expectedRevision: 0 }, 'unexpected'],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.saveWorkflow,
        args: [{ workflow: {}, expectedRevision: 0 }],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.runWorkflowNode,
        args: [
          {
            workflowId: workflow.id,
            nodeId: 'video-1',
            expectedRevision: 0,
            commandId: '',
          },
        ],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.retryWorkflowRun,
        args: [
          {
            workflowId: workflow.id,
            runId: '',
            expectedRevision: 0,
            commandId: 'command-retry',
            unexpected: true,
          },
        ],
      },
      { channel: WORKFLOW_IPC_CHANNELS.listWorkflowRuns, args: [workflow.id, 42] },
      {
        channel: WORKFLOW_IPC_CHANNELS.listWorkflowRuns,
        args: [workflow.id, undefined, 'unexpected'],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
        args: [{ workflowId: workflow.id, nodeId: 'video-1' }],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
        args: [{ workflowId: workflow.id, nodeId: 'video-1', runId: run.id }],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
        args: [{ workflowId: workflow.id, nodeId: 'video-1', runId: run.id, expectedRevision: -1 }],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
        args: [{ workflowId: workflow.id, nodeId: 'video-1', runId: run.id, expectedRevision: 0, outputId: undefined }],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
        args: [{ workflowId: workflow.id, nodeId: 'video-1', runId: run.id, expectedRevision: 0, unexpected: true }],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
        args: [{ workflowId: workflow.id, nodeId: 'video-1', runId: run.id, expectedRevision: 0 }, 'extra'],
      },
      {
        channel: WORKFLOW_IPC_CHANNELS.cancelWorkflowRun,
        args: [{ workflowId: workflow.id, runId: 42 }],
      },
    ]

    for (const call of malformedCalls) {
      await expect(harness.invoke(call.channel, ...call.args)).rejects.toMatchObject({
        name: 'WorkflowIpcValidationError',
      })
    }

    expect(getPrimaryWorkflow).not.toHaveBeenCalled()
    expect(getCanvasWorkflowOwner).not.toHaveBeenCalled()
    expect(saveWorkflow).not.toHaveBeenCalled()
    expect(runNode).not.toHaveBeenCalled()
    expect(retryRun).not.toHaveBeenCalled()
    expect(listRuns).not.toHaveBeenCalled()
    expect(selectRun).not.toHaveBeenCalled()
    expect(cancelRun).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
    const archivedIntent = withImageReferenceOverflow(workflow)
    await expect(harness.invoke(WORKFLOW_IPC_CHANNELS.saveWorkflow, { workflow: archivedIntent, expectedRevision: 0 })).resolves.toEqual(workflow)
    expect(saveWorkflow).toHaveBeenCalledExactlyOnceWith({ workflow: archivedIntent, expectedRevision: 0 })
    expect(runNode).not.toHaveBeenCalled()
  })
})
