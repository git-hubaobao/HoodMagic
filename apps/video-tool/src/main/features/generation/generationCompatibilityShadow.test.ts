import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { projectLegacyGenerationCompatibility } from './generationCompatibilityShadow'

const taintedSuccessfulVideoRun = (): WorkflowNodeRun =>
  ({
    mediaKind: 'video',
    id: 'legacy-video-secret-test',
    commandId: 'command-secret-test',
    workflowId: 'workflow-secret-test',
    nodeId: 'video-1',
    status: 'succeeded',
    inputSnapshot: {
      promptNodeId: 'prompt-1',
      prompt: 'Safe prompt',
      references: [
        {
          nodeId: 'image-asset-1',
          assetId: 'asset-1',
          contentIdentity: 'identity-1',
          resolvedUrl: 'https://cdn.example.test/reference.png',
          order: 0,
          mediaType: 'Image',
          role: 'reference_image',
          authorization: 'Bearer nested-secret',
        },
      ],
      provider: 'hoodmagic',
      providerProfileFingerprint: 'profile-safe',
      model: 'video-model',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
      apiKey: 'top-level-api-secret',
    },
    inputFingerprint: 'fingerprint-safe',
    request: {
      provider: 'hoodmagic',
      model: 'video-model',
      prompt: 'Safe prompt',
      mode: 'text_only',
      content: [{ type: 'text', text: 'Safe prompt', accessToken: 'nested-access-secret' }],
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      rawResponse: 'raw-provider-secret',
    },
    error: {
      code: 'legacy_failure',
      message: 'Safe error detail',
      rawResponse: 'raw-error-secret',
    },
    createdAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-28T00:00:01.000Z',
    completedAt: '2026-07-28T00:00:01.000Z',
  }) as unknown as WorkflowNodeRun

describe('generation compatibility shadow', () => {
  it('uses the core projection for missing-artifact diagnostics without retaining raw secrets', () => {
    const shadow = projectLegacyGenerationCompatibility([taintedSuccessfulVideoRun()], false)

    expect(shadow).toMatchObject({ runtimeV2Enabled: false, readOnly: true, legacyRunCount: 1 })
    expect(shadow.view.writeMode).toBe('legacy')
    expect(shadow.view.runs).toEqual([
      expect.objectContaining({ id: 'legacy-video-secret-test', status: 'finalizing' }),
    ])
    expect(shadow.view.diagnostics).toEqual([
      {
        code: 'legacy_success_missing_artifact',
        message: 'Legacy video run reported success without a recognizable output locator.',
        legacyRunId: 'legacy-video-secret-test',
      },
    ])
    expect(JSON.stringify(shadow)).not.toMatch(
      /authorization|apiKey|accessToken|rawResponse|nested-secret|top-level-api-secret|raw-provider-secret|raw-error-secret/u,
    )
  })

  it('keeps the feature flag and rollback paths read-only while preserving legacy visibility', () => {
    const run = taintedSuccessfulVideoRun()
    const enabled = projectLegacyGenerationCompatibility([run], true)
    const rolledBack = projectLegacyGenerationCompatibility([run], false)

    expect(enabled).toMatchObject({ runtimeV2Enabled: true, readOnly: true })
    expect(enabled.view.writeMode).toBe('v2')
    expect(rolledBack).toMatchObject({ runtimeV2Enabled: false, readOnly: true })
    expect(rolledBack.view.writeMode).toBe('legacy')
    expect(enabled.view.runs.map(({ id }) => id)).toEqual(rolledBack.view.runs.map(({ id }) => id))
  })
})
