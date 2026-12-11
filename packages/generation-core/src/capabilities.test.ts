import { describe, expect, it } from 'vitest'
import { assertGenerationMediaCapability, validateGenerationCapabilities } from './capabilities'

describe('generation capability catalog', () => {
  const video = {
    mediaKind: 'video' as const,
    asynchronous: true,
    supportsCancellation: true,
    supportsReconciliation: true,
    supportsMultipleOutputs: false,
    supportsIdempotencyKey: false,
    maxOutputs: 1,
    acceptedInputMedia: ['image', 'video', 'audio'] as const,
  }

  it('accepts explicit capabilities without model-name inference', () => {
    expect(() => validateGenerationCapabilities(video)).not.toThrow()
    expect(() => assertGenerationMediaCapability(video, 'video')).not.toThrow()
  })

  it('rejects asynchronous executors without reconciliation', () => {
    expect(() => validateGenerationCapabilities({ ...video, supportsReconciliation: false })).toThrowError(
      /reconciliation/u,
    )
  })

  it('rejects media and output-count mismatches', () => {
    expect(() => assertGenerationMediaCapability(video, 'image')).toThrowError(/cannot generate/u)
    expect(() => validateGenerationCapabilities({ ...video, maxOutputs: 2 })).toThrowError(/single-output/u)
  })
})
