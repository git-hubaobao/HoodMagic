import { describe, expect, it } from 'vitest'
import { createAnimationContent, interpolateAnimation, parseAnimationContent } from './model'

describe('animation project model', () => {
  it.each(['title', 'product', 'information'] as const)('creates an editable %s example with code and independent layers', (kind) => {
    const document = createAnimationContent('Example', kind, (id) => `test-${id}`)
    expect(parseAnimationContent(document)).toEqual(document)
    expect(document.layers.some((layer) => layer.kind === 'code')).toBe(true)
    expect(document.source).toContain('function render(')
    expect(document.layers.some((layer) => Object.keys(layer.keyframes).length)).toBe(true)
  })
  it('rejects unsafe assets, duplicate identities, unsorted keys and unsupported output dimensions', () => {
    const content = createAnimationContent('Example', 'title', (id) => `test-${id}`)
    expect(() => parseAnimationContent({ ...content, width: 1919 })).toThrow()
    expect(() => parseAnimationContent({ ...content, width: 1920, height: 1920 })).toThrow()
    expect(() => parseAnimationContent({ ...content, layers: [...content.layers, content.layers[0]] })).toThrow()
    expect(() => parseAnimationContent({ ...content, parameters: [{ key: '__proto__', type: 'string', label: '', default: '' }] })).toThrow()
    expect(() => parseAnimationContent({ ...content, layers: [{ ...content.layers[0], keyframes: { x: [{ frame: 10, value: 0, easing: 'linear' }, { frame: 2, value: 2, easing: 'linear' }] } }] })).toThrow()
    expect(() => parseAnimationContent({ ...content, assets: [{ id: 'asset', contentId: 'content', sha256: 'a'.repeat(64), mimeType: 'text/html', name: 'hostile.html' }] })).toThrow()
  })
  it('evaluates interpolation from the requested frame without accumulated wall-clock state', () => {
    const keys = [{ frame: 0, value: 0, easing: 'linear' as const }, { frame: 30, value: 120, easing: 'linear' as const }]
    expect(interpolateAnimation(keys, 15, 7)).toBe(60)
    expect(interpolateAnimation(keys, 30, 7)).toBe(120)
    expect(interpolateAnimation(keys, 0, 7)).toBe(0)
    expect(interpolateAnimation([{ ...keys[0]!, easing: 'step' }, keys[1]!], 29, 7)).toBe(0)
  })
})
