import { compileCanvasGraphGenerationInput } from '../canvasGraphCompiler'
import type { WorkflowDocument, WorkflowNode } from '../shared/types/workflow'

export const frameFixture = (): WorkflowDocument => {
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

export const compileFrames = (workflow = frameFixture()) =>
  compileCanvasGraphGenerationInput({
    workflow,
    targetNodeId: 'video',
    catalog: () => ({
      providerId: 'fixture',
      modelId: 'fixture',
      outputMediaKind: 'video',
      acceptedInputMediaKinds: ['image'],
    }),
    selections: {
      A: {
        policy: 'auto_latest_success',
        availability: 'available',
        hasNewerVersion: false,
        runId: 'A-V3',
        artifactId: 'A-V3-image',
      },
    },
    candidates: {
      A: [
        {
          runId: 'A-V1',
          artifactId: 'A-V1-image-2',
          status: 'succeeded',
          acceptedAt: '',
          outputIndex: 0,
          resolvable: true,
        },
      ],
      B: [
        {
          runId: 'B-V2',
          artifactId: 'B-V2-image',
          status: 'succeeded',
          acceptedAt: '',
          outputIndex: 0,
          resolvable: true,
        },
      ],
    },
    artifacts: Object.fromEntries(
      ['A', 'B'].map((id) => {
        const artifactId = id === 'A' ? 'A-V1-image-2' : 'B-V2-image'
        return [
          artifactId,
          {
            artifactId,
            runId: id === 'A' ? 'A-V1' : 'B-V2',
            sourceNodeId: id,
            mediaKind: 'image',
            role: 'image',
            locatorKind: 'controlled_local',
            origin: 'provider_generation',
            availability: 'available',
            contentIdentity: `sha256:${(id === 'A' ? 'a' : 'b').repeat(64)}`,
            contentHash: (id === 'A' ? 'a' : 'b').repeat(64),
          },
        ]
      }),
    ),
  })
