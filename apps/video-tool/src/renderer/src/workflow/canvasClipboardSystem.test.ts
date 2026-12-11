import { describe, expect, it } from 'vitest'
import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
const frameFixture = (): WorkflowDocument => {
  const image = (id: string): WorkflowNode => ({
    id,
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: id,
      providerProfileId: '',
      modelConfigId: 'image-model',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  })
  return {
    id: 'frames',
    projectId: 'frames-project',
    name: 'Frames',
    version: 1,
    revision: 0,
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: '2026-10-06T00:00:00.000Z',
    updatedAt: '2026-10-06T00:00:00.000Z',
    nodes: [
      image('A'),
      image('B'),
      image('C'),
      {
        id: 'video',
        type: 'video_generation',
        position: { x: 1, y: 1 },
        data: {
          label: 'Video',
          prompt: 'Animate',
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          watermark: false,
          returnLastFrame: false,
          enableWebSearch: false,
          generationMode: 'first_last_frame',
          frameInputs: {
            version: 1,
            slots: [
              {
                role: 'first_frame',
                edgeId: 'edge-A',
                sourceNodeId: 'A',
                source: { kind: 'generation_artifact', runId: 'A-V1', artifactId: 'A-V1-image-2' },
              },
              {
                role: 'last_frame',
                edgeId: 'edge-B',
                sourceNodeId: 'B',
                source: { kind: 'generation_artifact', runId: 'B-V2', artifactId: 'B-V2-image' },
              },
            ],
          },
        },
      } as WorkflowNode,
    ],
    edges: ['A', 'B', 'C'].map((id, order) => ({
      id: `edge-${id}`,
      sourceNodeId: id,
      sourceHandle: 'image',
      targetNodeId: 'video',
      targetHandle: 'referenceImages',
      order,
    })),
  }
}


import { workflowExecutionInputEdges, encodeWorkflowMaterialMention, compileCanvasGraphGenerationInput } from '@hoodmagic/video-core'
import { copyCanvasSelection, createCanvasPasteIdentity, applyCanvasPasteSelection } from './canvasClipboardModel'

