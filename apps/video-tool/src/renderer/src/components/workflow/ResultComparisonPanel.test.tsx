import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowImageNodeRun, WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  generationResultComparisonEntries,
  ResultComparisonPanel,
  toggleResultComparisonSelection,
  workflowResultComparisonEntries,
} from './ResultComparisonPanel'

const generationRun = (id: string, status: GenerationRun['status'], sequence: number): GenerationRun =>
  ({
    id,
    commandId: `command-${id}`,
    commandFingerprint: `fingerprint-${id}`,
    workflowId: 'workflow-1',
    nodeId: 'text-1',
    mediaKind: 'text',
    status,
    revision: 0,
    submissionSequence: sequence,
    inputSnapshot: {},
    configurationSnapshot: { model: `model-${id}` },
    providerBinding: {
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: `task-${id}`,
      boundAt: `2026-07-29T00:00:0${sequence}.000Z`,
    },
    submittedBy: 'user',
    expectedNodeRevision: 0,
    artifactIds: status === 'succeeded' ? [`artifact-${id}`] : [],
    acceptedAt: `2026-07-29T00:00:0${sequence}.000Z`,
    completedAt: status === 'succeeded' ? `2026-07-29T00:00:1${sequence}.000Z` : undefined,
    updatedAt: `2026-07-29T00:00:1${sequence}.000Z`,
  }) as GenerationRun

const textArtifact = (
  run: GenerationRun,
  availability: GenerationArtifact['availability'] = 'available',
): GenerationArtifact =>
  ({
    id: `artifact-${run.id}`,
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'text',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability,
    locator: { kind: 'inline_text', text: `text-${run.id}` },
    contentIdentity: `identity-${run.id}`,
    metadata: { providerRequestId: `request-${run.id}`, usage: { tokens: 2 } },
    createdAt: run.acceptedAt,
  }) as GenerationArtifact

describe('ResultComparisonPanel', () => {
  it('normalizes only available successful generation artifacts with preview and diagnostic metadata', () => {
    const newest = generationRun('newest', 'succeeded', 2)
    const older = generationRun('older', 'succeeded', 1)
    const active = generationRun('active', 'running', 3)
    const entries = generationResultComparisonEntries({
      artifacts: [textArtifact(newest), textArtifact(older), textArtifact(active), textArtifact(older, 'missing')],
      language: 'en',
      mediaKind: 'text',
      previewLabel: 'Generated text',
      runs: [active, newest, older],
    })

    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => [entry.id, entry.versionNumber, entry.preview])).toEqual([
      ['artifact-newest', 2, { kind: 'text', text: 'text-newest' }],
      ['artifact-older', 1, { kind: 'text', text: 'text-older' }],
    ])
    expect(entries[0]?.metadata).toEqual(
      expect.arrayContaining([
        { label: 'Model', value: 'model-newest' },
        { label: 'Provider request ID', value: 'request-newest' },
      ]),
    )
  })

  it('normalizes legacy image and video previews while excluding unavailable output', () => {
    const image = {
      mediaKind: 'image',
      id: 'image-run',
      commandId: 'image-command',
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      status: 'succeeded',
      submissionSequence: 1,
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'image',
        references: [],
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'image-fingerprint',
      taskId: 'image-task',
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: 'workflow-1',
              runId: 'image-run',
              outputId: 'image-output',
              artifactId: 'image-artifact',
            },
            outputIndex: 0,
            contentHash: 'hash',
            snapshot: {
              id: 'image-artifact',
              taskId: 'image-task',
              outputId: 'image-output',
              outputIndex: 0,
              fileUrl: 'hoodmagic-image://artifact/image-artifact',
              mimeType: 'image/png',
              sizeBytes: 1,
              source: 'provider_url',
              contentHash: 'hash',
              contentIdentity: 'identity',
              promotions: [],
              createdAt: '2026-07-29T00:00:00.000Z',
            },
          },
        ],
        createdAt: '2026-07-29T00:00:00.000Z',
      },
      createdAt: '2026-07-29T00:00:00.000Z',
      updatedAt: '2026-07-29T00:00:01.000Z',
      completedAt: '2026-07-29T00:00:01.000Z',
    } as WorkflowImageNodeRun
    const video = {
      id: 'video-run',
      commandId: 'video-command',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      status: 'succeeded',
      inputSnapshot: { prompt: 'video' },
      inputFingerprint: 'video-fingerprint',
      request: {
        provider: 'runninghub',
        model: 'video-model',
        prompt: 'video',
        mode: 'text',
        content: [],
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
      },
      taskId: 'video-task',
      output: {
        availability: 'available',
        videoUrl: 'https://example.test/video.mp4',
        contentIdentity: 'video-identity',
      },
      createdAt: '2026-07-29T00:00:02.000Z',
      updatedAt: '2026-07-29T00:00:03.000Z',
      completedAt: '2026-07-29T00:00:03.000Z',
    } as unknown as WorkflowVideoNodeRun

    const entries = workflowResultComparisonEntries([image, video], 'en')

    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => entry.preview)).toEqual([
      {
        kind: 'media',
        label: 'video-run',
        locator: { kind: 'url', source: 'remote', url: 'https://example.test/video.mp4' },
        mediaType: 'video',
      },
      {
        kind: 'media',
        label: 'image-artifact',
        locator: {
          kind: 'url',
          source: 'snapshot',
          url: 'hoodmagic-image://artifact/image-artifact',
        },
        mediaType: 'image',
      },
    ])
  })

  it('keeps at most two comparison selections and replaces the oldest selection', () => {
    expect(toggleResultComparisonSelection([], 'a')).toEqual(['a'])
    expect(toggleResultComparisonSelection(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleResultComparisonSelection(['a', 'b'], 'c')).toEqual(['b', 'c'])
    expect(toggleResultComparisonSelection(['b', 'c'], 'b')).toEqual(['c'])
  })

  it('renders read-only comparison selectors only when at least two results exist', () => {
    const entries = generationResultComparisonEntries({
      artifacts: [textArtifact(generationRun('a', 'succeeded', 2)), textArtifact(generationRun('b', 'succeeded', 1))],
      language: 'en',
      mediaKind: 'text',
      previewLabel: 'Generated text',
      runs: [generationRun('a', 'succeeded', 2), generationRun('b', 'succeeded', 1)],
    })

    const markup = renderToStaticMarkup(
      createElement(ResultComparisonPanel, {
        entries,
        language: 'en',
        unavailableLabel: 'Unavailable',
      }),
    )

    expect(markup).toContain('Compare results')
    expect(markup).toContain('Compare version 2, output 1')
    expect(markup).toContain('Compare version 1, output 1')
  })
})
