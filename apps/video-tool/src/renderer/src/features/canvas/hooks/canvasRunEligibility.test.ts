import { createPrimaryWorkflow, resolveWorkflowTextInputPolicy, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { ImageGenerationNodeViewDto, TextGenerationNodeViewDto, VideoGenerationNodeViewDto } from '../../../../../shared/video'
import { type CanvasRunEligibilityContext, canvasRunDisabledReason } from './canvasRunEligibility'

const copy = {
  reasons: {
    runConflict: 'run-conflict',
  },
  submittingNode: 'submitting',
} as const

const workflowWith = (node: WorkflowNode): WorkflowDocument => ({
  ...createPrimaryWorkflow('eligibility', '2026-07-29T00:00:00.000Z'),
  nodes: [node],
  edges: [],
})

const contextFor = (
  workflow: WorkflowDocument,
  overrides: Partial<CanvasRunEligibilityContext> = {},
): CanvasRunEligibilityContext =>
  ({
    audioGenerationViews: new Map(),
    copy,
    imageGenerationViews: new Map(),
    persistence: { status: 'idle', acknowledgedRevision: workflow.revision },
    preflightDiagnostics: new Map(),
    runningNodeIds: new Set(),
    textGenerationViews: new Map(),
    videoGenerationViews: new Map(),
    workflow,
    ...overrides,
  }) as CanvasRunEligibilityContext

describe('canvasRunDisabledReason', () => {
  it('allows a configured speech dependency without granting native audio to its GPT target, and still honors Main rejection', () => {
    const target = {
      id: 'text-speech', type: 'text_generation', position: { x: 0, y: 0 },
      data: { label: 'Speech then GPT', modelConfigId: 'gpt-target', model: 'gpt-6.1-sol', providerId: 'fixture', prompt: 'Summarize the spoken words.', temperature: 0.7, maxTokens: 4096,
        audioContextProcessing: { mode: 'transcription-required', transcriptionModelConfigId: 'native-service' } },
    } as const
    const workflow = { ...workflowWith(target), edges: [{ id: 'audio-edge', sourceNodeId: 'audio-original', sourceHandle: 'audio' as const, targetNodeId: target.id, targetHandle: 'referenceAudios' as const, order: 0 }] }
    const baseline = resolveWorkflowTextInputPolicy({ supportsImageInput: true })
    const targetModel = { id: 'gpt-target', model: 'gpt-6.1-sol', providerId: 'fixture', label: 'GPT', inputPolicy: baseline }
    const serviceModel = { id: 'native-service', model: 'gemini-3.1-pro-preview', providerId: 'native-fixture', label: 'Native service', inputPolicy: { ...baseline, audio: { ...baseline.audio, mode: 'native' as const, maxBytes: 12 * 1024 * 1024, maxReferences: 4 } } }
    const options = { textModelOptions: [targetModel, serviceModel], language: 'en' as const }
    const saved = JSON.stringify(workflow)
    expect(canvasRunDisabledReason(contextFor(workflow, options), target.id)).toBeUndefined()
    expect(targetModel.inputPolicy.audio.mode).toBe('transcription-required')
    expect(canvasRunDisabledReason(contextFor(workflow, { ...options, preflightDiagnostics: new Map([[target.id, 'original identity mismatch']]) }), target.id)).toBe('original identity mismatch')
    expect(canvasRunDisabledReason(contextFor(workflow, { ...options, textModelOptions: [targetModel] }), target.id)).toContain('Select an audio understanding or transcription model')
    expect(JSON.stringify(workflow)).toBe(saved)
  })

  it.each(['motion_control', 'lip_sync'] as const)('blocks missing explicit %s selections before a Main diagnostic arrives', mode => {
    const node = { id: 'specialized', type: 'video_generation', position: { x: 0, y: 0 }, data: { generationMode: mode, modelConfigId: 'selected', model: 'exact' } } as WorkflowNode
    const model: NonNullable<CanvasRunEligibilityContext['videoModelOptions']>[number] = { id: 'selected', model: 'exact', label: 'Exact', supportedResolutions: ['720p'], supportedRatios: ['16:9'], durationMin: 1, durationMax: 10, allowSmartDuration: false, supportsAudio: false, supportsWebSearch: false, supportsOmniReference: false, supportsFirstFrame: false, supportsFirstLastFrame: false, parameterPolicies: { [mode]: { preferredInputLibrary: 'public_url', durationSource: 'provider', ratioSource: 'source', resolutionSource: 'source', specializedParameters: [mode === 'lip_sync' ? 'lipSync' : 'motionOrientation'] } } }
    const workflow = workflowWith(node), original = JSON.stringify(workflow)
    expect(canvasRunDisabledReason(contextFor(workflow, { videoModelOptions: [model], language: 'en' }), node.id)).toContain(mode === 'lip_sync' ? 'target face' : 'orientation')
    expect(JSON.stringify(workflow)).toBe(original)
  })

  it('uses a cached Main preflight diagnostic instead of rebuilding catalog validation in the Renderer', () => {
    const node = {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {},
    } as WorkflowNode
    const workflow = workflowWith(node)

    expect(
      canvasRunDisabledReason(
        contextFor(workflow, {
          preflightDiagnostics: new Map([[node.id, 'model-unconfigured']]),
        }),
        node.id,
      ),
    ).toBe('model-unconfigured')
  })

  it.each([
    {
      media: 'audio',
      node: {
        id: 'audio-1',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {},
      } as WorkflowNode,
      override: {},
      expected: undefined,
    },
    {
      media: 'text',
      node: {
        id: 'text-1',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: { providerId: 'provider-1', model: 'model-1' },
      } as WorkflowNode,
      override: {},
      expected: undefined,
    },
    {
      media: 'image',
      node: {
        id: 'image-1',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {},
      } as WorkflowNode,
      override: {
        imageGenerationViews: new Map([
          [
            'image-1',
            {
              runtimeV2Enabled: true,
              runs: [{ status: 'running' }],
              artifacts: [],
            } as unknown as ImageGenerationNodeViewDto,
          ],
        ]),
      },
      expected: 'submitting',
    },
    {
      media: 'video',
      node: {
        id: 'video-1',
        type: 'video_generation',
        position: { x: 0, y: 0 },
        data: { model: 'model-1' },
      } as WorkflowNode,
      override: {},
      expected: undefined,
    },
  ])(
    'uses only local in-flight state when Main has not projected a diagnostic for $media',
    ({ node, override, expected }) => {
      const workflow = workflowWith(node)
      expect(canvasRunDisabledReason(contextFor(workflow, override), node.id)).toBe(expected)
    },
  )

  it.each([
    { name: 'a historical unknown run', status: 'submission_unknown', localActive: undefined },
    { name: 'an explicitly inactive unknown run', status: 'submission_unknown', localActive: false },
    { name: 'an explicitly inactive submitting phase', status: 'submitting', localActive: false },
  ])('does not retain a stale text running lock for $name', ({ status, localActive }) => {
    const node = {
      id: 'text-1',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: { providerId: 'provider-1', model: 'model-1' },
    } as WorkflowNode
    const workflow = workflowWith(node)
    const overrides: Partial<CanvasRunEligibilityContext> = {
      runningNodeIds: new Set([node.id]),
      textGenerationViews: new Map([[node.id, {
        runtimeV2Enabled: true,
        runs: [{
          status,
          ...(localActive === undefined ? {} : { execution: {
            localActive,
            canCancel: false,
            canRecoverLocal: false,
            canQueryProvider: false,
          } }),
        }],
        artifacts: [],
      } as unknown as TextGenerationNodeViewDto]]),
    }

    expect(canvasRunDisabledReason(contextFor(workflow, overrides), node.id)).toBeUndefined()
    expect(canvasRunDisabledReason(contextFor(workflow, {
      ...overrides,
      preflightDiagnostics: new Map([[node.id, 'model-unconfigured']]),
    }), node.id)).toBe('model-unconfigured')
    expect(canvasRunDisabledReason(contextFor(workflow, {
      ...overrides,
      persistence: { status: 'conflict', acknowledgedRevision: 0 },
      preflightDiagnostics: new Map([[node.id, 'model-unconfigured']]),
    }), node.id)).toBe('run-conflict')
  })

  it.each(['submission_unknown', 'submitting'] as const)(
    'blocks a text node when Main still projects a live %s execution',
    status => {
      const node = {
        id: 'text-1',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: { providerId: 'provider-1', model: 'model-1' },
      } as WorkflowNode
      const workflow = workflowWith(node)
      const overrides: Partial<CanvasRunEligibilityContext> = {
        runningNodeIds: new Set(),
        textGenerationViews: new Map([[node.id, {
          runtimeV2Enabled: true,
          runs: [{ status, execution: {
            localActive: true,
            canCancel: true,
            canRecoverLocal: false,
            canQueryProvider: false,
          } }],
          artifacts: [],
        } as unknown as TextGenerationNodeViewDto]]),
        preflightDiagnostics: new Map([[node.id, 'model-unconfigured']]),
      }

      expect(canvasRunDisabledReason(contextFor(workflow, overrides), node.id)).toBe('submitting')
      expect(canvasRunDisabledReason(contextFor(workflow, {
        ...overrides,
        persistence: { status: 'conflict', acknowledgedRevision: 0 },
      }), node.id)).toBe('run-conflict')
    },
  )

  it('prioritizes persistence conflicts and local submissions for every node kind', () => {
    const node = {
      id: 'text-1',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: { providerId: 'provider-1', model: 'model-1' },
    } as WorkflowNode
    const workflow = workflowWith(node)

    expect(
      canvasRunDisabledReason(
        contextFor(workflow, {
          persistence: { status: 'conflict', acknowledgedRevision: 0 },
        }),
        node.id,
      ),
    ).toBe('run-conflict')
    expect(canvasRunDisabledReason(contextFor(workflow, { runningNodeIds: new Set([node.id]) }), node.id)).toBe(
      'submitting',
    )
  })

  it.each(['accepted', 'submission_unknown'] as const)(
    'blocks a video node with a %s run before Main preflight',
    (status) => {
      const node = {
        id: 'video-1',
        type: 'video_generation',
        position: { x: 0, y: 0 },
        data: { model: 'unconfigured-model' },
      } as WorkflowNode
      const workflow = workflowWith(node)

      expect(
        canvasRunDisabledReason(
          contextFor(workflow, {
            videoGenerationViews: new Map([
              [
                node.id,
                {
                  runtimeV2Enabled: true,
                  runs: [{ status }],
                  artifacts: [],
                } as unknown as VideoGenerationNodeViewDto,
              ],
            ]),
          }),
          node.id,
        ),
      ).toBe('submitting')
    },
  )
})
