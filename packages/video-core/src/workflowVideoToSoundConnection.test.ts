import { describe, expect, it } from 'vitest'
import type { WorkflowAudioGenerationNode, WorkflowDocument, WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import { createCanvasPrimaryWorkflow, createPrimaryWorkflow, validateWorkflowConnection } from './workflowDocument'

const target = (audioIntent?: WorkflowAudioGenerationNode['data']['audioIntent']): WorkflowAudioGenerationNode => ({
  id: 'sound',
  type: 'audio_generation',
  position: { x: 400, y: 0 },
  data: {
    label: 'Audio',
    prompt: 'Footsteps',
    providerId: 'kling',
    model: '',
    ...(audioIntent ? { audioIntent } : {}),
  },
})
const asset: WorkflowNode = {
  id: 'source',
  type: 'video_asset',
  position: { x: 0, y: 0 },
  data: {
    assetId: 'video-original',
    assetUrl: 'asset://video-original',
    name: 'Video',
    status: 'Active',
    namespace: 'hoodmagic',
  },
}
const generated = (): WorkflowNode => {
  const node = createPrimaryWorkflow('fixture').nodes.find((node) => node.type === 'video_generation')
  if (!node) throw new Error('Missing generation fixture')
  return { ...node, id: 'source' }
}
const edge: WorkflowEdge = {
  id: 'video-input',
  sourceNodeId: 'source',
  sourceHandle: 'video',
  targetNodeId: 'sound',
  targetHandle: 'referenceVideos',
  order: 0,
  binding: { mode: 'follow_active', sourceNodeId: 'source' },
}
const document = (
  source: WorkflowNode,
  intent?: WorkflowAudioGenerationNode['data']['audioIntent'],
): WorkflowDocument => ({
  ...createCanvasPrimaryWorkflow('fixture'),
  nodes: [source, target(intent)],
  edges: [],
})

describe('Canvas video-to-sound structural connections', () => {
  for (const [name, source] of [
    ['asset', asset],
    ['generated', generated()],
  ] as const) {
    it(`accepts ${name} video only for the explicit video-to-sound intent`, () => {
      expect(validateWorkflowConnection(document(source, 'video_to_sound'), edge)).toEqual({ ok: true })
    })
    for (const intent of ['speech', 'sound', 'music', 'text_to_sound', undefined] as const) {
      it(`keeps ${name} video incompatible with ${intent ?? 'legacy unspecified'} audio`, () => {
        expect(validateWorkflowConnection(document(source, intent), edge)).toMatchObject({
          ok: false,
          issues: [{ code: 'incompatible_handles' }],
        })
      })
    }
  }
  it('still rejects a video wired to the audio handle', () => {
    expect(
      validateWorkflowConnection(document(asset, 'video_to_sound'), { ...edge, targetHandle: 'referenceAudios' }),
    ).toMatchObject({
      ok: false,
      issues: [{ code: 'incompatible_handles' }],
    })
  })
  it('preserves duplicate original asset protection', () => {
    const workflow = document(asset, 'video_to_sound')
    workflow.nodes.push({ ...asset, id: 'copy' })
    workflow.edges.push({ ...edge, id: 'existing' })
    expect(validateWorkflowConnection(workflow, { ...edge, sourceNodeId: 'copy' })).toMatchObject({
      ok: false,
      issues: [{ code: 'duplicate_asset_reference' }],
    })
  })
  it('preserves duplicate generated video protection', () => {
    const workflow = document(generated(), 'video_to_sound')
    workflow.edges.push({ ...edge, id: 'existing' })
    expect(validateWorkflowConnection(workflow, edge)).toMatchObject({
      ok: false,
      issues: [{ code: 'duplicate_generated_reference' }],
    })
  })
})
