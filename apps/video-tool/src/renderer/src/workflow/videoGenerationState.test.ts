import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { VideoGenerationNodeViewDto } from '../../../shared/video'
import {
  getVideoGenerationV2Api,
  getVideoGenerationV2ReadApi,
  hasVideoGenerationV2Truth,
  isVideoV2GraphGenerationEligible,
  requireVideoSelectionRevision,
  resolveGenerationVideoArtifactPreview,
} from './videoGenerationState'

const node: WorkflowVideoGenerationNode = {
  id: 'video-1',
  type: 'video_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Video',
    prompt: 'A snowy valley',
    provider: 'hoodmagic',
    model: 'video-model',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
}

const workflow = {
  id: 'workflow-video-state',
  revision: 4,
  nodes: [node],
  edges: [],
} as unknown as WorkflowDocument

const run = {
  id: 'video-run-1',
  commandId: 'video-command-1',
  commandFingerprint: 'video-fingerprint-1',
  workflowId: workflow.id,
  nodeId: node.id,
  mediaKind: 'video',
  status: 'succeeded',
  revision: 1,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: workflow.revision,
  artifactIds: ['video-artifact-1'],
  acceptedAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:00:00.000Z',
  completedAt: '2026-07-30T00:00:00.000Z',
} satisfies GenerationRun

const view: VideoGenerationNodeViewDto = {
  runtimeV2Enabled: true,
  runs: [run],
  artifacts: [],
  selection: {
    id: 'video-selection-1',
    workflowId: workflow.id,
    nodeId: node.id,
    policy: 'auto_latest_success',
    availability: 'available',
    revision: 3,
    hasNewerVersion: false,
    runId: run.id,
    artifactId: 'video-artifact-1',
    submissionSequence: 1,
    acceptedAt: run.acceptedAt,
    updatedAt: run.updatedAt,
  },
}

const artifact = (locator: GenerationArtifact['locator']): GenerationArtifact => ({
  id: 'video-artifact-1',
  runId: run.id,
  workflowId: workflow.id,
  nodeId: node.id,
  mediaKind: 'video',
  role: 'primary',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator,
  contentIdentity: 'sha256:video-content',
  metadata: {},
  createdAt: run.acceptedAt,
  remoteAssetLinks: [],
})

const fullBridge = {
  startVideoGeneration: async () => run,
  retryVideoGeneration: async () => run,
  reconcileVideoGenerationResult: async () => run,
  cancelVideoGeneration: async () => run,
  getVideoGenerationNodeView: async () => view,
  pinVideoArtifact: async () => view.selection,
  resumeVideoAutoSelection: async () => view.selection,
}

describe('video generation V2 bridge eligibility', () => {
  it('requires both the Main runtime gate and every mutation bridge method before submitting V2', () => {
    expect(isVideoV2GraphGenerationEligible(workflow, node.id, view, fullBridge)).toBe(true)
    expect(isVideoV2GraphGenerationEligible(workflow, node.id, { ...view, runtimeV2Enabled: false }, fullBridge)).toBe(
      false,
    )
    expect(
      isVideoV2GraphGenerationEligible(workflow, node.id, view, {
        getVideoGenerationNodeView: fullBridge.getVideoGenerationNodeView,
      }),
    ).toBe(false)
    expect(isVideoV2GraphGenerationEligible(workflow, 'missing-node', view, fullBridge)).toBe(false)
  })

  it('permits the query path to use only the non-mutating view capability', () => {
    const readOnlyBridge = { getVideoGenerationNodeView: fullBridge.getVideoGenerationNodeView }

    expect(getVideoGenerationV2ReadApi(readOnlyBridge)).toBe(readOnlyBridge)
    expect(getVideoGenerationV2Api(readOnlyBridge)).toBeUndefined()
  })

  it('distinguishes durable V2 state from an empty initial view', () => {
    expect(hasVideoGenerationV2Truth(view)).toBe(true)
    expect(hasVideoGenerationV2Truth({ runtimeV2Enabled: true, runs: [], artifacts: [] })).toBe(false)
  })
})

describe('video generation V2 selection and preview', () => {
  it('uses the durable selection revision and fails closed when it is unavailable', () => {
    expect(requireVideoSelectionRevision(view)).toBe(3)
    expect(() => requireVideoSelectionRevision(undefined)).toThrow('Video generation selection is unavailable.')
    const selection = view.selection
    if (!selection) throw new Error('The video view fixture must contain a selection.')
    expect(() => requireVideoSelectionRevision({ ...view, selection: { ...selection, revision: -1 } })).toThrow(
      'Video generation selection is unavailable.',
    )
  })

  it('prioritizes controlled local media and accepts only unexpired remote references', () => {
    expect(
      resolveGenerationVideoArtifactPreview(
        artifact({ kind: 'controlled_local', url: 'hoodmagic-media://artifact/video-artifact-1' }),
      ),
    ).toMatchObject({ kind: 'url', source: 'local' })
    expect(
      resolveGenerationVideoArtifactPreview({
        ...artifact({
          kind: 'remote_reference',
          url: 'https://media.example.test/video.mp4',
          expiresAt: '2999-01-01T00:00:00.000Z',
        }),
      }),
    ).toMatchObject({ kind: 'url', source: 'remote' })
  })

  it('fails closed for expired, missing, and provider-only output locators', () => {
    expect(
      resolveGenerationVideoArtifactPreview(
        artifact({
          kind: 'remote_reference',
          url: 'https://media.example.test/video.mp4',
          expiresAt: '2000-01-01T00:00:00.000Z',
        }),
      ),
    ).toEqual({ kind: 'unavailable', reason: 'output_not_available' })
    expect(
      resolveGenerationVideoArtifactPreview({
        ...artifact({ kind: 'controlled_local', url: 'hoodmagic-media://artifact/video-artifact-1' }),
        availability: 'missing',
      }),
    ).toEqual({ kind: 'unavailable', reason: 'output_not_available' })
    expect(resolveGenerationVideoArtifactPreview(artifact({ kind: 'provider_asset', assetId: 'provider-1' }))).toEqual({
      kind: 'unavailable',
      reason: 'no_output_locator',
    })
  })
})
