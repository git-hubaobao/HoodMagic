import { describe, expect, it } from 'vitest'
import { compileCanvasGraphContextPrompts, type CompileCanvasGraphInput } from './canvasGraphCompiler'
import { invertCanvasOperations, reduceCanvasOperations, type CanvasOperation } from './canvasOperations'
import type { WorkflowDocument, WorkflowEdge, WorkflowNode, WorkflowVideoGenerationNode } from './shared/types/workflow'
import { createPrimaryWorkflow, sanitizeWorkflowDocument, validateWorkflowConnection, validateWorkflowDocument } from './workflow'
import { clearStoryboardVideoInput, createStoryboardRowEdge, type WorkflowStoryboardSourceNode } from './workflowStoryboard'

const source: WorkflowStoryboardSourceNode = {
  id: 'source-book', type: 'storyboard_source', position: { x: 0, y: 0 },
  data: { bookId: 'canonical-book', rowScope: { kind: 'all' } },
}
const video = (id = 'target'): WorkflowVideoGenerationNode => ({
  id, type: 'video_generation', position: { x: 500, y: 100 },
  data: { label: 'Video', labelMode: 'custom', modelConfigId: 'chosen-model', provider: 'volcengine',
    model: 'doubao-seedance-2-5-260628', prompt: 'Local editable prompt', generationMode: 'reference',
    resolution: '1080p', ratio: '9:16', duration: 10, generateAudio: true, enableWebSearch: true,
    watermark: true, returnLastFrame: true, seed: 0,
    selectedRunId: 'completed-run', selection: { policy: 'pinned', runId: 'completed-run', artifactId: 'completed-video', acceptedAt: '2026-10-23T00:00:00.000Z', availability: 'available', hasNewerVersion: false },
  },
})
const prompt = (id: string, text = id): WorkflowNode => ({
  id, type: 'prompt', position: { x: 0, y: 200 }, data: { label: id, text },
})
const promptEdge = (sourceNodeId: string, id = `edge-${sourceNodeId}`, order = 0): WorkflowEdge => ({
  id, sourceNodeId, sourceHandle: 'text', targetNodeId: 'target', targetHandle: 'prompt', order,
  binding: { mode: 'follow_active', sourceNodeId },
})
const shotEdge = (target = 'target', id = 'shot-edge') => createStoryboardRowEdge(source, 'stable-row', target, id)
const workflow = (nodes: WorkflowNode[], edges: WorkflowEdge[] = []): WorkflowDocument => ({
  ...createPrimaryWorkflow('storyboard-connection-semantics', '2026-10-23T00:00:00.000Z'), nodes, edges,
})
const boundVideo = (): WorkflowVideoGenerationNode => ({
  ...video(), data: { ...video().data, storyboardInput: { overrides: {}, bindingPolicyVersion: 1, source: { bookId: source.data.bookId, rowId: 'stable-row' } } },
})
const targetOf = (document: WorkflowDocument) => {
  const target = document.nodes.find(node => node.id === 'target')
  if (target?.type !== 'video_generation') throw new Error('Target video is missing')
  return target
}

