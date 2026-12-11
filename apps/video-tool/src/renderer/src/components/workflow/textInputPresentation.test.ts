import {
  createCanvasPrimaryWorkflow,
  resolveWorkflowTextInputPolicy,
  type WorkflowTextGenerationAttachment,
  type WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { attachmentKindForFile } from './TextGenerationAttachmentControls'
import { textInputPolicyForNode, textInputRunDisabledReason } from './textInputPresentation'

const identity = (letter: string) => ({
  inputId: letter.repeat(64),
  contentHash: letter.repeat(64),
  contentIdentity: `sha256:${letter.repeat(64)}`,
})
const video: WorkflowTextGenerationAttachment = {
  kind: 'video',
  ...identity('a'),
  name: 'scene.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 128,
  durationSeconds: 200,
  processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 100, maxFrames: 8 },
}
const image: WorkflowTextGenerationAttachment = {
  kind: 'image',
  ...identity('b'),
  name: 'frame.png',
  mimeType: 'image/png',
  sizeBytes: 64,
  width: 1,
  height: 1,
}
const node: WorkflowTextGenerationNode = {
  id: 'text',
  type: 'text_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Describe',
    modelConfigId: 'model-1',
    model: 'old-label',
    providerId: 'old-provider',
    temperature: 0.7,
    maxTokens: 200,
    attachments: [video],
  },
}
const model = { id: 'model-1', model: 'Vision', providerId: '', label: 'Vision', supportsImageInput: true }
const workflow = createCanvasPrimaryWorkflow('presentation')
const reason = (target: WorkflowTextGenerationNode, options = [model]) =>
  textInputRunDisabledReason({ ...workflow, nodes: [target] }, target, options, 'en')

describe('text context admission and presentation', () => {
  it('uses immutable model config identity and explicit visual frame processing', () => {
    expect(textInputPolicyForNode(node, [model]).video.mode).toBe('frame-analysis')
    expect(reason(node)).toBeUndefined()
  })
  it('preserves media after incompatible model selection and blocks the run', () => {
    const snapshot = JSON.stringify(node)
    expect(reason(node, [{ ...model, supportsImageInput: false }])).toContain('frame analysis')
    expect(JSON.stringify(node)).toBe(snapshot)
  })
  it('blocks audio truthfully without pretending a generation model can transcribe', () => {
    const target = {
      ...node,
      data: {
        ...node.data,
        attachments: [
          {
            kind: 'audio' as const,
            ...identity('c'),
            name: 'voice.wav',
            mimeType: 'audio/wav',
            sizeBytes: 64,
            processing: { mode: 'transcription-required' as const },
          },
        ],
      },
    }
    expect(reason(target)).toContain('Select an audio understanding or transcription model')
    expect(textInputRunDisabledReason({ ...workflow, nodes: [target] }, target, [model], 'zh')).toBe('请选择音频理解或转写模型；素材已保留，可查看供应商设置。')
    expect(target.data.attachments).toHaveLength(1)
  })
  it('blocks oversized sampling while preserving the complete original descriptor', () => {
    const target = {
      ...node,
      data: { ...node.data, attachments: [{ ...video, processing: { ...video.processing, endSeconds: 200 } }] },
    }
    expect(reason(target)).toContain('120s')
    expect(target.data.attachments[0]?.processing.endSeconds).toBe(200)
  })
  it('adds image and video frames against one vision budget for uploaded and graph context', () => {
    const policy = resolveWorkflowTextInputPolicy(model)
    const narrowed = { ...model, inputPolicy: { ...policy, image: { ...policy.image, maxReferences: 8 } } }
    expect(reason({ ...node, data: { ...node.data, attachments: [video, image] } }, [narrowed])).toContain('in total')
    const graph = {
      ...workflow,
      nodes: [node],
      edges: [
        {
          id: 'video-edge',
          sourceNodeId: 'source',
          sourceHandle: 'video' as const,
          targetNodeId: node.id,
          targetHandle: 'referenceVideos' as const,
          order: 0,
        },
      ],
    }
    expect(textInputRunDisabledReason(graph, node, [narrowed], 'en')).toContain('in total')
    const imageAndGraph = {
      ...node,
      data: {
        ...node.data,
        attachments: [image],
        videoContextProcessing: { mode: 'frame-analysis' as const, startSeconds: 0, endSeconds: 100, maxFrames: 7 },
      },
    }
    expect(textInputRunDisabledReason(graph, imageAndGraph, [narrowed], 'en')).toBeUndefined()
    expect(
      textInputRunDisabledReason(
        graph,
        {
          ...imageAndGraph,
          data: {
            ...imageAndGraph.data,
            videoContextProcessing: { ...imageAndGraph.data.videoContextProcessing, maxFrames: 8 },
          },
        },
        [narrowed],
        'en',
      ),
    ).toContain('in total')
  })
  it.each([
    ['image/png', 'still.png', 'image'],
    ['video/mp4', 'clip.mp4', 'video'],
    ['', 'clip.MOV', 'video'],
    ['audio/wav', 'voice.wav', 'audio'],
    ['', 'music.flac', 'audio'],
    ['text/markdown', 'brief.md', 'markdown'],
    ['application/pdf', 'brief.pdf', 'document'],
    ['application/octet-stream', 'brief.DOCX', 'document'],
    ['', 'inventory.xlsx', 'document'],
    ['text/csv', 'inventory.csv', 'document'],
  ])('classifies selected context by supported type (%s %s)', (type, name, expected) => {
    expect(attachmentKindForFile({ type: type!, name: name! })).toBe(expected)
  })
})

