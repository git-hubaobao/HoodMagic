import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const policy = (name: string) => {
  const html = readFileSync(new URL(`../../../${name}`, import.meta.url), 'utf8')
  const content = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/u.exec(html)?.[1]
  if (!content) throw Error('Media window CSP missing')
  return new Map(
    content
      .split(';')
      .filter((entry) => entry.trim())
      .map((entry) => {
        const [directive, ...values] = entry.trim().split(/\s+/u)
        return [directive, values]
      }),
  )
}
describe('main-window controlled-original CSP', () => {
  it('allows retained workbench originals only for image/media, never networking or scripts', () => {
    const canvas = policy('index.html')
    expect(canvas.get('img-src')).toContain('hoodmagic-workbench:')
    expect(canvas.get('media-src')).toContain('hoodmagic-workbench:')
    expect(canvas.get('connect-src')).toEqual(["'self'"])
    expect(canvas.get('script-src')).toEqual(["'self'"])
    for (const [directive, values] of canvas) {
      expect(values).not.toContain('file:')
      if (!['img-src', 'media-src'].includes(directive ?? '')) expect(values).not.toContain('hoodmagic-workbench:')
    }
  })
  it('removes unused child entry pages without removing the director renderer', () => {
    expect(existsSync(new URL('../../../media-window.html', import.meta.url))).toBe(false)
    expect(existsSync(new URL('../../../canvas-media-window.html', import.meta.url))).toBe(false)
    expect(existsSync(new URL('../../../director-render.html', import.meta.url))).toBe(true)
    const config = readFileSync(new URL('../../../../../electron.vite.config.ts', import.meta.url), 'utf8')
    expect(config).not.toContain("'src/renderer/media-window.html'")
    expect(config).not.toContain("'src/renderer/canvas-media-window.html'")
    expect(config).toContain("'src/renderer/director-render.html'")
  })
})
