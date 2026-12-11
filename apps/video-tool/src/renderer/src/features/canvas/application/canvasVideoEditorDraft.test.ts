import {
  type AssetItem,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { canvasVideoEditorDraft, saveCanvasVideoEditorDraft } from './canvasVideoEditorDraft'

it('saves annotation, prompt and newly imported references in one replayable graph batch', () => {
  const base = createPrimaryWorkflow('annotation-save')
  const node = base.nodes.find((node) => node.type === 'video_generation') as WorkflowVideoGenerationNode
  node.data = {
    ...node.data,
    functionMode: 'video_editor',
    generationMode: 'edit',
    modelConfigId: 'official',
    primarySource: { kind: 'asset', assetId: 'primary' },
  }
  const workflow = { ...base, nodes: [node], edges: [] }
  const draft = canvasVideoEditorDraft(workflow, node)
  const saved = {
    ...draft,
    prompt: 'move the marked object',
    referenceAssetIds: ['reference', 'primary'],
    annotationDocument: { id: 'doc', version: 1, sourceRevision: 'revision' },
    annotationPrompt: {
      schemaVersion: 1 as const,
      bindings: [
        { bindingId: 'annotation-entry', entryId: 'entry', frameId: 'frame', sourceRevision: 'revision', timestamp: 1 },
      ],
    },
  }
  const assets: AssetItem[] = [
    {
      id: 'reference',
      name: 'reference',
      assetType: 'Image',
      status: 'Active',
      url: 'asset://reference',
      assetUrl: 'asset://reference',
    },
  ]
  const result = saveCanvasVideoEditorDraft(workflow, node.id, saved, assets)
  const replay = reduceCanvasOperations(workflow, result.operations).workflow
  expect(replay.nodes).toEqual(result.next.nodes)
  expect(replay.edges).toEqual(result.next.edges)
  expect(result.next.edges).toHaveLength(1)
  expect(result.next.nodes.find((item) => item.id === node.id)?.data).toMatchObject({
    prompt: saved.prompt,
    annotationDocument: saved.annotationDocument,
    annotationPrompt: saved.annotationPrompt,
    primarySource: node.data.primarySource,
  })
  expect(node.data.prompt).not.toBe(saved.prompt)
  expect(
    canvasVideoEditorDraft(
      result.next,
      result.next.nodes.find((item) => item.id === node.id) as WorkflowVideoGenerationNode,
    ).annotationPrompt,
  ).toEqual(saved.annotationPrompt)
  expect(() =>
    saveCanvasVideoEditorDraft(workflow, node.id, { ...saved, source: { kind: 'asset', assetId: 'other' } }, assets),
  ).toThrow('编辑上下文')
})
