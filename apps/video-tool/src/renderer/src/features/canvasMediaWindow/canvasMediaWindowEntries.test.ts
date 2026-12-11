import {
  createPrimaryWorkflow,
  type WorkflowImageGenerationNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { ImageEditorSourceBinding } from '../../components/workflow/imageEditorSourceBinding'
import { canvasLinkedImageEditorEntry, canvasImageEditorEntry, canvasImageEditorPreview, canvasVideoEditorEntry } from './canvasMediaWindowEntries'

const workflow = createPrimaryWorkflow('entry-identities')
const image = (): WorkflowImageGenerationNode => ({
  id: 'existing-image-editor',
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    functionMode: 'image_editor',
    label: 'Image editor',
    prompt: '',
    providerProfileId: '',
    modelConfigId: '',
    size: 'auto',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
  },
})
const binding = (): ImageEditorSourceBinding => ({
  editorNodeId: 'existing-image-editor',
  sourceNodeId: 'original-source-node',
  origin: 'incoming_edge',
  preview: { kind: 'url', source: 'local', url: 'hoodmagic-image://artifact/V1-image' },
  maskSource: {
    kind: 'binding',
    binding: {
      kind: 'generation_artifact',
      runId: 'V1-run',
      artifactId: 'V1-image',
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
    },
  },
})

