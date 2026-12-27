import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { resolveCreativeCanvasSelection } from '../../../../main/creative/CreativeCanvasSelectionReference'
import type { CreativeApi, CreativeCanvasSelectionReference, CreativeSnapshot, CreativeTask } from '../../../../shared/creative/contracts'
import { prepareCanvasAssistantHandoff } from './canvasAssistantHandoff'

async function fixture() {
  const projectId = 'project', sessionId = 'private', owner = 'creator', workItemId = 'board'
  const graph = createPrimaryWorkflow('workflow-owner')
  const text = '前😀后'
  const ports = {
    projects: {
      requireProject: async () => ({ value: { lifecycle: 'active' } }),
      session: async () => ({ projectId, value: { lifecycle: 'active' } }),
      assertTask: async () => {}, canvasWorkflowOwnerId: async () => graph.projectId,
    },
    workflows: { getWorkflow: async () => ({ ...graph, nodes: [{ id: 'node', type: 'text_generation', data: { documentText: text } }] }) },
  } as unknown as Parameters<typeof resolveCreativeCanvasSelection>[0]
  const resolve = (session: string, ref: CreativeCanvasSelectionReference, issue = false) =>
    resolveCreativeCanvasSelection(ports, projectId, session, ref, issue)
  const base = { revision: 3, createdAt: 'now', updatedAt: 'now' }
  const task: CreativeTask = { ...base, kind: 'task', id: 'task', projectId, value: {
    workspaceItemId: workItemId, taskKind: 'canvas', sessionId, phase: 'committed', sortOrder: 0, operationId: 'create',
  } }
  const snapshot: CreativeSnapshot = {
    projects: [{ ...base, kind: 'project', id: projectId, value: { title: 'Project', creationMode: 'canvas', lifecycle: 'active', brief: '' } }],
    sessions: [owner, 'sibling'].map(id => ({ ...base, kind: 'session', projectId, id,
      value: { title: id, role: 'primary', workspaceId: 'workspace', messages: [], draft: 'keep' } })),
    tasks: [{ ...task, value: { ...task.value, sessionId: owner } }],
    documents: [], links: [], work: [], events: [], lastSequence: 1,
  }
  const targets: CreativeCanvasSelectionReference['target'][] = [
    { type: 'node' }, { type: 'port', direction: 'source', handle: 'text' },
    { type: 'text_range', field: 'documentText', start: 1, end: 3, fieldHash: createHash('sha256').update(text).digest('hex') },
  ]
  const references = await Promise.all(targets.map(async target => (await resolve(sessionId, {
    kind: 'canvas_selection', schemaVersion: 1, id: '', projectId, sessionId, workItemId,
    workflowId: graph.id, nodeId: 'node', sourceGraphRevision: graph.revision, target,
  }, true)).reference))
  const calls: string[] = []
  const api: CreativeApi = { async creative(req) {
    calls.push(req.type)
    if (req.type === 'snapshot') return { snapshot }
    if (req.type !== 'inputReferencePreview' || req.reference.kind !== 'canvas_selection') throw new Error('Unexpected operation')
    expect([req.projectId, req.sessionId, req.reference.id]).toEqual([projectId, owner, ''])
    return { result: { state: 'available', ...await resolve(owner, req.reference, true) } }
  } }
  return { source: { api, task, projectId, sessionId, references }, owner, calls, resolve }
}

it('reissues exact private selections through the Main resolver and admits them only for the creator', async () => {
  const { source, owner, calls, resolve } = await fixture()
  const location = await prepareCanvasAssistantHandoff(source, owner, () => true)
  expect(calls).toEqual(['snapshot', ...source.references.map(() => 'inputReferencePreview')])
  expect(location.sessionId).toBe(owner)
  expect(location.canvasAttachment.references).toHaveLength(3)
  for (const [i, ref] of location.canvasAttachment.references.entries()) {
    const original = source.references[i]!
    expect(ref.id).not.toBe(original.id)
    expect(ref.target).toEqual(original.target)
    await expect(resolve(owner, ref)).resolves.toMatchObject({ reference: ref })
    await expect(resolve(owner, { ...original, sessionId: owner })).rejects.toThrow()
  }
})

it('rejects stale owners, cross-project and cancelled batches without exposing a partial selection', async () => {
  const { source, owner, calls } = await fixture()
  await expect(prepareCanvasAssistantHandoff(source, 'sibling', () => true)).rejects.toThrow()
  await expect(prepareCanvasAssistantHandoff({ ...source, projectId: 'foreign' }, owner, () => true)).rejects.toThrow()
  expect(calls).toEqual(['snapshot'])
  await expect(prepareCanvasAssistantHandoff(source, owner, () => calls.length < 3)).rejects.toThrow()
  expect(calls).toEqual(['snapshot', 'snapshot', 'inputReferencePreview'])
  const api: CreativeApi = { async creative(req) {
    const result = await source.api.creative(req)
    return req.type === 'inputReferencePreview' && req.reference.kind === 'canvas_selection' && req.reference.target.type === 'port'
      ? { result: { state: 'available', reference: { ...req.reference, id: 'wrong', target: { type: 'node' } } } } : result
  } }
  await expect(prepareCanvasAssistantHandoff({ ...source, api }, owner, () => true)).rejects.toThrow()
  expect(calls.slice(3)).toEqual(['snapshot', 'inputReferencePreview', 'inputReferencePreview'])
})