describe('storyboard connections as ordinary reversible Canvas inputs', () => {
  it('accepts a prompt before a shot and a prompt after a shot using the same stable identities', () => {
    const document = workflow([source, video(), prompt('text')])
    const normal = promptEdge('text'), shot = shotEdge()
    expect(validateWorkflowConnection({ ...document, edges: [normal] }, shot)).toEqual({ ok: true })
    expect(validateWorkflowConnection({ ...document, edges: [shot] }, normal)).toEqual({ ok: true })
    const connected = reduceCanvasOperations(document, [{ type: 'connect_edges', edges: [normal, shot] }]).workflow
    expect(validateWorkflowDocument(connected), JSON.stringify(validateWorkflowDocument(connected))).toEqual({ ok: true })
    expect(connected.edges.map(edge => edge.id)).toEqual([normal.id, shot.id])
    expect(connected.edges[1]?.binding).toMatchObject({ bookId: 'canonical-book', rowId: 'stable-row' })
  })

  it('accepts multiple ordinary prompt edges with a live shot and preserves their serialized order', () => {
    const document = workflow([source, boundVideo(), prompt('first'), prompt('second')], [shotEdge(), promptEdge('first')])
    const second = promptEdge('second', 'edge-second', 1)
    expect(validateWorkflowConnection(document, second).ok).toBe(true)
    const connected = reduceCanvasOperations(document, [{ type: 'connect_edges', edges: [second] }]).workflow
    expect(validateWorkflowDocument(connected), JSON.stringify(validateWorkflowDocument(connected))).toEqual({ ok: true })
    expect(sanitizeWorkflowDocument(JSON.parse(JSON.stringify(connected)))?.edges).toEqual(connected.edges)
  })

  it('clears the disconnected shot recipe and direct inputs while preserving the model, output selection and other edges', () => {
    const target = boundVideo()
    target.data.operationReferenceAssets = [{ assetId: 'direct-image', assetUrl: 'hoodmagic-media://asset/direct-image', name: 'Direct', namespace: 'hoodmagic', status: 'Active', mediaType: 'Image' }]
    const normal = promptEdge('text'), original = workflow([source, target, prompt('text')], [normal, shotEdge()])
    const result = reduceCanvasOperations(original, [{ type: 'disconnect_edges', edgeIds: ['shot-edge'] }])
    expect(result.changedNodeIds).toContain('target')
    expect(result.workflow.edges).toEqual([normal])
    expect(targetOf(result.workflow).data).toMatchObject({ modelConfigId: 'chosen-model', provider: 'volcengine',
      model: 'doubao-seedance-2-5-260628', label: 'Video', labelMode: 'custom', prompt: '',
      generationMode: 'reference', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false,
      enableWebSearch: false, watermark: false, returnLastFrame: false,
      selectedRunId: 'completed-run', selection: target.data.selection })
    expect(targetOf(result.workflow).data.storyboardInput).toBeUndefined()
    expect(targetOf(result.workflow).data.operationReferenceAssets).toBeUndefined()
    expect(targetOf(result.workflow).data.seed).toBeUndefined()
    expect(original.nodes[1]).toEqual(target)
  })

  it('clears provider operation parameters and source-only direct inputs rather than leaving hidden active settings', () => {
    const target = boundVideo()
    Object.assign(target.data, { minimax: { promptExpansionMode: 'quality' }, draft: true, outputFormat: 'mov',
      attachments: [{ kind: 'document_asset', assetId: 'brief-document' }],
      primarySource: { kind: 'asset', assetId: 'direct-video' }, primarySourceNodeId: 'old-source',
      annotationDocument: { id: 'annotation', version: 1, sourceRevision: 'revision' },
      annotationPrompt: { schemaVersion: 1, bindings: [] }, editRange: { startSeconds: 0, endSeconds: 2 },
    })
    const cleared = clearStoryboardVideoInput(target)
    for (const key of ['minimax', 'draft', 'outputFormat', 'attachments', 'primarySource', 'primarySourceNodeId', 'annotationDocument', 'annotationPrompt', 'editRange'])
      expect(cleared.data, key).not.toHaveProperty(key)
    expect(cleared.data.modelConfigId).toBe(target.data.modelConfigId)
    expect(cleared.data.selection).toEqual(target.data.selection)
  })

  it('does not clear the recipe when an unrelated prompt edge is disconnected', () => {
    const target = boundVideo(), original = workflow([source, target, prompt('text')], [shotEdge(), promptEdge('text')])
    const result = reduceCanvasOperations(original, [{ type: 'disconnect_edges', edgeIds: ['edge-text'] }])
    expect(targetOf(result.workflow)).toEqual(target)
    expect(result.changedNodeIds).toEqual([])
  })

  it('restores the entire target and original edge positions when undoing a shot disconnection', () => {
    const original = workflow([source, boundVideo(), prompt('text')], [promptEdge('text'), shotEdge()])
    const operations: CanvasOperation[] = [{ type: 'disconnect_edges', edgeIds: ['shot-edge'] }]
    const disconnected = reduceCanvasOperations(original, operations).workflow
    const inverse = invertCanvasOperations(original, operations)
    expect(reduceCanvasOperations(disconnected, inverse).workflow).toEqual(original)
    expect(reduceCanvasOperations(reduceCanvasOperations(disconnected, inverse).workflow, operations).workflow).toEqual(disconnected)
  })

  it('preserves the preconnection local draft when undoing a direct shot-edge connection', () => {
    const original = workflow([source, video(), prompt('text')], [promptEdge('text')])
    const operations: CanvasOperation[] = [{ type: 'connect_edges', edges: [shotEdge()] }]
    const connected = reduceCanvasOperations(original, operations).workflow
    const inverse = invertCanvasOperations(original, operations)
    expect(reduceCanvasOperations(connected, inverse).workflow).toEqual(original)
  })

  it('keeps other prompt edges durable and valid after disconnecting a shot with multiple text inputs', () => {
    const original = workflow([source, boundVideo(), prompt('first'), prompt('second')], [
      promptEdge('second', 'edge-second', 1), shotEdge(), promptEdge('first'),
    ])
    expect(validateWorkflowDocument(original), JSON.stringify(validateWorkflowDocument(original))).toEqual({ ok: true })
    const disconnected = reduceCanvasOperations(original, [{ type: 'disconnect_edges', edgeIds: ['shot-edge'] }]).workflow
    expect(disconnected.edges.map(edge => edge.id)).toEqual(['edge-second', 'edge-first'])
    expect(validateWorkflowDocument(disconnected), JSON.stringify(validateWorkflowDocument(disconnected))).toEqual({ ok: true })
    expect(sanitizeWorkflowDocument(JSON.parse(JSON.stringify(disconnected)))).toEqual(disconnected)
  })

  it('uses the same cleanup for deleting the source and restores source, target and edge order on undo', () => {
    const untouched = video('unrelated'), original = workflow([prompt('text'), source, boundVideo(), untouched], [promptEdge('text'), shotEdge()])
    const operations: CanvasOperation[] = [{ type: 'remove_nodes', nodeIds: [source.id] }]
    const removed = reduceCanvasOperations(original, operations).workflow
    expect(targetOf(removed).data.prompt).toBe('')
    expect(targetOf(removed).data.storyboardInput).toBeUndefined()
    expect(removed.nodes.find(node => node.id === 'unrelated')).toEqual(untouched)
    expect(removed.edges).toEqual([promptEdge('text')])
    expect(reduceCanvasOperations(removed, invertCanvasOperations(original, operations)).workflow).toEqual(original)
  })

  it('clears a valid live shot when its source is deleted even without an optional target recipe hint', () => {
    const original = workflow([source, video()], [shotEdge()])
    expect(validateWorkflowDocument(original).ok).toBe(true)
    const operations: CanvasOperation[] = [{ type: 'remove_nodes', nodeIds: [source.id] }]
    const removed = reduceCanvasOperations(original, operations).workflow
    expect(targetOf(removed).data).toMatchObject({ prompt: '', ratio: '16:9', resolution: '720p', duration: 5, generateAudio: false })
    expect(targetOf(removed).data.seed).toBeUndefined()
    expect(reduceCanvasOperations(removed, invertCanvasOperations(original, operations)).workflow).toEqual(original)
  })
})

