import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const readCspDirectives = async (): Promise<ReadonlyMap<string, readonly string[]>> => {
  const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8')
  const content = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1]
  if (!content) throw new Error('Renderer Content-Security-Policy meta tag is missing')

  const directives = new Map<string, readonly string[]>()
  for (const directive of content.split(';').map((candidate) => candidate.trim())) {
    if (!directive) continue
    const [name, ...sources] = directive.split(/\s+/)
    if (!name) continue
    if (directives.has(name)) throw new Error(`Renderer CSP contains duplicate ${name} directives`)
    directives.set(name, sources)
  }
  return directives
}

describe('renderer CSP', () => {
  it('denies direct renderer network access outside the application origin', async () => {
    const directives = await readCspDirectives()

    expect(directives.get('connect-src')).toEqual(["'self'"])
    expect(directives.get('connect-src')).not.toEqual(expect.arrayContaining(['http:', 'https:', 'ws:', 'wss:', '*']))
  })

  it('allows only the controlled resource protocols required by renderer media', async () => {
    const directives = await readCspDirectives()

    // Main-owned imported originals now render in the App's media workspace,
    // not a separate HTML entry with a separate CSP.
    expect(directives.get('img-src')).toEqual(["'self'", 'data:', 'https:', 'hoodmagic-image:', 'hoodmagic-workbench:'])
    expect(directives.get('media-src')).toEqual(["'self'", 'data:', 'https:', 'blob:', 'hoodmagic-media:', 'hoodmagic-workbench:'])
    expect(directives.get('worker-src')).toEqual(["'self'", 'blob:'])
  })

  it('keeps active-content escape hatches closed', async () => {
    const directives = await readCspDirectives()
    const allSources = [...directives.values()].flat()
    const directivesAllowingHttps = [...directives.entries()]
      .filter(([, sources]) => sources.includes('https:'))
      .map(([name]) => name)

    expect(directives.get('default-src')).toEqual(["'self'"])
    expect(directives.get('base-uri')).toEqual(["'none'"])
    expect(directives.get('object-src')).toEqual(["'none'"])
    expect(directives.get('frame-src')).toEqual(["'none'"])
    expect(directives.get('form-action')).toEqual(["'self'"])
    expect(directives.get('script-src')).toEqual(["'self'"])
    expect(directivesAllowingHttps).toEqual(['img-src', 'media-src'])
    expect(allSources).not.toContain("'unsafe-eval'")
    expect(allSources).not.toContain('http:')
    expect(allSources).not.toContain('*')
  })
})
