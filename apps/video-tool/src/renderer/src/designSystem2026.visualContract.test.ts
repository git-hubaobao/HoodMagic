import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const tokens = read('./styles/tokens.css')
const vars = (text: string) =>
  Object.fromEntries([...text.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2]?.trim()]))
const base = vars(tokens.split('html[data-theme="light"]')[0] ?? '')
const themes = { dark: base, light: { ...base, ...vars(tokens.split('html[data-theme="light"]')[1] ?? '') } }
function luminance(hex: string) {
  const v = (hex.match(/[a-f0-9]{2}/gi) ?? [])
    .map((b) => Number.parseInt(b, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return (v[0] ?? 0) * 0.2126 + (v[1] ?? 0) * 0.7152 + (v[2] ?? 0) * 0.0722
}
describe('DESIGN 2026 paired semantic states', () => {
  for (const [theme, palette] of Object.entries(themes)) {
    it(`${theme} gives actual text pairs at least 4.5:1`, () => {
      const pairs: [string, string][] = []
      for (const bg of [
        'surface-app',
        'surface-1',
        'surface-raised',
        'surface-control',
        'surface-hover',
        'surface-pressed',
      ])
        for (const fg of ['text-primary', 'text-secondary', 'text-tertiary']) pairs.push([fg, bg])
      for (const bg of ['brand-solid', 'brand-hover', 'brand-pressed']) pairs.push(['brand-on-solid', bg])
      for (const bg of ['selection-bg', 'selection-hover-bg']) pairs.push(['selection-fg', bg])
      pairs.push(['focus-fg', 'focus-bg'])
      for (const state of ['success', 'warning', 'info', 'danger']) {
        pairs.push([`status-${state}`, state === 'danger' ? 'danger-bg' : `status-${state}-bg`])
        for (const bg of ['surface-app', 'surface-1', 'surface-raised', 'surface-control'])
          pairs.push([`status-${state}`, bg])
      }
      for (const [fg, bg] of pairs) {
        const a = luminance(palette[fg] ?? ''),
          b = luminance(palette[bg] ?? '')
        expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${theme}:${fg}/${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    })
  }
  it('keeps modal depth, capsule actions, and local focus distinct', () => {
    const shared = read('./app-design-system.css'),
      popover = read('./components/popover-controls.css')
    expect(shared).toContain('border-radius: var(--radius-pill);')
    expect(shared).toContain('.primary-button:focus-visible:not(:disabled) .action-label')
    expect(popover).toContain('.select-menu-option[aria-selected="true"]:focus-visible > span')
    expect(popover).toContain('.date-field-grid button[aria-pressed="true"]:focus-visible > span')
    expect(read('./components/modal-surface.css')).toContain('box-shadow: var(--shadow-modal);')
    expect(read('./components/generation/composer-hosts.css')).toContain('box-shadow: none;')
    expect(read('./styles/base/interaction.css')).not.toContain('background: var(--danger-bg)')
  })
})