describe('ordinary text context order for storyboard shots', () => {
  it('sorts by explicit edge order and stable edge id, retaining generated text provenance', () => {
    const generated: WorkflowNode = { id: 'generated', type: 'text_generation', position: { x: 0, y: 300 },
      data: { label: 'Generated', prompt: 'Task', documentText: 'Newer unselected draft', providerId: '', model: '', temperature: .7, maxTokens: 256 } }
    const pinned: WorkflowEdge = { ...promptEdge('generated', 'edge-b', 2), binding: { mode: 'pinned', sourceNodeId: 'generated', runId: 'text-run', artifactId: 'text-output', contentIdentity: 'text:accepted-version' } }
    const document = workflow([source, boundVideo(), prompt('last', '  Last text  '), generated, prompt('first', ' First text ')], [
      promptEdge('last', 'edge-z', 2), shotEdge(), pinned, promptEdge('first', 'edge-a', 0),
    ])
    const input: CompileCanvasGraphInput = { workflow: document, targetNodeId: 'target', selections: {},
      candidates: { generated: [{ runId: 'text-run', artifactId: 'text-output', status: 'succeeded', acceptedAt: '2026-10-23T00:00:00.000Z', outputIndex: 0, resolvable: true, contentIdentity: 'text:accepted-version' }] },
      artifacts: { 'text-output': { artifactId: 'text-output', runId: 'text-run', sourceNodeId: 'generated', mediaKind: 'text', origin: 'provider_generation', role: 'text', availability: 'available', contentIdentity: 'text:accepted-version', contentHash: 'a'.repeat(64), locatorKind: 'inline_text', text: 'Accepted generated text' } },
      catalog: () => ({ providerId: 'fixture', modelId: 'video', modelConfigId: 'chosen-model', outputMediaKind: 'video', acceptedInputMediaKinds: ['image', 'video', 'audio'] }) }
    const compiled = compileCanvasGraphContextPrompts(input)
    expect(compiled.diagnostics).toEqual([])
    expect(compiled.prompts.map(item => item.text)).toEqual(['First text', 'Accepted generated text', 'Last text'])
    expect(compiled.prompts[1]).toMatchObject({ sourceNodeId: 'generated', artifactId: 'text-output', runId: 'text-run', contentIdentity: 'text:accepted-version' })
    expect(compileCanvasGraphContextPrompts({ ...input, workflow: { ...document, edges: [...document.edges].reverse() } })).toEqual(compiled)
  })
})
