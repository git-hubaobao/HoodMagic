import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  ArtifactPreview,
  createArtifactPreviewError,
  resolveArtifactPreviewLabel,
  resolveCanvasArtifactPreviewState,
} from './ArtifactPreview'

describe('ArtifactPreview', () => {
  it('renders the resolved locator for each media type', () => {
    const locator = {
      kind: 'url',
      url: 'hoodmagic-media://artifact/output-1',
      source: 'local',
    } as const
    expect(
      renderToStaticMarkup(
        createElement(ArtifactPreview, {
          locator,
          mediaType: 'video',
          label: 'Generated video',
          unavailableLabel: 'Unavailable',
        }),
      ),
    ).toContain('src="hoodmagic-media://artifact/output-1"')
  })

  it('renders an explicit unavailable state without a media src', () => {
    const markup = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        locator: { kind: 'unavailable', reason: 'no_output_locator' },
        mediaType: 'image',
        label: 'Generated image',
        unavailableLabel: 'Result media unavailable',
      }),
    )
    expect(markup).toContain('data-preview-reason="no_output_locator"')
    expect(markup).toContain('Result media unavailable')
    expect(markup).not.toContain('src=')
  })

  it.each([
    ['image', 'lucide-image'],
    ['video', 'lucide-film'],
    ['audio', 'lucide-volume-2'],
  ] as const)('renders an icon-only empty Canvas %s preview', (mediaType, iconClassName) => {
    const markup = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        locator: { kind: 'unavailable', reason: 'no_output_locator' },
        mediaType,
        label: `Generated ${mediaType}`,
        unavailableLabel: 'Result media unavailable',
        presentation: 'canvas',
        canvasState: 'empty',
      }),
    )

    expect(markup).toContain('data-preview-state="empty"')
    expect(markup).toContain('role="img"')
    expect(markup).toContain(iconClassName)
    expect(markup).not.toContain('Result media unavailable')
    expect(markup).not.toContain('src=')
  })

  it('renders a real compact Canvas video player without native controls on the media surface', () => {
    const markup = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        locator: {
          kind: 'url',
          url: 'hoodmagic-media://artifact/video-output-1',
          source: 'local',
        },
        mediaType: 'video',
        label: 'Generated video',
        unavailableLabel: 'Unavailable',
        presentation: 'canvas',
      }),
    )

    expect(markup).toContain('src="hoodmagic-media://artifact/video-output-1"')
    expect(markup).toContain('<video')
    expect(markup).not.toContain('controls=""')
    expect(markup).toContain('aria-label="播放视频"')
    expect(markup).toContain('aria-label="视频播放进度"')
    expect(markup).toContain('aria-label="取消静音"')
    expect(markup).toContain('muted=""')
    expect(markup).toContain('nodrag nowheel')
  })

  it('marks only an authoritative missing selection as missing state', () => {
    const missing = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        label: 'Generated image',
        locator: { kind: 'unavailable', reason: 'output_not_available' },
        mediaType: 'image',
        state: 'missing',
        unavailableLabel: 'Unavailable',
      }),
    )
    const neverRun = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        label: 'Generated image',
        locator: { kind: 'unavailable', reason: 'no_output_locator' },
        mediaType: 'image',
        unavailableLabel: 'Unavailable',
      }),
    )

    expect(missing).toContain('data-canvas-state="missing"')
    expect(neverRun).not.toContain('data-canvas-state')
  })

  it('maps expired remote output and load failures to distinct recoverable labels', () => {
    const labels = {
      unavailable: 'Result unavailable; retry the run.',
      output_not_available: 'Result link expired; download or retry.',
      media_load_failed: 'Preview failed to load; retry or use another copy.',
    } as const

    expect(resolveArtifactPreviewLabel({ kind: 'unavailable', reason: 'output_not_available' }, false, labels)).toBe(
      'Result link expired; download or retry.',
    )
    expect(
      resolveArtifactPreviewLabel(
        { kind: 'url', url: 'https://signed.example/video.mp4?token=secret', source: 'remote' },
        true,
        labels,
      ),
    ).toBe('Preview failed to load; retry or use another copy.')
  })

  it('creates a structured media error without retaining the locator URL', () => {
    const error = createArtifactPreviewError(
      { kind: 'url', url: 'https://signed.example/video.mp4?token=secret', source: 'remote' },
      'video',
    )

    expect(error).toEqual({
      code: 'artifact_preview_load_failed',
      mediaType: 'video',
      locatorKind: 'url',
      locatorSource: 'remote',
    })
    expect(JSON.stringify(error)).not.toContain('signed.example')
    expect(JSON.stringify(error)).not.toContain('secret')
  })

  it('renders unrun Canvas media as icon-only previews', () => {
    for (const mediaType of ['image', 'video', 'audio'] as const) {
      const canvasState = resolveCanvasArtifactPreviewState({
        locator: { kind: 'unavailable', reason: 'no_output_locator' },
        hasAttemptedRun: false,
        hasSelectedOutput: false,
      })
      if (canvasState !== 'empty') throw new Error('Expected an unrun Canvas preview to be empty.')

      const markup = renderToStaticMarkup(
        createElement(ArtifactPreview, {
          locator: { kind: 'unavailable', reason: 'no_output_locator' },
          mediaType,
          label: `Generated ${mediaType}`,
          unavailableLabel: 'Result media unavailable',
          presentation: 'canvas',
          canvasState,
        }),
      )

      expect(markup).toContain('data-preview-state="empty"')
      expect(markup).toContain('role="img"')
      expect(markup).toContain('<svg')
      expect(markup).not.toContain('Result media unavailable')
      expect(markup).not.toContain('src=')
    }
  })

  it.each(['image', 'video', 'audio'] as const)(
    'uses an explicit loading preview for Canvas %s without unavailable copy',
    (mediaType) => {
      const canvasState = resolveCanvasArtifactPreviewState({
        locator: { kind: 'unavailable', reason: 'no_output_locator' },
        hasAttemptedRun: true,
        hasSelectedOutput: false,
        loading: true,
      })
      expect(canvasState).toBe('loading')

      const props = {
        locator: { kind: 'unavailable', reason: 'no_output_locator' } as const,
        mediaType,
        label: `Generating ${mediaType}`,
        unavailableLabel: 'No playable result. Retry.',
        presentation: 'canvas' as const,
        loading: true,
        ...(canvasState ? { canvasState } : {}),
      }
      const markup = renderToStaticMarkup(createElement(ArtifactPreview, props))

      expect(markup).toContain('data-preview-state="loading"')
      expect(markup).not.toContain('No playable result')
      expect(markup).not.toContain('Retry.')
      expect(markup).not.toContain('<svg')
    },
  )

  it('keeps a selected artifact as a low-opacity background while loading', () => {
    const markup = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        locator: { kind: 'url', url: 'hoodmagic-media://artifact/output-1', source: 'local' },
        mediaType: 'image',
        label: 'Generated image',
        unavailableLabel: 'Unavailable',
        presentation: 'canvas',
        loading: true,
      }),
    )

    expect(markup).toContain('workflow-artifact-preview--loading-background')
    expect(markup).toContain('src="hoodmagic-media://artifact/output-1"')
  })

  it('keeps Canvas video controls custom and isolates only the interactive controls', () => {
    const markup = renderToStaticMarkup(
      createElement(ArtifactPreview, {
        locator: { kind: 'url', url: 'hoodmagic-media://artifact/output-1', source: 'local' },
        mediaType: 'video',
        label: 'Generated video',
        unavailableLabel: 'Unavailable',
        className: 'workflow-unified-preview-video',
        presentation: 'canvas',
      }),
    )

    expect(markup).toContain('<video')
    expect(markup).toContain('class="workflow-unified-preview-video"')
    expect(markup).not.toContain('controls=""')
    expect(markup).toContain('nodrag nowheel')
  })
})
