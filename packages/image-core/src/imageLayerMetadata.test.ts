import { describe, expect, it } from 'vitest'
import { sanitizeImageLayerMetadata } from './imageLayerMetadata'
import { sanitizeImageAdvancedOptions, imageAdvancedOptionKeys } from './imageAdvancedOptions'
describe('image layer metadata and operation admission', () => {
  it('copies and freezes both coordinate systems without retaining mutable source objects', () => {
    const source = { zIndex: 1, name: 'subject', description: 'foreground', boundingBox: { absolute: [0,0,20,30], normalized: [0,0,500,600] } }
    const layer = sanitizeImageLayerMetadata(source)
    source.boundingBox.absolute[2] = 99
    expect(layer.boundingBox?.absolute).toEqual([0,0,20,30])
    expect(Object.isFrozen(layer.boundingBox?.absolute)).toBe(true)
    expect(Object.isFrozen(layer.boundingBox)).toBe(true)
  })
  it.each([
    { zIndex: 17, name: '', description: '' }, { zIndex: 0, name: '', description: '', url: 'https://untrusted.test' },
    { zIndex: 1, name: '', description: '' }, { zIndex: 0, name: '', description: '', boundingBox: {} },
    { zIndex: 1, name: '', description: '', boundingBox: { absolute: [2,0,1,2], normalized: [0,0,1000,1000] } },
  ])('rejects malformed layer metadata', value => expect(() => sanitizeImageLayerMetadata(value)).toThrow())
  it('exposes decomposition only for exact official pro/flash reference operations', () => {
    expect(imageAdvancedOptionKeys('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628', true)).toContain('layerDecomposition')
    expect(imageAdvancedOptionKeys('volcengine.ark-images', 'doubao-seedream-4-5-251128', true)).not.toContain('layerDecomposition')
    expect(imageAdvancedOptionKeys('moyu.seedream-images', 'doubao-seedream-5-0-pro-260628', true)).not.toContain('layerDecomposition')
    expect(imageAdvancedOptionKeys('volcengine.ark-images', 'doubao-seedream-5-0-pro-260628', false)).not.toContain('layerDecomposition')
    expect(sanitizeImageAdvancedOptions({ layerDecomposition: true, layerResolution: '1.5K' })).toEqual({ layerDecomposition: true, layerResolution: '1.5K' })
  })
})
