import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import type { SequenceClip, SequenceWorkflowNode } from './sequenceEditorModel'

const videos = (['one', 'two'] as const).map(key => ({
  id: `video-${key}`, type: 'video_asset' as const,
  position: { x: 54, y: key === 'one' ? 100 : 170 },
  data: { name: `Camera ${key}`, assetId: `media-${key}`, assetUrl: `hoodmagic-media://asset/media-${key}`, status: 'Active' as const, namespace: 'hoodmagic' as const },
}))
const clip = (index: number, startMs: number, inMs: number, outMs: number): SequenceClip => ({
  id: `clip-${index + 1}`, startMs, inMs, outMs, muted: false,
  source: { nodeId: videos[index]!.id, assetId: videos[index]!.data.assetId, contentHash: (index === 0 ? 'a' : 'b').repeat(64), durationMs: 8000 },
})

export const openingSequence: SequenceWorkflowNode = {
  id: 'timeline-node', type: 'edit_sequence', position: { x: 270, y: 120 },
  data: { name: 'Opening', sequence: { id: 'opening-sequence', revision: 1, tracks: [
    { id: 'picture', kind: 'video', clips: [clip(0, 0, 0, 2000), clip(1, 2000, 2000, 5000)] },
  ] } },
}

export const openingWorkflow = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('timeline-canvas'),
  nodes: [...videos, openingSequence],
  edges: videos.map((video, order) => ({
    id: `timeline-edge-${order}`, sourceNodeId: video.id, sourceHandle: 'video',
    targetNodeId: openingSequence.id, targetHandle: 'sequenceMedia', order,
    binding: { mode: 'asset', sourceNodeId: video.id, assetId: video.data.assetId },
  })),
})
