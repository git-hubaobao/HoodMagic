import {
  type AssetItem,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  workflowExecutionInputEdges,
  type WorkflowImageGenerationNode,
  type WorkflowVideoGenerationNode,
  type WorkflowTextGenerationNode,
  sanitizeWorkflowDocument,
  validateWorkflowDocument,
} from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { bindCanvasMaterials } from './canvasMaterialBinding'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { removeWorkflowEdges } from '../../../workflow/canvasModel'
import { deriveCanvasOperations } from './CanvasCommandClient'
import { textInputRunDisabledReason } from '../../../components/workflow/textInputPresentation'

const asset = (id: string, assetType: 'Image' | 'Video' = 'Image') =>
  ({
    id,
    name: id,
    assetType,
    status: 'Active',
    namespace: 'hoodmagic',
    assetUrl: `asset://${id}`,
    url: `asset://${id}`,
  }) as AssetItem
const video = () => {
  const workflow = createPrimaryWorkflow('materials')
  const base = workflow.nodes.find((n) => n.type === 'video_generation') as WorkflowVideoGenerationNode
  return {
    ...workflow,
    nodes: [
      {
        ...base,
        id: 'target',
        data: {
          ...base.data,
          generationMode: 'reference' as NonNullable<WorkflowVideoGenerationNode['data']['generationMode']>,
        },
      },
    ],
    edges: [],
  }
}
it('binds mixed text library materials to fixed originals, preserves order, removes only references and reloads incompatible models without dropping context', () => {
  const text: WorkflowTextGenerationNode = {
    id: 'writer', type: 'text_generation', position: { x: 0, y: 0 },
    data: { label: 'Writer', prompt: 'Describe', documentText: 'Keep body', modelConfigId: 'vision', providerId: '', model: 'Vision', temperature: 0.7, maxTokens: 100 },
  }
  const current = { ...createPrimaryWorkflow('mixed-text'), nodes: [text], edges: [] }
  const materials = [asset('image'), asset('video', 'Video'), { ...asset('audio'), assetType: 'Audio' as const }]
  const { next, operations } = bindCanvasMaterials(current, text.id, materials, 'reference')
  expect(next.nodes.find(node => node.id === text.id)).toEqual(text)
  expect(next.edges.map(edge => [edge.order, edge.binding])).toEqual(materials.map((item, index) => [
    index, { mode: 'asset', sourceNodeId: next.edges[index]!.sourceNodeId, assetId: item.id },
  ]))
  expect(reduceCanvasOperations(current, operations).workflow).toMatchObject({ nodes: next.nodes, edges: next.edges })
  const sources = next.nodes.filter(node => node.id !== text.id)
  let history = commitHistory(createHistory(current), next, operations)
  const removed = removeWorkflowEdges(next, [next.edges[1]!.id])
  expect(removed.edges.map(edge => edge.order)).toEqual([0, 1])
  history = commitHistory(history, removed, deriveCanvasOperations(next, removed))
  expect(history.present.nodes.filter(node => node.id !== text.id)).toEqual(sources)
  history = undoHistory(history)
  expect(history.present.edges).toEqual(next.edges)
  history = redoHistory(history)
  expect(history.present.edges).toEqual(removed.edges)
  const switched = {
    ...history.present,
    nodes: history.present.nodes.map(node => node.id === text.id ? { ...text, data: { ...text.data, modelConfigId: 'blind', model: 'Text only' } } : node),
  }
  const saved = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(switched)))!
  expect(saved, JSON.stringify(validateWorkflowDocument(switched))).toBeDefined()
  const retained = saved.nodes.find(node => node.id === text.id) as WorkflowTextGenerationNode
  expect(retained.type).toBe('text_generation')
  expect(retained.data.documentText).toBe('Keep body')
  expect(saved.edges).toEqual(switched.edges)
  expect(saved.nodes.filter(node => node.id !== text.id).map(node => node.id)).toEqual(sources.map(node => node.id))
  expect(textInputRunDisabledReason(saved, retained, [{ id: 'blind', label: 'Text only', model: 'Text only', providerId: '', supportsImageInput: false }], 'en')).toContain('text model')
})
it('binds ordered batches in one replayable command transaction', () => {
  const current = video()
  const { next, operations } = bindCanvasMaterials(current, 'target', [asset('A'), asset('B'), asset('C')], 'reference')
  expect(next.edges).toHaveLength(3)
  expect(next.edges.map((e) => next.nodes.find((n) => n.id === e.sourceNodeId)?.data)).toEqual([
    expect.objectContaining({ assetId: 'A' }),
    expect.objectContaining({ assetId: 'B' }),
    expect.objectContaining({ assetId: 'C' }),
  ])
  expect(reduceCanvasOperations(current, operations).workflow.nodes).toEqual(next.nodes)
  expect(reduceCanvasOperations(current, operations).workflow.edges).toEqual(next.edges)
})
it('imports frame assets as candidates and writes only explicit pinned slots, preserving unused candidates on replacement', () => {
  const current = video()
  current.nodes[0]!.data.generationMode = 'first_last_frame'
  current.nodes[0]!.data.frameInputs = { version: 1, slots: [] }
  let result = bindCanvasMaterials(current, 'target', [asset('A')], 'first_frame')
  result = bindCanvasMaterials(result.next, 'target', [asset('B')], 'last_frame')
  const firstPair = result.next
  result = bindCanvasMaterials(firstPair, 'target', [asset('C')], 'first_frame')
  const target = result.next.nodes.find(node => node.id === 'target') as WorkflowVideoGenerationNode
  expect(result.next.edges).toHaveLength(3) // replaced A remains a candidate, not an actual input.
  expect(result.next.edges.every(edge => edge.inputRole === undefined)).toBe(true)
  expect(target.data.frameInputs!.slots.map(slot => slot.source)).toEqual([
    { kind: 'asset', assetId: 'B' }, { kind: 'asset', assetId: 'C' },
  ])
  expect(workflowExecutionInputEdges(result.next, 'target').map(edge => edge.inputRole)).toEqual(['first_frame', 'last_frame'])
  expect(reduceCanvasOperations(firstPair, result.operations).workflow.nodes).toEqual(result.next.nodes)
  expect(reduceCanvasOperations(firstPair, result.operations).workflow.edges).toEqual(result.next.edges)
})
it('binds last frame first and replaces only the selected role', () => {
  const current = video()
  current.nodes[0]!.data.generationMode = 'first_last_frame'
  let result = bindCanvasMaterials(current, 'target', [asset('B')], 'last_frame')
  expect(result.next.edges[0]?.inputRole).toBe('last_frame')
  expect(result.next.edges[0]?.order).toBe(0)
  result = bindCanvasMaterials(result.next, 'target', [asset('A')], 'first_frame')
  result = bindCanvasMaterials(result.next, 'target', [asset('C')], 'first_frame')
  expect(
    result.next.edges.map((e) => [e.inputRole, result.next.nodes.find((n) => n.id === e.sourceNodeId)?.data]),
  ).toEqual([
    ['last_frame', expect.objectContaining({ assetId: 'B' })],
    ['first_frame', expect.objectContaining({ assetId: 'C' })],
  ])
})
it('replaces video primary without changing auxiliary references and invalidates old ranges', () => {
  const current = video()
  current.nodes[0]!.data = {
    ...current.nodes[0]!.data,
    generationMode: 'edit',
    primarySource: { kind: 'asset', assetId: 'old' },
    editRange: { startSeconds: 1, endSeconds: 2 },
  }
  const withAux = bindCanvasMaterials(current, 'target', [asset('aux')], 'reference').next
  const { next } = bindCanvasMaterials(withAux, 'target', [asset('new', 'Video')], 'primary_video')
  expect(next.nodes.find((n) => n.id === 'target')?.data).toMatchObject({
    primarySource: { kind: 'asset', assetId: 'new' },
    sourceAsset: { assetId: 'new' },
  })
  expect(next.nodes.find((n) => n.id === 'target')?.data).not.toHaveProperty('editRange')
  expect(next.edges).toEqual(withAux.edges)
})
it('invalidates image invocation/mask and pins the replacement uploaded source identity', () => {
  const seed = createPrimaryWorkflow('image')
  const node: WorkflowImageGenerationNode = {
    id: 'image',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Image',
      providerProfileId: 'provider',
      modelConfigId: 'model',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
    },
  }
  const current = {
    ...seed,
    nodes: [
      {
        ...node,
        data: {
          ...node.data,
          functionMode: 'image_editor' as const,
          imageEditorSource: { sourceNodeId: node.id, assetId: 'old' },
          invocationInputs: [
            { kind: 'asset' as const, assetId: 'old', role: 'mask' as const, order: 1, contentIdentity: 'sha256:old' },
          ],
        },
      },
    ],
    edges: [],
  }
  const { next } = bindCanvasMaterials(current, node.id, [asset('new')], 'primary_image')
  expect(next.nodes[0]?.data).toMatchObject({
    imageEditorSource: { sourceNodeId: node.id, assetId: 'new' },
    sourceAsset: { assetId: 'new' },
  })
  expect(next.nodes[0]?.data).not.toHaveProperty('invocationInputs')
})

