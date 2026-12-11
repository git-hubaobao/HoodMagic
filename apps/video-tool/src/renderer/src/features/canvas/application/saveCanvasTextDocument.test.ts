import {
  type CanvasCommandEnvelope,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { saveCanvasTextDocument } from './saveCanvasTextDocument'

const document = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('text-save'),
  nodes: [
    {
      id: 'text-1',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Text',
        prompt: 'Generate',
        model: 'model',
        providerId: 'provider',
        temperature: 0.7,
        maxTokens: 256,
      },
    },
  ],
  edges: [],
})

describe('confirmed Canvas document saves', () => {
  it('never enters history or autosave on save failure; cancel leaves the original document intact', async () => {
    const base = document()
    const history = createHistory(base)
    const accept = vi.fn()
    const apply = vi.fn(async () => {
      throw new Error('Synthetic disk failure')
    })
    await expect(
      saveCanvasTextDocument({
        nodeId: 'text-1',
        documentText: 'Cancelled draft',
        visibleDocument: 'Original selected artifact',
        createCommandId: () => 'failed-edit',
        flush: async () => base,
        apply,
        readHistory: () => history,
        accept,
      }),
    ).rejects.toThrow('disk failure')
    expect(accept).not.toHaveBeenCalled()
    expect(history.present).toEqual(base)
    expect(history.past).toEqual([])
  })
  it('undo restores the visible selected text, redo is a fresh selection intent and neither changes the prompt', async () => {
    const base = document()
    let history = createHistory(base)
    let submitted: CanvasCommandEnvelope | undefined
    await saveCanvasTextDocument({
      nodeId: 'text-1',
      documentText: 'Edited draft',
      visibleDocument: 'Original selected artifact',
      selection: { revision: 3, runId: 'run-old', artifactId: 'artifact-old' },
      createCommandId: () => 'successful-edit',
      flush: async () => base,
      apply: async (command) => {
        submitted = command
        const next = reduceCanvasOperations(base, command.operations).workflow
        return {
          ok: true,
          result: {
            commandId: command.commandId,
            workflow: next,
            graphRevision: next.revision,
            changedNodeIds: ['text-1'],
            changedEdgeIds: [],
            nodeIdentityAssignments: [],
            duplicate: false,
          },
        }
      },
      readHistory: () => history,
      accept: (_workflow, confirmed) => {
        history = confirmed
      },
    })
    expect(submitted?.operations[0]).toHaveProperty('selection.artifactId', 'artifact-old')
    expect(history.pastOperations.at(-1)?.forward[0]).not.toHaveProperty('selection')
    history = undoHistory(history)
    expect(history.present.nodes[0]?.data).toMatchObject({
      documentText: 'Original selected artifact',
      prompt: 'Generate',
    })
    history = redoHistory(history)
    expect(history.present.nodes[0]?.data).toMatchObject({ documentText: 'Edited draft', prompt: 'Generate' })
  })
})
