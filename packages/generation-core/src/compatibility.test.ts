import { describe, expect, it } from 'vitest'
import { readGenerationCompatibilityView } from './compatibility'
import { type LegacyImageRun, projectLegacyImageRun } from './migrations/legacyImageRun'
import { type LegacyVideoRun, projectLegacyVideoRun } from './migrations/legacyVideoRun'
import type { GenerationRun } from './run'

const imageRun = (overrides: Partial<LegacyImageRun> = {}): LegacyImageRun => ({
  id: 'legacy-image-run-1',
  commandId: 'legacy-image-command-1',
  workflowId: 'workflow-1',
  nodeId: 'image-1',
  status: 'succeeded',
  inputSnapshot: {
    prompt: 'draw a lighthouse',
    providerProfileId: 'image-profile-1',
    modelConfigId: 'image-model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    rawResponse: { mustNot: 'survive' },
  },
  output: {
    artifacts: [
      {
        outputIndex: 0,
        contentHash: 'a'.repeat(64),
        snapshot: {
          id: 'legacy-image-artifact-1',
          fileUrl: 'hoodmagic-image://artifact/legacy-image-artifact-1',
          mimeType: 'image/png',
          contentIdentity: 'sha256:legacy-image-artifact-1',
          createdAt: '2026-07-28T00:00:02.000Z',
        },
      },
    ],
  },
  createdAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:02.000Z',
  completedAt: '2026-07-28T00:00:02.000Z',
  ...overrides,
})

const videoRun = (overrides: Partial<LegacyVideoRun> = {}): LegacyVideoRun => ({
  id: 'legacy-video-run-1',
  commandId: 'legacy-video-command-1',
  workflowId: 'workflow-1',
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: { prompt: 'animate the lighthouse' },
  request: {
    provider: 'hoodmagic',
    providerProfileId: 'video-profile-1',
    model: 'video-model-1',
    duration: 5,
    authorization: 'must-not-survive',
  },
  taskId: 'provider-task-1',
  output: {
    localFileUrl: 'hoodmagic-media://artifact/provider-task-1',
    videoUrl: 'https://media.example.test/video.mp4?signature=must-not-persist',
  },
  createdAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:03.000Z',
  completedAt: '2026-07-28T00:00:03.000Z',
  ...overrides,
})

describe('legacy generation projections', () => {
  it('projects legacy image artifacts without copying raw provider response fields', () => {
    const projection = projectLegacyImageRun(imageRun(), 1)
    expect(projection.run).toMatchObject({
      mediaKind: 'image',
      status: 'succeeded',
      artifactIds: ['legacy-image-artifact-1'],
      legacySource: { kind: 'image', legacyRunId: 'legacy-image-run-1' },
    })
    expect(projection.artifacts[0]).toMatchObject({
      legacyProjection: true,
      metadata: {
        legacyArtifactId: 'legacy-image-artifact-1',
        contentHash: 'a'.repeat(64),
      },
    })
    expect(JSON.stringify(projection)).not.toMatch(/rawResponse|mustNot/u)
  })

  it('projects a real video provider binding and prefers the controlled local locator', () => {
    const projection = projectLegacyVideoRun(videoRun(), 2)
    expect(projection.run.providerBinding).toMatchObject({
      provider: 'hoodmagic',
      accountScope: 'video-profile-1',
      providerTaskId: 'provider-task-1',
    })
    expect(projection.artifacts[0]?.locator).toEqual({
      kind: 'controlled_local',
      url: 'hoodmagic-media://artifact/provider-task-1',
    })
    expect(JSON.stringify(projection)).not.toMatch(/authorization|must-not-survive|signature=/iu)
  })

  it('uses the persisted routing profile when a legacy video request omits its account scope', () => {
    const projection = projectLegacyVideoRun(
      videoRun({
        inputSnapshot: {
          prompt: 'animate the lighthouse',
          routingSnapshot: { providerProfileId: 'routing-profile-1' },
        },
        request: { provider: 'hoodmagic' },
      }),
      2,
    )

    expect(projection.run.providerBinding).toMatchObject({
      provider: 'hoodmagic',
      accountScope: 'routing-profile-1',
      providerTaskId: 'provider-task-1',
    })
  })

  it.each([
    ['image', () => projectLegacyImageRun(imageRun({ output: undefined }), 1)],
    ['video', () => projectLegacyVideoRun(videoRun({ output: undefined }), 1)],
  ] as const)('does not preserve legacy %s fake success without an artifact', (_kind, project) => {
    const projection = project()
    expect(projection.run.status).toBe('finalizing')
    expect(projection.run.artifactIds).toEqual([])
    expect(projection.diagnostics).toMatchObject([{ code: 'legacy_success_missing_artifact' }])
  })

  it('quarantines a legacy signed remote-only result instead of persisting its query', () => {
    const projection = projectLegacyVideoRun(
      videoRun({ output: { videoUrl: 'https://media.example.test/video.mp4?signature=must-not-persist' } }),
      1,
    )
    expect(projection.run.status).toBe('finalizing')
    expect(projection.artifacts).toEqual([])
    expect(JSON.stringify(projection)).not.toContain('signature=')
  })
})

describe('generation runtime feature compatibility view', () => {
  const v2Run: GenerationRun = {
    ...projectLegacyVideoRun(videoRun(), 2).run,
    id: 'v2-run-1',
    commandId: 'v2-command-1',
    commandFingerprint: 'v2-fingerprint',
    legacySource: { kind: 'video', legacyRunId: 'legacy-video-run-1' },
  }

  it('keeps old data readable and legacy write mode when generationRuntimeV2 is off', () => {
    const view = readGenerationCompatibilityView({
      flags: { generationRuntimeV2: false },
      v2Runs: [v2Run],
      legacyImageRuns: [imageRun()],
      legacyVideoRuns: [videoRun()],
    })
    expect(view.writeMode).toBe('legacy')
    expect(view.runs.map((run) => run.id)).toEqual(['legacy-image-run-1', 'legacy-video-run-1'])
  })

  it('uses V2 as the only writable truth while retaining unconverted legacy readers', () => {
    const view = readGenerationCompatibilityView({
      flags: { generationRuntimeV2: true },
      v2Runs: [v2Run],
      legacyImageRuns: [imageRun()],
      legacyVideoRuns: [videoRun()],
    })
    expect(view.writeMode).toBe('v2')
    expect(view.runs.map((run) => run.id)).toEqual(['v2-run-1', 'legacy-image-run-1'])
    expect(view.runs).not.toContainEqual(expect.objectContaining({ id: 'legacy-video-run-1' }))
  })
})
