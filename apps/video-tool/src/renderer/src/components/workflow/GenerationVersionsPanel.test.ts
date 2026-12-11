import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { PreviewLocator } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { mediaViewerItemForPreview } from './CanvasMediaViewerPreview'
import { availableSuccessfulGenerationVersions, GenerationVersionsPanel } from './GenerationVersionsPanel'

const run = (id: string, status: string): GenerationRun => ({ id, status }) as GenerationRun

const artifact = ({
  id,
  runId,
  mediaKind = 'image',
  outputIndex = 0,
  availability = 'available',
}: {
  id: string
  runId: string
  mediaKind?: 'image' | 'video'
  outputIndex?: number
  availability?: 'available' | 'missing'
}): GenerationArtifact =>
  ({
    id,
    runId,
    mediaKind,
    outputIndex,
    availability,
  }) as GenerationArtifact

describe('GenerationVersionsPanel data policy', () => {
  it('keeps only available artifacts from successful runs in stable version/output order', () => {
    const versions = availableSuccessfulGenerationVersions(
      [run('new', 'succeeded'), run('failed', 'failed'), run('old', 'succeeded')],
      [
        artifact({ id: 'new-output-2', runId: 'new', outputIndex: 2 }),
        artifact({ id: 'new-output-1', runId: 'new', outputIndex: 1 }),
        artifact({ id: 'new-missing', runId: 'new', availability: 'missing' }),
        artifact({ id: 'failed-output', runId: 'failed' }),
        artifact({ id: 'old-video', runId: 'old', mediaKind: 'video' }),
        artifact({ id: 'old-image', runId: 'old' }),
      ],
      'image',
    )

    expect(
      versions.map(({ artifact: output, run: versionRun, version }) => [output.id, versionRun.id, version]),
    ).toEqual([
      ['new-output-1', 'new', 2],
      ['new-output-2', 'new', 2],
      ['old-image', 'old', 1],
    ])
  })

  it('includes a transferred V1 without counting an upload, a failed run or an unrelated output', () => {
    const transferred = {
      ...run('transfer', 'succeeded'),
      purpose: 'result_transfer',
      submissionSequence: 0,
    } as GenerationRun
    const generated = { ...run('generated', 'succeeded'), submissionSequence: 3 }
    const versions = availableSuccessfulGenerationVersions(
      [
        transferred,
        { ...run('upload', 'succeeded'), purpose: 'asset_adoption', submissionSequence: 1 },
        { ...run('failed', 'failed'), submissionSequence: 2 },
        generated,
      ],
      [
        { ...artifact({ id: 'V1', runId: 'transfer' }), origin: 'transferred_generation' } as GenerationArtifact,
        { ...artifact({ id: 'upload', runId: 'upload' }), origin: 'uploaded_asset' },
        artifact({ id: 'V2', runId: 'generated' }),
        { ...artifact({ id: 'unrelated', runId: 'generated' }), origin: 'uploaded_asset' },
      ],
      'image',
    )
    expect(versions.map(({ artifact: output, version }) => [output.id, version])).toEqual([
      ['V2', 2],
      ['V1', 1],
    ])
  })

  it('creates full-screen viewer items only for resolved media URLs', () => {
    expect(
      mediaViewerItemForPreview({
        artifactId: 'artifact-1',
        label: 'Current image',
        locator: { kind: 'url', source: 'local', url: 'hoodmagic-image://artifact/artifact-1' },
        mediaType: 'image',
      }),
    ).toEqual({
      artifactId: 'artifact-1',
      alt: 'Current image',
      kind: 'image',
      src: 'hoodmagic-image://artifact/artifact-1',
    })
    expect(
      mediaViewerItemForPreview({
        label: 'Unavailable video',
        locator: { kind: 'unavailable', reason: 'output_not_available' },
        mediaType: 'video',
      }),
    ).toBeUndefined()
  })

  it('preserves historical image output geometry and marks only safe requested-versus-actual facts', () => {
    const sentinel = 'https://provider.example/signed-output?token=SECRET'
    const markup = renderToStaticMarkup(
      createElement(GenerationVersionsPanel, {
        artifacts: [
          {
            ...artifact({ id: 'mismatch-image', runId: 'mismatch-run' }),
            metadata: {
              width: 1536,
              height: 1024,
              rawResponse: sentinel,
              contentHash: 'f'.repeat(64),
            },
          } as GenerationArtifact,
        ],
        disabled: false,
        language: 'en',
        mediaKind: 'image',
        onPin: () => undefined,
        onResumeAuto: () => undefined,
        previewLabel: 'Image output',
        resolvePreview: (): PreviewLocator => ({ kind: 'unavailable', reason: 'output_not_available' }),
        runs: [
          {
            ...run('mismatch-run', 'succeeded'),
            outputSummary: {
              failedOutputCount: 0,
              parameterEvidence: {
                version: 1,
                stage: 'completed',
                intent: { size: '1536x2048', prompt: sentinel },
                frozen: { size: '1536x2048' },
                sent: { size: '1536x2048', finalEndpoint: sentinel },
                outputs: [{ outputIndex: 0, source: 'base64', width: 1536, height: 1024, status: 'accepted' }],
              },
            },
            configurationSnapshot: {
              providerSize: '1536x2048',
              unsafePath: 'C:\\private\\result.png',
              unsafeUrl: sentinel,
            },
          } as GenerationRun,
        ],
      }),
    )

    expect(markup).not.toContain('Requested output')
    expect(markup).not.toContain('1,536 x 2,048')
    expect(markup).not.toContain('Actual output')
    expect(markup).not.toContain('1,536 x 1,024')
    expect(markup).not.toContain('Requested and actual image dimensions differ.')
    expect(markup).not.toContain('data-image-output-size="mismatch"')
    expect(markup).not.toContain('Copy diagnostics')
    expect(markup).not.toContain('parameterEvidence')
    expect(markup).not.toContain('image_generation_succeeded')
    expect(markup).not.toContain(sentinel)
    expect(markup).not.toContain('C:\\private\\result.png')
    expect(markup).not.toContain('f'.repeat(64))
  })

  it('shows only safe target and actual dimensions for a rejected Canvas image run', () => {
    const sentinel = 'https://provider.example/signed-output?token=SECRET'
    const markup = renderToStaticMarkup(
      createElement(GenerationVersionsPanel, {
        activeArtifactId: 'prior-image',
        artifacts: [artifact({ id: 'prior-image', runId: 'prior-run' })],
        disabled: false,
        language: 'en',
        mediaKind: 'image',
        onPin: () => undefined,
        onResumeAuto: () => undefined,
        previewLabel: 'Image output',
        resolvePreview: (): PreviewLocator => ({ kind: 'unavailable', reason: 'output_not_available' }),
        runs: [
          {
            ...run('failed-run', 'failed'),
            mediaKind: 'image',
            error: {
              code: 'image_output_size_mismatch',
              message: sentinel,
              retryable: false,
              outputSize: {
                expectedWidth: 1536,
                expectedHeight: 2048,
                actualWidth: 1536,
                actualHeight: 1024,
              },
              endpoint: sentinel,
              rawResponse: '{"private":"response-sentinel"}',
              filePath: 'C:\\private\\output.png',
              contentHash: 'f'.repeat(64),
            },
          } as unknown as GenerationRun,
          ...[run('prior-run', 'succeeded')],
        ],
        selectionArtifactId: 'prior-image',
      }),
    )

    expect(markup).not.toContain('Requested output')
    expect(markup).not.toContain('1,536 x 2,048')
    expect(markup).not.toContain('Actual output')
    expect(markup).not.toContain('1,536 x 1,024')
    expect(markup).not.toContain('Requested and actual image dimensions differ.')
    expect(markup).not.toContain('data-image-output-size="mismatch"')
    expect(markup).toContain('data-selected="true"')
    expect(markup).not.toContain(sentinel)
    expect(markup).not.toContain('response-sentinel')
    expect(markup).not.toContain('C:\\private\\output.png')
    expect(markup).not.toContain('f'.repeat(64))
  })

  it('keeps a selectable valid version while showing safe mismatch facts from a partial-success warning', () => {
    const sentinel = 'https://provider.example/signed-output?token=SECRET'
    const markup = renderToStaticMarkup(
      createElement(GenerationVersionsPanel, {
        activeArtifactId: 'valid-image',
        artifacts: [artifact({ id: 'valid-image', runId: 'partial-run' })],
        disabled: false,
        language: 'en',
        mediaKind: 'image',
        onPin: () => undefined,
        onResumeAuto: () => undefined,
        previewLabel: 'Image output',
        resolvePreview: (): PreviewLocator => ({ kind: 'unavailable', reason: 'output_not_available' }),
        runs: [
          {
            ...run('partial-run', 'succeeded'),
            mediaKind: 'image',
            output: {
              warnings: [
                {
                  code: 'image_output_size_mismatch',
                  message: sentinel,
                  outputSize: {
                    expectedWidth: 1536,
                    expectedHeight: 2048,
                    actualWidth: 1536,
                    actualHeight: 1024,
                  },
                  endpoint: sentinel,
                  filePath: 'C:\\private\\output.png',
                  contentHash: 'f'.repeat(64),
                },
              ],
            },
          } as unknown as GenerationRun,
        ],
        selectionArtifactId: 'valid-image',
      }),
    )

    expect(markup).toContain('data-generation-version-select')
    expect(markup).toContain('data-selected="true"')
    expect(markup).not.toContain('Requested output')
    expect(markup).not.toContain('1,536 x 2,048')
    expect(markup).not.toContain('Actual output')
    expect(markup).not.toContain('1,536 x 1,024')
    expect(markup).not.toContain('data-image-output-size="mismatch"')
    expect(markup).not.toContain(sentinel)
    expect(markup).not.toContain('C:\\private\\output.png')
    expect(markup).not.toContain('f'.repeat(64))
  })
})
