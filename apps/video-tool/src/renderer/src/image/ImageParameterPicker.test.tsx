import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ImageParameterPicker } from './ImageParameterPicker'

const source = readFileSync(new URL('./ImageParameterPicker.tsx', import.meta.url), 'utf8')

describe('ImageParameterPicker', () => {
  it('shows only the existing ratio and tier labels for legacy pixels', () => {
    const markup = renderToStaticMarkup(
      <ImageParameterPicker
        aspectRatio="1:1"
        resolutionTier="2k"
        currentSize="1024x1024"
        supportedSizes={['1024x1024', '1920x1920']}
      />,
    )
    expect(markup).toContain('1:1')
    expect(markup).not.toContain('实际像素')
    expect(markup).toContain('高清 2K')
    expect(markup).not.toContain('1024 × 1024')
  })
  it('keeps Main-projected 4K square pixels internal', () => {
    const markup = renderToStaticMarkup(
      <ImageParameterPicker
        aspectRatio="1:1"
        resolutionTier="4k"
        currentSize="2160x2160"
        supportedSizes={['2160x2160']}
        sizeSelections={[
          {
            aspectRatio: '1:1',
            resolutionTier: '4k',
            size: '2160x2160',
            width: 2160,
            height: 2160,
            available: true,
            experimental: true,
          },
        ]}
      />,
    )
    expect(markup).not.toContain('2160 × 2160')
    expect(markup).toContain('1:1')
    expect(markup).not.toContain('image-parameter-picker__popover')
  })
  it('renders a single compact trigger while its upward panel is closed', () => {
    const markup = renderToStaticMarkup(
      <ImageParameterPicker
        aspectRatio="1:1"
        currentSize="2048x2048"
        onChange={() => undefined}
        resolutionTier="2k"
        supportedSizes={['2048x2048', '3840x2160']}
      />,
    )

    expect(markup).toContain('image-parameter-picker__trigger')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('aria-haspopup="dialog"')
    expect(markup).not.toContain('2048 × 2048')
    expect(markup).toContain('高清 2K')
    expect(markup).not.toContain('image-parameter-picker__popover')
    expect(markup).not.toContain('21:9')
  })

  // Portal dismissal, keyboard focus and selection are exercised in the real
  // CanvasNodeComposer.promptLayout and ChatVideoOperationComposer Electron tests.
  it('emits only an exact reviewed size and leaves the multi-parameter panel open', () => {
    expect(source).toMatch(/onSizeChange\?\.\(\s*nextSize\s*\)/u)
    expect(source).toMatch(/if\s*\(\s*!nextSize\s*\)\s*return\b/u)
    expect(source).toMatch(
      /onChange\?\.\(\s*\{\s*aspectRatio\s*:\s*next\.ratio\s*,\s*resolutionTier\s*:\s*next\.resolution\s*,\s*size\s*:\s*nextSize\s*,?\s*\}\s*\)/u,
    )
    expect(source).not.toContain('nextSize || currentSize')
    expect(source).toMatch(/onSelectionChange\?\.\(\s*next\s*,\s*nextSize\s*\)/u)
    expect(source).toMatch(
      /const\s+closeAndRestoreFocus\s*=\s*\(\s*\)\s*:\s*void\s*=>\s*\{\s*setOpen\(\s*false\s*\)[\s;]*window\.requestAnimationFrame\(\s*\(\)\s*=>\s*triggerRef\.current\?\.focus\(\s*\{\s*preventScroll\s*:\s*true\s*\}\s*\)\s*\)/u,
    )
    expect(source).toMatch(
      /onAspectRatioChange\?\.\(\s*option\.value\s*\)[\s;]*emitSelection\(\s*\{\s*ratio\s*:\s*option\.value\s*,\s*resolution\s*:\s*resolutionTier\s*,?\s*\}\s*\)/u,
    )
    expect(source).toMatch(
      /onResolutionTierChange\?\.\(\s*option\.value\s*\)[\s;]*emitSelection\(\s*\{\s*ratio\s*:\s*aspectRatio\s*,\s*resolution\s*:\s*option\.value\s*,?\s*\}\s*\)/u,
    )
  })

})

describe('source-defined image operations', () => {
  it('hides invented output dimensions but retains operation controls', () => {
    const markup = renderToStaticMarkup(<ImageParameterPicker chinese={false} sourceDefinedOutput promptRequirement="none" aspectRatio="1:1" resolutionTier="1k" currentSize="1024x1024" supportedSizes={['1024x1024']} secondaryContent={<span>Expansion ratios</span>} />)
    expect(markup).not.toContain('1:1')
    expect(markup).not.toContain('1024')
    expect(markup).toContain('Expansion ratios')
    expect(markup).toContain('prompt')
  })
})