it('keeps the same real asset identity in two explicit frame slots', () => {
  const current = video()
  current.nodes[0]!.data.generationMode = 'first_last_frame'
  const first = bindCanvasMaterials(current, 'target', [asset('same')], 'first_frame').next
  const { next } = bindCanvasMaterials(first, 'target', [asset('same')], 'last_frame')
  expect(next.edges.map((edge) => edge.inputRole)).toEqual(['first_frame', 'last_frame'])
  expect(new Set(next.edges.map((edge) => edge.sourceNodeId)).size).toBe(1)
})

it('rejects unsupported image editor auxiliary input without clearing the primary or accepting a partial batch', () => {
  const seed = createPrimaryWorkflow('mask-no-aux')
  const editor: WorkflowImageGenerationNode = {
    id: 'editor',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Editor',
      providerProfileId: 'provider',
      modelConfigId: 'image2',
      functionMode: 'image_editor',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const primary = bindCanvasMaterials(
    { ...seed, nodes: [editor], edges: [] },
    editor.id,
    [asset('primary')],
    'primary_image',
  ).next
  expect(() => bindCanvasMaterials(primary, editor.id, [asset('aux1'), asset('aux2')], 'reference')).toThrow(
    '蒙版编辑暂不支持辅助参考',
  )
  expect(primary.edges).toEqual([])
  expect(primary.nodes[0]?.data).toMatchObject({
    sourceAsset: { assetId: 'primary' },
    imageEditorSource: { sourceNodeId: 'editor', assetId: 'primary' },
  })
})
