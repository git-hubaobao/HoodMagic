import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const source = [
  './ImageMaskEditor.tsx',
  './ImageMaskEditorSurface.tsx',
  './ImageMaskEditorComposer.tsx',
  './imageMaskEditorContracts.ts',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const viewerSource = readFileSync(new URL('./MediaViewer.tsx', import.meta.url), 'utf8')

describe('ImageMaskEditor interaction contract', () => {
  it('keeps the mask toolbar limited to select, brush, and eraser', () => {
    expect(source).toContain("useState<ImageEditorTool>('select')")
    expect(source).toContain("setTool('select')")
    expect(source).toContain("setTool('brush')")
    expect(source).toContain("setTool('eraser')")
    expect(source).not.toContain("setTool('rectangle')")
    expect(source).not.toContain("setTool('arrow')")
    expect(source).not.toContain("setTool('text')")
    expect(source).not.toContain("setTool('image')")
    expect(source).toContain('type="range"')
    expect(source).not.toContain('accept="image/*"')
    expect(source).not.toContain('FileReader')
    expect(source).toContain('undoImageMaskStroke')
    expect(source).toContain('redoImageMaskStroke')
    expect(source).toContain('clearSelection')
    expect(source).toContain('setHistory(emptyImageMaskHistory)')
    expect(source).toContain('setViewScale(1)')
    expect(source).toContain('<ComposerPrompt')
    expect(source).toContain('exportTransparentEditMask')
    expect(source).toContain('canvasHasImageMaskSelection')
    expect(source).not.toContain('paintImageAnnotationCanvas')
    expect(source).toContain('image-mask-editor__mask-canvas')
    expect(source).not.toContain('image-mask-editor__annotation-canvas')
    expect(source).toContain('image-mask-editor__resize-handle is-top')
    expect(source).toContain('image-mask-editor__resize-handle is-right')
    expect(source).toContain('image-mask-editor__resize-handle is-bottom')
    expect(source).toContain('image-mask-editor__resize-handle is-left')
  })

  it('owns the prompt locally for the editor session and never exposes a per-character callback', () => {
    expect(source).toContain('initialPrompt: string')
    expect(source).toContain('useState(initialPrompt)')
    expect(source).not.toContain('controlledPrompt')
    expect(source).not.toContain('onPromptChange')
    expect(source).toContain('const prompt = internalPrompt')
    expect(source).toContain('setInternalPrompt(value)')
    expect(source).toContain('updatePrompt(event.target.value)')
    expect(source).toContain('value={prompt}')
  })

  it('uses only the fixed close control and Escape for leaving the editor', () => {
    const closeStart = source.indexOf('className="image-mask-editor__close"')
    const closeEnd = source.indexOf('</button>', closeStart)
    const closeSource = source.slice(closeStart, closeEnd)
    expect(source).toContain('className="image-mask-editor__close"')
    expect(source).toContain('aria-label={copy.cancel}')
    expect(source).toContain('onClick={onCancel}')
    expect(source.match(/onClick=\{onCancel\}/gu)).toHaveLength(1)
    expect(source).not.toContain('<button disabled={submitting} onClick={onCancel} type="button">')
    expect(source).toContain('<ModalSurface')
    expect(source).toContain('onCancel()')
    expect(source).toContain('if (!submitting) onCancel()')
    expect(closeSource).toContain('disabled={submitting}')
    expect(source).toContain('copy.submitInBackground ?? copy.submitting')
    expect(source).toContain('error instanceof Error ? error.message.trim()')
  })

  it('renders node-owned image parameters inside the composer after the mask-only toolbar', () => {
    expect(source).toContain('parameterControls?: ReactNode')
    expect(source).toContain('className="image-mask-editor__control-row"')
    expect(source).toContain('className="image-mask-editor__parameter-controls"')
    expect(source).toMatch(/image-mask-editor__tools[\s\S]*<ImageMaskEditorComposer/u)
    expect(source).toContain('<MediaComposer')
    expect(source).toContain('model: { ...modelChoice')
    expect(source).not.toContain('image-mask-editor__parameter-dock')
  })

  it('uses the shared modal portal only for standalone presentation and leaves embedded ownership with the Host', () => {
    expect(source).toMatch(/<ModalSurface[\s\S]*\bportal\b/u)
    expect(source).toContain('<section aria-label={copy.canvasLabel}')
    expect(source).not.toContain("presentation === 'embedded' && event.key === 'Escape'")
    expect(source).not.toContain('aria-modal=')
  })

  it('replaces zoom and pan with the editor while mask mode is active', () => {
    expect(viewerSource).toContain('<ImageMaskEditor')
    expect(viewerSource).toContain('onCreateMaskedEdit')
    expect(viewerSource).toContain('item.artifactId !== undefined')
    expect(viewerSource).toContain("if (editing && item.kind === 'image'")
    expect(viewerSource.indexOf('return <ImageMaskEditor')).toBeLessThan(viewerSource.indexOf('const viewer ='))
  })

  it('uses a bounded editor window instead of a fullscreen editing surface', () => {
    expect(source).toContain('<div className="image-mask-editor__window">')
    expect(source).toContain("presentation === 'embedded'")
    // Loaded CSS bounds/close hit targets belong to uiAppearance's Electron audit,
    // not string copies of the old competing geometry declarations.
  })
})
