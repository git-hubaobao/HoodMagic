import { describe, expect, it } from 'vitest'
import { editAnimationSource, resizeAnimationTimeline, withRemotionScene, createAnimationContent, interpolateAnimation, parseAnimationContent } from './model'

describe('animation project model', () => {
  it('gives pasted and Agent-authored TSX a single centered layer and preserves custom trims',()=>{
    const blank=createAnimationContent('Scene','blank',id=>id)
    const source='// @remotion\nfunction Scene(){return <div/>}'
    const pasted=editAnimationSource(blank,source)
    expect(pasted).toEqual(withRemotionScene(blank,source))
    expect(pasted.layers[0]?.transform).toMatchObject({x:640,y:360})
    expect(editAnimationSource(pasted,source).layers).toHaveLength(1)
    const longer=resizeAnimationTimeline(pasted,180)
    expect(longer.layers[0]?.endFrame).toBe(180)
    const trimmed={...longer,layers:[{...longer.layers[0]!,endFrame:100}]}
    expect(resizeAnimationTimeline(trimmed,240).layers[0]?.endFrame).toBe(100)
    expect(resizeAnimationTimeline(trimmed,70).layers[0]?.endFrame).toBe(70)
  })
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
    expect(() => parseAnimationContent({ ...content, width: 3840, height: 2162 })).toThrow()
    expect(() => parseAnimationContent({ ...content, layers: [...content.layers, content.layers[0]] })).toThrow()
    expect(() => parseAnimationContent({ ...content, parameters: [{ key: '__proto__', type: 'string', label: '', default: '' }] })).toThrow()
    expect(() => parseAnimationContent({ ...content, layers: [{ ...content.layers[0], keyframes: { x: [{ frame: 10, value: 0, easing: 'linear' }, { frame: 2, value: 2, easing: 'linear' }] } }] })).toThrow()
    expect(() => parseAnimationContent({ ...content, assets: [{ id: 'asset', contentId: 'content', sha256: 'a'.repeat(64), mimeType: 'text/html', name: 'hostile.html' }] })).toThrow()
  })
  it('accepts portrait and landscape UHD at integer frame rates with a ten minute limit', () => {
    const content = createAnimationContent('UHD', 'blank', id => id)
    for (const fps of [1, 12, 24, 25, 30, 48, 50, 60]) {
      const scene = { ...content, width: 3840, height: 2160, fps, frameCount: fps * 600 }
      expect(parseAnimationContent(scene)).toEqual(scene)
      expect(parseAnimationContent({ ...scene, width: 2160, height: 3840 }).height).toEqual(3840)
      expect(() => parseAnimationContent({ ...scene, frameCount: scene.frameCount + 1 })).toThrow()
    }
    for (const fps of [0, 1.5, 61]) expect(() => parseAnimationContent({ ...content, fps })).toThrow()
  })
  it('evaluates interpolation from the requested frame without accumulated wall-clock state', () => {
    const keys = [{ frame: 0, value: 0, easing: 'linear' as const }, { frame: 30, value: 120, easing: 'linear' as const }]
    expect(interpolateAnimation(keys, 15, 7)).toBe(60)
    expect(interpolateAnimation(keys, 30, 7)).toBe(120)
    expect(interpolateAnimation(keys, 0, 7)).toBe(0)
    expect(interpolateAnimation([{ ...keys[0]!, easing: 'step' }, keys[1]!], 29, 7)).toBe(0)
  })
})
