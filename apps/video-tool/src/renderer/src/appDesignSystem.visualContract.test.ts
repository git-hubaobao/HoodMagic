import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const tokens = read('./styles/tokens.css')
const styles = read('./app-design-system.css')
describe('HoodMagic design variable ownership', () => {
  it('loads the sole token authority before component and surface rules', () => {
    expect(read('./styles/renderer.css').trimStart()).toMatch(/^@import "\.\/tokens.css"/u)
    for (const file of ['./styles.css', './polish.css', './app-design-system.css']) {
      expect(read(file)).not.toMatch(/--(?:surface-app|selection-bg|spotify-base):/u)
    }
    expect(tokens).toContain('--surface-app: #121212;')
    expect(tokens).toContain('--surface-app: #f4f4f4;')
    expect(tokens).toContain('--selection-bg: #1e4b32;')
    expect(tokens).toContain('--selection-bg: #ddf3e5;')
    expect(tokens).toContain('--spotify-base: var(--surface-app);')
  })
  it('retires the broad important override while providing borderless focus, errors and node selection', () => {
    expect(styles).not.toContain('!important')
    expect(styles).not.toContain('SpotifyMixUI')
    expect([...styles.matchAll(/outline:\s*([^;]+);/gu)].every(([, value]) => ['none', '0'].includes((value ?? '').trim()))).toBe(true)
    expect(read('./styles/base/interaction.css')).toContain('background: var(--focus-bg);')
    expect(read('./styles/base/interaction.css')).toContain('[aria-invalid="true"]')
    expect(styles).toContain('.workflow-node[data-selected="true"]')
    expect(styles).not.toContain('.usage-media-tab')
    expect(styles).toMatch(/\.canvas-workbench \.workflow-node\[data-selected="true"\]\s*\{[^}]*background: transparent;/u)
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
