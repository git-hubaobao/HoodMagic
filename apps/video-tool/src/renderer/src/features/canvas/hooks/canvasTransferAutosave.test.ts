import type { InterfaceLanguage } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../../shared/video'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { acknowledgeCanvasHistory, createHistory, undoHistory } from '../../../workflow/history'
import { CanvasCommandClient, type CanvasWorkflowAcknowledgement } from '../application/CanvasCommandClient'
import { applyCanvasTransferredDocumentEvent } from './useCanvasWorkflowEvents'

type CanvasCommandResponse = Awaited<ReturnType<VideoToolApi['applyCanvasCommand']>>

describe('live Canvas transfer versus in-flight autosave', () => {
  it('acknowledges preceding permanent allocation once and ignores the delayed old reply after transfer', async () => {
    const initial = createCanvasPrimaryWorkflow('target')
    const draft = {
      id: 'renderer-draft',
      type: 'prompt' as const,
      position: { x: 0, y: 0 },
      data: { label: 'Local prompt', text: 'Preserve me' },
    }
    const local = { ...initial, nodes: [draft] }
    const persisted = { ...draft, id: 'prompt-1' }
    const command = {
      commandId: 'preceding-save',
      graphRevision: 1,
      changedNodeIds: [persisted.id],
      changedEdgeIds: [],
      nodeIdentityAssignments: [{ draftNodeId: draft.id, permanentNodeId: persisted.id }],
      appliedAt: initial.updatedAt,
    }
    const saved: WorkflowDocument = { ...initial, revision: 1, nodes: [persisted], appliedCanvasCommands: [command] }
    const before: WorkflowDocument = { ...saved, revision: 2, name: 'Independent remote metadata' }
    const node = {
      id: 'image-1',
      type: 'image_generation' as const,
      position: { x: 400, y: 0 },
      data: {
        label: 'Transferred',
        modelConfigId: 'original-model',
        providerProfileId: 'provider',
        size: '1024x1024',
        quality: 'high' as const,
        outputFormat: 'png' as const,
        count: 4,
      },
    }
    const transferred = { ...before, revision: 3, nodes: [persisted, node] }
    const response = {
      ok: true as const,
      result: {
        commandId: command.commandId,
        graphRevision: 1,
        workflow: saved,
        changedNodeIds: [persisted.id],
        changedEdgeIds: [],
        nodeIdentityAssignments: command.nodeIdentityAssignments,
        duplicate: false,
      },
    }
    let complete: ((response: CanvasCommandResponse) => void) | undefined
    const client = new CanvasCommandClient(
      {
        applyCanvasCommand: vi.fn(
          () =>
            new Promise<CanvasCommandResponse>((resolve) => {
              complete = resolve
            }),
        ),
      },
      initial,
      () => command.commandId,
    )
    client.stage(initial, local, [{ type: 'add_nodes', nodes: [draft] }])
    const historyRef = { current: createHistory(local) }
    const acknowledge = (value: CanvasWorkflowAcknowledgement) => {
      autosave.acceptAcknowledgement(value)
      historyRef.current = acknowledgeCanvasHistory(historyRef.current, value.workflow, value.nodeIdentityAssignments)
    }
    const autosave = new WorkflowAutosaveQueue(initial, client.saveAcknowledgement, {
      onAcknowledged: (value) => {
        historyRef.current = acknowledgeCanvasHistory(historyRef.current, value.workflow, value.nodeIdentityAssignments)
      },
    })
    autosave.enqueue(local)
    expect(complete).toBeTypeOf('function')
    const scheduleAutosave = vi.fn()
    applyCanvasTransferredDocumentEvent(
      {
        beforeWorkflow: before,
        workflow: transferred,
        receipt: {
          operationId: 'transfer-A',
          state: 'published',
          targetWorkspaceItemId: 'target',
          targetTitle: 'Target',
          workflowId: initial.id,
          nodeId: node.id,
          runId: 'v1',
          artifactId: 'v1-output',
          graphRevision: 3,
        },
      },
      {
        acknowledgeCanvasWorkflow: acknowledge,
        autosave,
        canvasCommandClient: client,
        historyRef,
        languageRef: { current: 'en' as InterfaceLanguage },
        onError: vi.fn(),
        reconcileSelection: vi.fn(),
        replaceHistory: (history) => {
          historyRef.current = history
        },
        scheduleAutosave,
      },
    )
    expect(historyRef.current.present.nodes.map((item) => item.id)).toEqual([persisted.id, node.id])
    expect(historyRef.current.past).toHaveLength(1)
    expect(undoHistory(historyRef.current).present.nodes).toEqual([persisted])
    expect(scheduleAutosave).not.toHaveBeenCalled()
    complete!(response)
    await expect(autosave.flush()).resolves.toMatchObject({ revision: 3, nodes: [persisted, node] })
    expect(autosave.getSnapshot().status).toBe('idle')
    expect(historyRef.current.present.nodes.some((item) => item.id === draft.id)).toBe(false)
  })
})
