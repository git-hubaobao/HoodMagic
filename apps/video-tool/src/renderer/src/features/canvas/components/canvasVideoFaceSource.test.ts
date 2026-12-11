import { createPrimaryWorkflow, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { canvasVideoFaceSource } from './canvasVideoFaceSource'

const node: WorkflowVideoGenerationNode = {
  id: 'target',
  type: 'video_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Lip',
    prompt: '',
    provider: 'kling',
    model: 'kling-lip-sync',
    modelConfigId: 'lip',
    resolution: '720p',
    ratio: '16:9',
    duration: -1,
    generateAudio: true,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'lip_sync',
  },
}
const workflow = createPrimaryWorkflow('project-face', '2026-10-16T00:00:00.000Z')
const edge = {
  id: 'video-edge',
  sourceNodeId: 'source',
  sourceHandle: 'video' as const,
  targetNodeId: node.id,
  targetHandle: 'referenceVideos' as const,
  order: 0,
}
describe('Canvas face detection source', () => {
  it('resolves a selected generated original without exposing its URL', () => {
    const source: WorkflowVideoGenerationNode = {
      ...node,
      id: 'source',
      data: {
        ...node.data,
        selection: {
          policy: 'pinned',
          availability: 'available',
          hasNewerVersion: false,
          runId: 'selected-run',
          artifactId: 'selected-artifact',
        },
      },
    }
    expect(canvasVideoFaceSource({ ...workflow, nodes: [node, source], edges: [edge] }, node)).toEqual({
      kind: 'generation_artifact',
      runId: 'selected-run',
      artifactId: 'selected-artifact',
    })
  })
  it('respects pinned original over current source selection', () => {
    expect(
      canvasVideoFaceSource(
        {
          ...workflow,
          nodes: [node],
          edges: [
            {
              ...edge,
              binding: { mode: 'pinned', sourceNodeId: 'source', runId: 'pinned-run', artifactId: 'pinned-artifact' },
            },
          ],
        },
        node,
      ),
    ).toEqual({ kind: 'generation_artifact', runId: 'pinned-run', artifactId: 'pinned-artifact' })
  })
  it('keeps explicit standalone asset identity', () => {
    const selected: WorkflowVideoGenerationNode = {
      ...node,
      data: { ...node.data, primarySource: { kind: 'asset', assetId: 'controlled-video' } },
    }
    expect(canvasVideoFaceSource(workflow, selected)).toEqual({ kind: 'asset', assetId: 'controlled-video' })
  })
  it('does not silently fall back when graph input is ambiguous or unresolved', () => {
    const selected: WorkflowVideoGenerationNode = {
      ...node,
      data: { ...node.data, primarySource: { kind: 'asset', assetId: 'stale-video' } },
    }
    expect(canvasVideoFaceSource({ ...workflow, edges: [edge] }, selected)).toBeUndefined()
    expect(canvasVideoFaceSource({ ...workflow, edges: [edge, { ...edge, id: 'another' }] }, selected)).toBeUndefined()
    expect(canvasVideoFaceSource(workflow, node)).toBeUndefined()
  })
})
