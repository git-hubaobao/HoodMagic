import {
  createCanvasPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
  type WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { expect, test } from 'vitest'
import { acknowledgeCanvasHistory, commitHistory, createHistory, redoHistory, undoHistory } from './history'

const node = (bodyRevision: number, documentText = 'Original'): WorkflowTextGenerationNode => ({
  id: 'text-1',
  type: 'text_generation',
  position: { x: 10, y: 20 },
  data: {
    label: 'Text',
    prompt: '',
    providerId: 'openai',
    model: 'gpt-5.5',
    temperature: 0.3,
    maxTokens: 2048,
    documentText,
    documentGuard: { instanceId: 'owned-instance', bodyRevision },
  },
})
const document = (bodyRevision: number, documentText = 'Original'): WorkflowDocument => ({
  ...createCanvasPrimaryWorkflow('guard-history', '2026-10-20T00:00:00.000Z'),
  nodes: [node(bodyRevision, documentText)],
})
const body = (value: WorkflowDocument) => value.nodes[0] as WorkflowTextGenerationNode

test('Main text guard updates do not create undo entries while actual body edits do', () => {
  const base = document(1),
    history = commitHistory(createHistory(base), document(2))
  expect(history.past).toHaveLength(0)
  const operations = [{ type: 'edit_text_document' as const, nodeId: 'text-1', documentText: 'User edit' }]
  const acknowledged = {
    ...reduceCanvasOperations(history.present, operations).workflow,
    nodes: [node(3, 'User edit')],
  }
  const edited = commitHistory(history, acknowledged, operations)
  expect(edited.past).toHaveLength(1)
  expect(body(edited.present).data.documentText).toBe('User edit')
  expect(body(edited.present).data.documentGuard?.bodyRevision).toBe(3)
})

test('text undo and redo retain the latest Main guard and undo only the document content', () => {
  const base = document(1),
    operations = [{ type: 'edit_text_document' as const, nodeId: 'text-1', documentText: 'Edited' }]
  const history = commitHistory(createHistory(base), document(2, 'Edited'), operations)
  const undone = undoHistory(history)
  expect(body(undone.present).data.documentText).toBe('Original')
  expect(body(undone.present).data.documentGuard).toEqual(body(history.present).data.documentGuard)
  const redone = redoHistory({ ...undone, present: document(3) })
  expect(body(redone.present).data.documentText).toBe('Edited')
  expect(body(redone.present).data.documentGuard?.bodyRevision).toBe(3)
})

test('an in-flight layout acknowledgement advances Main text guard without dropping a newer local layout', () => {
  const base = document(1),
    moved = { ...base, nodes: [{ ...node(1), position: { x: 55, y: 66 } }] }
  const next = acknowledgeCanvasHistory(createHistory(moved), document(2), [])
  expect(body(next.present).position).toEqual({ x: 55, y: 66 })
  expect(body(next.present).data.documentGuard?.bodyRevision).toBe(2)
})
