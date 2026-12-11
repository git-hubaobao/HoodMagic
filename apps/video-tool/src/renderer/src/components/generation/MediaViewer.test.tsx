import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { clampMediaViewerScale, initialMediaViewerTransform, zoomMediaViewerAtPoint } from './MediaViewer'

const source = readFileSync(new URL('./MediaViewer.tsx', import.meta.url), 'utf8')
const content = readFileSync(new URL('./MediaViewerContent.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('./MediaViewer.css', import.meta.url), 'utf8')

describe('MediaViewer image transforms', () => {
  it('clamps zoom to the supported one-to-eight range', () => {
    expect(clampMediaViewerScale(0.2)).toBe(1)
    expect(clampMediaViewerScale(3.5)).toBe(3.5)
    expect(clampMediaViewerScale(12)).toBe(8)
  })

  it('keeps the pointer location stable while zooming around it', () => {
    expect(zoomMediaViewerAtPoint(initialMediaViewerTransform, 2, { x: 100, y: -50 })).toEqual({
      scale: 2,
      x: -100,
      y: 50,
    })
  })

  it('resets translation when returning to the fitted scale', () => {
    expect(zoomMediaViewerAtPoint({ scale: 3, x: 80, y: 25 }, 1, { x: 20, y: 10 })).toEqual(initialMediaViewerTransform)
  })
})

describe('MediaViewer interaction contract', () => {
  it('provides app-window image zoom, drag, reset, close, and video playback', () => {
    expect(source).toContain('createPortal(viewer, document.body)')
    expect(content).toContain('onWheel={wheel}')
    expect(content).toContain('onPointerDown={pointerDown}')
    expect(content).toContain('onPointerMove={pointerMove}')
    expect(content).toContain("onDoubleClick={item.kind === 'image' ? reset : undefined}")
    expect(content).toContain('className="media-preview__video"')
    expect(source).toContain("autoPlay={item.kind === 'video'}")
    expect(content).toContain('controls')
    expect(source).toContain('<ModalSurface')
  })

  it('offers masked editing only for image artifacts with a submission callback', () => {
    expect(source).toContain('item.artifactId !== undefined')
    expect(source).toContain('onCreateMaskedEdit !== undefined')
    expect(source).toContain('<ImageMaskEditor')
    expect(source).toContain('artifactId: item.artifactId')
  })

  it('uses a borderless viewport-filling surface with contained media', () => {
    expect(styles).toMatch(/\.media-viewer-backdrop\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*padding:\s*0;/u)
    expect(styles).toMatch(
      /\.media-viewer\s*\{[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*border:\s*0;[^}]*background:\s*transparent;/u,
    )
    expect(styles).toMatch(/\.media-preview__image,\s*\.media-preview__video\s*\{[^}]*object-fit:\s*contain;/u)
    expect(styles).not.toMatch(/\.media-viewer[^}]*border:\s*1px/u)
  })

  it('has a content-only renderer with no hint row or blank-stage dismissal', () => {
    expect(content).not.toContain('createPortal')
    expect(content).not.toContain('media-viewer__hint')
    expect(content).toContain('dismissOnStageClick = false')
    expect(styles).toContain('grid-template-rows: auto minmax(0, 1fr)')
  })
})