function paste() {
  const workflow = frameFixture()
  const video = workflow.nodes.find(n => n.type === 'video_generation')!
  if (video.type !== 'video_generation') throw new Error('fixture')
  video.data.prompt = `literal edge-A ${encodeWorkflowMaterialMention('edge:edge-A')}`
  video.data.videoOperationDrafts = {normal: structuredClone(video.data)}
  const source = workflow.nodes[0]!
  if ('importedSelection' in source || source.type === 'image_generation') source.importedSelection = {mode: 'pinned', snapshotId: 'snapshot-A', outputId: 'output-A'}
  const clipboard = copyCanvasSelection(workflow, new Set(workflow.nodes.map(n => n.id)))
  let seq = 0
  const identity = createCanvasPasteIdentity(clipboard, () => `copy-${++seq}`)
  return {identity, result: applyCanvasPasteSelection(workflow, {type: 'paste-selection', clipboard, identity})}
}
describe('Canvas clipboard system regressions', () => {
  it('S10 retains fixed frame owners while remapping active and inactive edge identities', () => {
    const {identity, result} = paste()
    expect(workflowExecutionInputEdges(result.workflow, identity.nodeIds.video!)).toHaveLength(2)
    const node = result.workflow.nodes.find(n => n.id === identity.nodeIds.video!)!
    expect(node.data).toMatchObject({frameInputs: {slots: [{edgeId: identity.edgeIds['edge-A'], sourceNodeId: 'A'}, {edgeId: identity.edgeIds['edge-B'], sourceNodeId: 'B'}]}, videoOperationDrafts: {normal: {frameInputs: {slots: [{edgeId: identity.edgeIds['edge-A']}, {edgeId: identity.edgeIds['edge-B']}]}}}})
  })
  it('compiles pasted fixed frame inputs with exact original owners, versions and roles', () => {
    const {identity, result} = paste()
    const target = result.workflow.nodes.find(n => n.id === identity.nodeIds.video)!
    if (target.type !== 'video_generation') throw new Error('fixture')
    target.data.prompt = 'Animate'
    const compiled = compileCanvasGraphGenerationInput({
      workflow: result.workflow, targetNodeId: target.id,
      catalog: () => ({providerId: 'fixture', modelId: 'fixture', outputMediaKind: 'video', acceptedInputMediaKinds: ['image']}),
      selections: {},
      candidates: Object.fromEntries(['A', 'B'].map(id => [id, [{runId: id === 'A' ? 'A-V1' : 'B-V2', artifactId: id === 'A' ? 'A-V1-image-2' : 'B-V2-image', status: 'succeeded', acceptedAt: '', outputIndex: 0, resolvable: true}]])),
      artifacts: Object.fromEntries(['A', 'B'].map(id => {
        const artifactId = id === 'A' ? 'A-V1-image-2' : 'B-V2-image'
        return [artifactId, {artifactId, runId: id === 'A' ? 'A-V1' : 'B-V2', sourceNodeId: id, mediaKind: 'image', role: 'image', locatorKind: 'controlled_local', origin: 'provider_generation', availability: 'available', contentIdentity: `sha256:${'a'.repeat(64)}`, contentHash: 'a'.repeat(64)}]
      }))
    })
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.snapshot.references.map(ref => [ref.sourceNodeId, ref.source, ref.role, ref.order])).toEqual([
      ['A', {kind: 'generation_artifact', runId: 'A-V1', artifactId: 'A-V1-image-2'}, 'first_frame', 0],
      ['B', {kind: 'generation_artifact', runId: 'B-V2', artifactId: 'B-V2-image'}, 'last_frame', 1],
    ])
  })
  it('keeps an inactive fixed primary candidate on its immutable producer', () => {
    const workflow = frameFixture()
    const target = workflow.nodes.at(-1)!
    if (target.type !== 'video_generation') throw new Error('fixture')
    target.data.videoOperationDrafts = {edit: {...target.data, primarySourceNodeId: 'A', primarySource: {kind: 'generation_artifact', runId: 'old-run', artifactId: 'old-artifact'}}}
    delete target.data.frameInputs
    delete target.data.videoOperationDrafts.edit!.frameInputs
    const clipboard = copyCanvasSelection(workflow, new Set(workflow.nodes.map(node => node.id)))
    let i = 0; const identity = createCanvasPasteIdentity(clipboard, () => `primary-${++i}`)
    const result = applyCanvasPasteSelection(workflow, {type: 'paste-selection', clipboard, identity})
    expect(result.workflow.edges.find(edge => edge.id === identity.edgeIds['edge-A'])?.sourceNodeId).toBe('A')
    expect(result.workflow.nodes.find(node => node.id === identity.nodeIds.video)?.data).toMatchObject({videoOperationDrafts: {edit: {primarySourceNodeId: 'A'}}})
  })
  it('copies a fixed-frame target alone with its exact incoming dependencies', () => {
    const workflow = frameFixture()
    const clipboard = copyCanvasSelection(workflow, new Set(['video']))
    let i = 0; const identity = createCanvasPasteIdentity(clipboard, () => `target-${++i}`)
    const result = applyCanvasPasteSelection(workflow, {type: 'paste-selection', clipboard, identity})
    expect(workflowExecutionInputEdges(result.workflow, identity.nodeIds.video!)).toHaveLength(2)
    expect(result.workflow.edges.filter(edge => edge.targetNodeId === identity.nodeIds.video).map(edge => edge.sourceNodeId)).toEqual(['A', 'B'])
  })
  it('S11 rewrites structured mentions and does not impersonate imported snapshot owners', () => {
    const {identity, result} = paste()
    expect(result.workflow.nodes.find(n => n.id === identity.nodeIds.video!)?.data).toMatchObject({prompt: `literal edge-A ${encodeWorkflowMaterialMention(`edge:${identity.edgeIds['edge-A']}`)}`})
    expect(result.workflow.nodes.find(n => n.id === identity.nodeIds.A)).not.toHaveProperty('importedSelection')
  })
})

it('retains historical asset frame ownership when the visible source has been replaced', () => {
  const workflow = frameFixture()
  workflow.nodes[0] = {id: 'A', type: 'image_asset', position: {x: 0,y: 0}, data: {assetId: 'asset-B', assetUrl: 'url', name: 'B', namespace: 'public', status: 'Active'}}
  workflow.edges[0]!.binding = {mode: 'asset', sourceNodeId: 'A', assetId: 'asset-A'}
  const target = workflow.nodes.at(-1)!
  if (target.type !== 'video_generation') throw Error('fixture')
  target.data.frameInputs = {version: 1, slots: [{role: 'first_frame', edgeId: 'edge-A', sourceNodeId: 'A', source: {kind: 'asset', assetId: 'asset-A'}}]}
  const clipboard = copyCanvasSelection(workflow, new Set(workflow.nodes.map(node => node.id)))
  let i = 0; const identity = createCanvasPasteIdentity(clipboard, () => `asset-${++i}`)
  const result = applyCanvasPasteSelection(workflow, {type: 'paste-selection', clipboard, identity})
  expect(result.workflow.edges.find(edge => edge.id === identity.edgeIds['edge-A'])).toMatchObject({sourceNodeId: 'A', binding: {mode: 'asset', sourceNodeId: 'A', assetId: 'asset-A'}})
  expect(result.workflow.nodes.find(node => node.id === identity.nodeIds.video)?.data).toMatchObject({frameInputs: {slots: [{sourceNodeId: 'A'}]}})
})
