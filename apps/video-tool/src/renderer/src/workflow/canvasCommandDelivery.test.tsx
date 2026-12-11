import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { CanvasCommandDeliveryProvider, useCanvasCommandDelivery } from './canvasCommandDelivery'

describe('canvas command delivery', () => {
  it('publishes one immutable target-scoped image command without executing it', () => {
    const acknowledgeDelivery = vi.fn()
    const value = {
      imageArtifacts: [],
      pendingDelivery: {
        deliveryId: 'delivery-1',
        targetCanvasItemId: 'canvas-1',
        command: {
          type: 'insert_image_artifact',
          source: { kind: 'image_artifact', artifactId: 'artifact-1' },
          position: { x: 500, y: 400 },
        },
      },
      acknowledgeDelivery,
    } as const
    const Consumer = () => {
      const context = useCanvasCommandDelivery()
      return createElement(
        'span',
        null,
        `${context.pendingDelivery?.targetCanvasItemId}:${context.pendingDelivery?.command.source.artifactId}`,
      )
    }
    const markup = renderToStaticMarkup(
      createElement(CanvasCommandDeliveryProvider, { value, children: createElement(Consumer) }),
    )
    expect(markup).toContain('canvas-1:artifact-1')
    expect(acknowledgeDelivery).not.toHaveBeenCalled()
    expect(Object.isFrozen(value.pendingDelivery.command.position)).toBe(false)
  })
})
