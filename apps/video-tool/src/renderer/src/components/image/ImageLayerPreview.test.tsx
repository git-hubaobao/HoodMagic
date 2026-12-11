import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import { ImageLayerPreview } from './ImageLayerPreview'
const artifact = (id: string, zIndex: number): ImageArtifactPublicDto => ({
  id, taskId: 'task', outputId: id, outputIndex: zIndex, fileUrl: 'hoodmagic-image://artifact/' + id,
  mimeType: 'image/png', width: 1000, height: 1000, sizeBytes: 5, source: 'provider_base64', promotions: [], createdAt: '2026-10-16T00:00:00Z',
  layer: { zIndex, name: zIndex ? 'Subject' : 'Base', description: 'local layer', ...(zIndex ? { boundingBox: { absolute: [200,300,800,900], normalized: [200,300,800,900] } } : {}) },
})
describe('local image layer preview', () => {
  it('places the ordered layer using original coordinates and exposes visibility toggles', () => {
    const html = renderToStaticMarkup(createElement(ImageLayerPreview, { artifacts: [artifact('subject',1), artifact('base',0)], chinese: false }))
    expect(html).toContain('Layer composition preview')
    expect(html).toContain('left:20%')
    expect(html).toContain('top:30%')
    expect(html).toContain('width:60%')
    expect(html.match(/type="checkbox"/g)).toHaveLength(2)
    expect(html).not.toContain('https://')
  })
  it('does not render unowned URLs or mix unrelated layer sets', () => {
    expect(renderToStaticMarkup(createElement(ImageLayerPreview, { artifacts: [{ ...artifact('base',0), fileUrl: 'https://provider.test/image' }] }))).toBe('')
    expect(renderToStaticMarkup(createElement(ImageLayerPreview, { artifacts: [artifact('base',0), { ...artifact('subject',1), taskId: 'other' }] }))).toBe('')
  })
})
