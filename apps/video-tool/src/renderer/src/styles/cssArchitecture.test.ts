import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const stylesDirectory = fileURLToPath(new URL('.', import.meta.url))
const rendererDirectory = resolve(stylesDirectory, '..')

const readRendererCss = (relativePath: string): string => readFileSync(resolve(rendererDirectory, relativePath), 'utf8')

const selectorHeaders = (source: string): readonly string[] =>
  Array.from(source.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/([^{}]+)\{/gu), ([, header]) => header?.trim() ?? '')
    .filter((header) => header.length > 0 && !header.startsWith('@'))
    .flatMap((header) => header.split(',').map((selector) => selector.trim()))

describe('renderer CSS architecture', () => {
  it('loads the renderer styles through one entrypoint in a stable cascade order', () => {
    const mainSource = readFileSync(resolve(rendererDirectory, 'main.tsx'), 'utf8')
    const mainCssImports = Array.from(mainSource.matchAll(/^import ['"](.+\.css)['"]$/gmu), ([, value]) => value)
    expect(mainCssImports).toEqual(['@xyflow/react/dist/style.css', './styles/renderer.css'])

    const rendererEntry = readRendererCss('styles/renderer.css')
    const rendererImports = Array.from(rendererEntry.matchAll(/^@import\s+["']([^"']+)["'];$/gmu), ([, value]) => value)
    expect(rendererImports).toEqual([
      './tokens.css',
      './base/reset.css',
      './base/window-frame.css',
      '../styles.css',
      './features/assets.css',
      './features/text-assets.css',
      './base/interaction.css',
      '../polish.css',
      '../management.css',
      '../canvas.css',
      '../app-design-system.css',
      '../components/generation/composer-hosts.css',
      '../components/primary-action.css',
    ])
  })

  it('keeps feature selectors shallow and avoids specificity overrides', () => {
    const assetsSource = `${readRendererCss('styles/features/assets.css')}\n${readRendererCss('styles/features/text-assets.css')}`
    expect(assetsSource).not.toContain('!important')

    for (const selector of selectorHeaders(assetsSource)) {
      const structuralDepth = selector
        .replace(/\s*([>+~])\s*/gu, '$1')
        .split(/[\s>+~]+/u)
        .filter(Boolean).length
      expect(structuralDepth, selector).toBeLessThanOrEqual(3)
    }
  })

  it('keeps the production CSS entrypoint dependencies present', () => {
    for (const relativePath of [
      'styles/base/reset.css',
      'styles/base/interaction.css',
      'styles/base/window-frame.css',
      'styles/features/assets.css',
      'styles/features/text-assets.css',
      'styles/renderer.css',
    ]) {
      const path = resolve(rendererDirectory, relativePath)
      expect(existsSync(path), relativePath).toBe(true)
    }
  })
})
