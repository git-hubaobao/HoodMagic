import { describe, expect, it } from 'vitest'
import type { AssetItem } from '@hoodmagic/video-core'
import { persistChatVideoReferences, refreshChatVideoReferences, restoreChatVideoReferences } from './chatVideoReferenceIdentity'
import { toSelectedMedia, videoMaterialIssue } from './videoGenerationModel'

const asset = { id: 'real-asset', name: 'Frame', assetType: 'Image', status: 'Active', assetUrl: 'asset://real-asset', url: 'https://example.invalid/preview' } as AssetItem

describe('chat reference identities (F01 / AC01–02)', () => {
  it('persists two independent slots using one stable asset id through swap, removal and restart', () => {
    const first = { ...toSelectedMedia(asset), id: 'first-selection', role: 'first_frame' as const }
    const last = { ...toSelectedMedia(asset), id: 'last-selection', role: 'last_frame' as const }
    const persisted = persistChatVideoReferences([first, last])
    expect(persisted.map((item) => item.assetId)).toEqual(['real-asset', 'real-asset'])
    expect(persisted.map((item) => item.selectionId)).toEqual(['first-selection', 'last-selection'])
    const restored = restoreChatVideoReferences(JSON.parse(JSON.stringify(persisted)), [asset])
    expect(restored.map((item) => item.id)).toEqual(['first-selection', 'last-selection'])
    const swapped = restored.map((item) => ({ ...item, role: item.role === 'first_frame' ? 'last_frame' as const : 'first_frame' as const }))
    const remaining = restoreChatVideoReferences(persistChatVideoReferences(swapped.filter((item) => item.id !== first.id)), [asset])
    expect(remaining).toMatchObject([{ id: 'last-selection', assetId: 'real-asset', role: 'first_frame', url: asset.assetUrl }])
  })

  it('waits for exact-identity hydration and never replaces the selection identity', () => {
    const unresolved = restoreChatVideoReferences([{ assetId: asset.id, selectionId: 'slot', role: 'first_frame' }], [])
    expect(unresolved[0]?.missing).toBe(true)
    const hydrated = refreshChatVideoReferences(unresolved, [asset])
    expect(hydrated[0]).toMatchObject({ id: 'slot', assetId: asset.id, url: asset.assetUrl })
    expect(hydrated[0]?.missing).toBeUndefined()
    expect(refreshChatVideoReferences(hydrated, [asset])).toBe(hydrated)
  })

  it('keeps irrecoverable legacy ids as missing slots rather than guessing by name or URL', () => {
    const restored = restoreChatVideoReferences([{ assetId: 'old-random-slot-id', role: 'first_frame' }], [asset])
    expect(restored[0]).toMatchObject({ assetId: 'old-random-slot-id', missing: true, role: 'first_frame' })
    expect(videoMaterialIssue('first_frame', restored, 'keep this prompt', false)).toBe('source_missing')
  })

  it('assigns independent legacy UI ids even when both slots reference the same asset', () => {
    const restored = restoreChatVideoReferences([{ assetId: asset.id, role: 'first_frame' }, { assetId: asset.id, role: 'last_frame' }], [asset])
    expect(new Set(restored.map((item) => item.id)).size).toBe(2)
    expect(restored.every((item) => item.assetId === asset.id)).toBe(true)
  })
})
