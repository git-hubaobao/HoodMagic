import {
  createPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowTextGenerationAttachment,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { resolveTextInputPolicy } from '../../../media/textModelCapabilities'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { TextGenerationRuntime } from './TextGenerationRuntime'

const audio: WorkflowTextGenerationAttachment = {
  kind: 'audio',
  inputId: 'a'.repeat(64),
  contentHash: 'a'.repeat(64),
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  name: 'speech.wav',
  mimeType: 'audio/wav',
  sizeBytes: 100,
  durationSeconds: 1,
  processing: { mode: 'transcription-required' },
}
const video: WorkflowTextGenerationAttachment = {
  kind: 'video',
  inputId: 'b'.repeat(64),
  contentHash: 'b'.repeat(64),
  contentIdentity: `sha256:${'b'.repeat(64)}`,
  name: 'video.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 100,
  durationSeconds: 180,
  processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 120, maxFrames: 8 },
}
const fixture = (attachments: readonly WorkflowTextGenerationAttachment[], visual = true) => {
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('admission', '2026-10-15T00:00:00.000Z'),
    revision: 1,
    nodes: [
      {
        id: 'text',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Text',
          prompt: 'Analyze context',
          modelConfigId: 'model',
          providerId: 'provider',
          model: 'gpt-6-astra',
          maxTokens: 64,
          temperature: 0.3,
          attachments,
        },
      },
    ],
    edges: [],
  }
  const start = vi.fn()
  const read = vi.fn(async () => new Uint8Array(100))
  const runtime = new TextGenerationRuntime({
    host: { start, registerRunUpdatedListener: vi.fn() } as unknown as GenerationRuntimeHost,
    getWorkflow: async () => workflow,
    mediaInputStore: { put: vi.fn(), read },
    resolveModelConfig: async () => ({
      runtimeBinding: {
        modelConfigId: 'model',
        providerProfileId: 'provider',
        providerConnectionId: 'connection',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: 'gpt-6-astra',
      },
      supportsImageInput: visual,
      textInputPolicy: resolveTextInputPolicy('gpt-6-astra', { textToText: true, supportsImageInput: visual }),
    }),
  })
  return { runtime, start, read, workflow }
}
const input = { commandId: 'once', workflowId: 'workflow-admission', nodeId: 'text', expectedNodeRevision: 1 }
describe('Text context admission does not silently omit material or submit unsupported processing', () => {
  it('retains original audio and requires an explicitly configured understanding/transcription path without calling a model', async () => {
    const f = fixture([audio])
    await expect(f.runtime.start({ ...input, workflowId: f.workflow.id })).rejects.toMatchObject({
      code: 'text_audio_transcription_required',
    })
    expect(f.start).not.toHaveBeenCalled()
    expect(f.workflow.nodes[0]?.type === 'text_generation' && f.workflow.nodes[0].data.attachments).toEqual([audio])
    expect(f.read).toHaveBeenCalledOnce()
  })
  it('blocks video sampling beyond the original or common interval limit before accepting a run', async () => {
    const oversized = {
      ...video,
      processing: { mode: 'frame-analysis' as const, startSeconds: 0, endSeconds: 180, maxFrames: 8 },
    }
    const f = fixture([oversized])
    await expect(f.runtime.start({ ...input, workflowId: f.workflow.id })).rejects.toMatchObject({
      code: 'text_context_limit_exceeded',
    })
    expect(f.start).not.toHaveBeenCalled()
  })
  it('counts frames together with direct images and never silently truncates mixed input', async () => {
    const f = fixture([video, video, video])
    await expect(f.runtime.start({ ...input, workflowId: f.workflow.id })).rejects.toMatchObject({
      code: 'text_context_limit_exceeded',
    })
    expect(f.start).not.toHaveBeenCalled()
  })
  it('retains media when the selected model loses visual capability and rejects generation', async () => {
    const f = fixture([video], false)
    await expect(f.runtime.start({ ...input, workflowId: f.workflow.id })).rejects.toThrow()
    expect(f.start).not.toHaveBeenCalled()
    expect(f.workflow.nodes[0]?.type === 'text_generation' && f.workflow.nodes[0].data.attachments).toEqual([video])
  })
})
