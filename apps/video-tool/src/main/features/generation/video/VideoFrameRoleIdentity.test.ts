import { describe, expect, it } from 'vitest'
import type { GenerationInputReferenceSnapshot } from '@hoodmagic/video-core'
import { normalizeVideoGenerationReferences, parseVideoGenerationInputSnapshot, videoGenerationBindingsFromReferences } from './VideoGenerationInputReferences'

const frame = (assetId: string, role: 'first_frame' | 'last_frame', order: number): GenerationInputReferenceSnapshot => ({
  sourceNodeId: `node-${order}`, sourcePortId: 'image', targetPortId: 'referenceImages',
  source: { kind: 'asset', assetId }, origin: 'legacy_static_asset', mediaKind: 'image',
  contentIdentity: `sha256:${'a'.repeat(64)}`, contentHash: 'a'.repeat(64), role, order,
  edgeId: `edge-${order}`, assetId,
})

describe('explicit frame identity through Main normalization', () => {
  it('keeps last B then first A despite reverse order, freezes the same roles', () => {
    const value = normalizeVideoGenerationReferences([frame('B', 'last_frame', 0), frame('A', 'first_frame', 1)], 'first_last_frame', false)
    expect(value?.map(item => [item.assetId, item.role])).toEqual([['B', 'last_frame'], ['A', 'first_frame']])
    expect(value && normalizeVideoGenerationReferences(value, 'first_last_frame', true)).toEqual(value)
  })
  it('allows the same identity in two different roles, including persisted canonical input', () => {
    const value = normalizeVideoGenerationReferences([frame('A', 'first_frame', 0), frame('A', 'last_frame', 1)], 'first_last_frame', false)
    expect(value).toHaveLength(2)
    const references = value && videoGenerationBindingsFromReferences(value)
    expect(parseVideoGenerationInputSnapshot({ prompt: '', references })?.references).toHaveLength(2)
  })
  it('rejects duplicate roles and incomplete or conflicting explicit roles', () => {
    expect(normalizeVideoGenerationReferences([frame('A', 'last_frame', 0), frame('B', 'last_frame', 1)], 'first_last_frame', false)).toBeUndefined()
    expect(normalizeVideoGenerationReferences([frame('A', 'last_frame', 0)], 'first_frame', false)).toBeUndefined()
    expect(normalizeVideoGenerationReferences([frame('A', 'last_frame', 0)], 'first_last_frame', false)).toBeUndefined()
  })
})