describe('Canvas native media entry identities', () => {
  it('opens a linked imported selection using its exact snapshot/output identity', () => {
    const target = image()
    const source = { ...image(), id: 'source', importedSelection: { mode: 'pinned' as const, snapshotId: 'snapshot', outputId: 'image' } }
    const graph = { ...workflow, nodes: [source, target], edges: [{ id: 'edge', sourceNodeId: source.id, sourceHandle: 'image' as const, targetNodeId: target.id, targetHandle: 'referenceImages' as const, order: 0 }] }
    expect(canvasLinkedImageEditorEntry(graph, target)).toEqual({ nodeId: 'source', source: { kind: 'imported_result', snapshotId: 'snapshot', outputId: 'image' }, target: { kind: 'existing', nodeId: target.id } })
    graph.edges.push({ ...graph.edges[0]!, id: 'ambiguous' })
    expect(canvasLinkedImageEditorEntry(graph, target)).toBeUndefined()
  })
  it('distinguishes the incoming source node from the existing image editor target', () => {
    expect(canvasImageEditorEntry(image(), binding())).toEqual({
      nodeId: 'original-source-node',
      source: { kind: 'generation_artifact', runId: 'V1-run', artifactId: 'V1-image' },
      target: { kind: 'existing', nodeId: 'existing-image-editor' },
    })
  })
  it('uses the retained image invocation, never a mask or preview URL as primary input', () => {
    const node = image()
    node.data.invocationInputs = [
      { role: 'mask', order: 0, kind: 'asset', assetId: 'mask-not-source', contentIdentity: 'mask' },
      {
        role: 'image',
        order: 0,
        kind: 'generation_artifact',
        runId: 'V0-retained-run',
        artifactId: 'V0-retained-image',
        contentHash: 'b'.repeat(64),
        contentIdentity: 'retained',
      },
    ]
    expect(canvasImageEditorEntry(node, binding())).toEqual({
      nodeId: 'original-source-node',
      source: { kind: 'generation_artifact', runId: 'V0-retained-run', artifactId: 'V0-retained-image' },
      target: { kind: 'existing', nodeId: node.id },
    })
  })
  it('pins managed image inputs to their owning editor, independent of old upstream provenance', () => {
    const node = image()
    node.data.imageEditorSource = { sourceNodeId: 'old-upstream-node' }
    node.data.invocationInputs = [
      {
        role: 'image',
        order: 0,
        kind: 'managed_input',
        inputId: 'canvas-only-managed',
        contentHash: 'b'.repeat(64),
        contentIdentity: 'managed',
        mimeType: 'image/png',
        width: 100,
        height: 100,
        sizeBytes: 500,
      },
    ]
    expect(canvasImageEditorEntry(node, binding())).toEqual({
      nodeId: node.id,
      source: { kind: 'managed_input', inputId: 'canvas-only-managed' },
      target: { kind: 'existing', nodeId: node.id },
    })
  })
  it('preserves legacy and asset identities without substituting an unrelated selected artifact', () => {
    const node = image()
    node.data.invocationInputs = [
      {
        role: 'image',
        order: 0,
        kind: 'legacy_artifact',
        legacyArtifactId: 'legacy-original',
        contentHash: 'a'.repeat(64),
        contentIdentity: 'legacy',
      },
    ]
    expect(canvasImageEditorEntry(node)?.source).toEqual({ kind: 'image_artifact', artifactId: 'legacy-original' })
    node.data.invocationInputs = [
      { role: 'image', order: 0, kind: 'asset', assetId: 'material-original', contentIdentity: 'asset' },
    ]
    expect(canvasImageEditorEntry(node)?.source).toEqual({ kind: 'asset', assetId: 'material-original' })
    expect(canvasImageEditorEntry(image())).toBeUndefined()
  })
  it('does not show a newer upstream or own result in place of the retained primary image', () => {
    const node = image()
    node.data.invocationInputs = [
      {
        role: 'image',
        order: 0,
        kind: 'legacy_artifact',
        legacyArtifactId: 'retained-V1',
        contentHash: 'a'.repeat(64),
        contentIdentity: 'V1',
      },
    ]
    const newer = {
      ...binding(),
      preview: { kind: 'url' as const, source: 'local' as const, url: 'hoodmagic-image://artifact/newer-V3' },
    }
    expect(canvasImageEditorPreview(node, [], newer)).toMatchObject({
      kind: 'url',
      url: 'hoodmagic-image://artifact/retained-V1',
    })
    node.data.invocationInputs = [
      {
        role: 'image',
        order: 0,
        kind: 'generation_artifact',
        runId: 'retained-V1-run',
        artifactId: 'retained-V1',
        contentHash: 'a'.repeat(64),
        contentIdentity: 'V1',
      },
    ]
    expect(canvasImageEditorPreview(node, [], newer).kind).toBe('unavailable')
    expect(canvasImageEditorEntry(node, newer)?.source).toEqual({
      kind: 'generation_artifact',
      runId: 'retained-V1-run',
      artifactId: 'retained-V1',
    })
    delete node.data.invocationInputs
    expect(canvasImageEditorPreview(node, [], newer)).toEqual(newer.preview)
  })
  it('opens the exact primary video as input while keeping the existing editor result owner separate', () => {
    const base = workflow.nodes.find((candidate) => candidate.type === 'video_generation')
    if (base?.type !== 'video_generation') throw Error('Video fixture unavailable')
    const node: WorkflowVideoGenerationNode = {
      ...base,
      id: 'existing-video-editor',
      data: {
        ...base.data,
        functionMode: 'video_editor',
        primarySource: { kind: 'generation_artifact', runId: 'V1-video-run', artifactId: 'V1-video' },
        primarySourceNodeId: 'original-video-node',
      },
    }
    expect(canvasVideoEditorEntry(node)).toEqual({
      nodeId: 'original-video-node',
      source: { kind: 'generation_artifact', runId: 'V1-video-run', artifactId: 'V1-video' },
      target: { kind: 'existing', nodeId: node.id },
    })
    delete node.data.primarySource
    expect(canvasVideoEditorEntry(node)).toBeUndefined()
  })
})

it('opens a native imported_result through its exact reference without requiring a generation selection',()=>{
 const target=image();const source={id:'import',type:'imported_result',position:{x:0,y:0},data:{mediaKind:'image',reference:{snapshotId:'snap',outputId:'output'},name:'Imported'}} as const
 const graph={...workflow,nodes:[source,target],edges:[{id:'edge',sourceNodeId:'import',sourceHandle:'image',targetNodeId:target.id,targetHandle:'referenceImages'}]} as any
 expect(canvasLinkedImageEditorEntry(graph,target)).toEqual({nodeId:'import',source:{kind:'imported_result',snapshotId:'snap',outputId:'output'},target:{kind:'existing',nodeId:target.id}})
})