describe('explicit native text media choices', () => {
  const baseline = resolveWorkflowTextInputPolicy(model)
  const nativeModel = { ...model, inputPolicy: { ...baseline, video: { ...baseline.video, nativeSupported: true, nativeMaxBytes: 1024 }, audio: { ...baseline.audio, mode: 'native' as const, maxBytes: 1024, maxReferences: 1 } } }
  it('keeps historical frame semantics and does not count native video as sampled images', () => {
    const full = { ...node, data: { ...node.data, attachments: [{ ...video, processing: { mode: 'native' as const, startSeconds: 0, endSeconds: 200, maxFrames: 8 } }, ...Array.from({ length: 15 }, () => image)] } }
    expect(reason(full, [nativeModel])).toBeUndefined()
    expect(reason(node, [nativeModel])).toBeUndefined()
    expect(node.data.attachments?.[0]).toHaveProperty('processing.mode', 'frame-analysis')
  })
  it('rejects native video cropping and preserves unsupported choice after model switch', () => {
    const chosen = { ...node, data: { ...node.data, attachments: [{ ...video, processing: { ...video.processing, mode: 'native' as const } }] } }
    expect(reason(chosen, [nativeModel])).toContain('full original')
    const snapshot = JSON.stringify(chosen)
    expect(reason(chosen, [model])).toContain('native video')
    expect(JSON.stringify(chosen)).toBe(snapshot)
  })
  it('requires explicit audio opt-in even for a capable model and never rewrites the old descriptor', () => {
    const oldAudio = { kind: 'audio' as const, ...identity('c'), name: 'source.wav', mimeType: 'audio/wav', sizeBytes: 64, processing: { mode: 'transcription-required' as const } }
    const chosen = { ...node, data: { ...node.data, attachments: [oldAudio] } }
    expect(reason(chosen, [nativeModel])).toContain('Select an audio understanding or transcription model')
    expect(oldAudio.processing.mode).toBe('transcription-required')
    expect(reason({ ...chosen, data: { ...chosen.data, attachments: [{ ...oldAudio, processing: { mode: 'native' as const } }] } }, [nativeModel])).toBeUndefined()
  })
  it('requires graph audio opt-in separately and bounds native bytes', () => {
    const target = { ...node, data: { ...node.data, attachments: [] } }
    const graph = { ...workflow, nodes: [target], edges: [{ id: 'audio-edge', sourceNodeId: 'source', sourceHandle: 'audio' as const, targetNodeId: target.id, targetHandle: 'referenceAudios' as const, order: 0 }] }
    expect(textInputRunDisabledReason(graph, target, [nativeModel], 'en')).toContain('Select an audio understanding or transcription model')
    expect(textInputRunDisabledReason(graph, { ...target, data: { ...target.data, audioContextProcessing: { mode: 'native' } } }, [nativeModel], 'en')).toBeUndefined()
    const big = { ...node, data: { ...node.data, attachments: [{ ...video, sizeBytes: 2048, processing: { mode: 'native' as const, startSeconds: 0, endSeconds: 200, maxFrames: 1 } }] } }
    expect(reason(big, [nativeModel])).toContain('size limit')
  })
})
