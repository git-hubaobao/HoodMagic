import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { ObjectStorageDraftStore } from './ObjectStorageDraftStore'
const config = (connectionId: string): ObjectStorageConfig => ({ connectionId, enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key', credentialRefreshBeforeExpireSeconds: 300, region: 'region', endpoint: 'endpoint.example', bucket: connectionId, keyPrefix: 'hoodmagic', generatePublicUrl: true, autoCreateSeedanceAsset: false, autoPollAssetActive: false })

describe('object storage connection draft ownership', () => {
  it('retains separate unsaved connections while switching tabs and connections', () => {
    const store = new ObjectStorageDraftStore(config('A'))
    store.update({ bucket: 'A-edit' })
    store.select(config('B')); store.update({ bucket: 'B-edit' })
    expect(store.select(config('A')).bucket).toBe('A-edit')
    expect(store.select(config('B')).bucket).toBe('B-edit')
    expect(store.dirty).toBe(true)
  })
  it('does not let a default connection refresh erase another connection draft', () => {
    const store = new ObjectStorageDraftStore(config('A'))
    store.select(config('B')); store.update({ bucket: 'unsaved-B' })
    expect(store.refresh({ ...config('A'), bucket: 'refreshed-A' })).toMatchObject({ connectionId: 'B', bucket: 'unsaved-B' })
  })
  it('keeps newer input and the selected connection when an older save returns', () => {
    const store = new ObjectStorageDraftStore(config('A'))
    store.update({ bucket: 'submitted' })
    const submitted = store.capture()
    store.update({ bucket: 'newer' })
    store.select(config('B'))
    expect(store.accept(submitted, { ...config('A'), bucket: 'submitted' }).connectionId).toBe('B')
    expect(store.select(config('A')).bucket).toBe('newer')
    expect(store.activeDirty).toBe(true)
  })
  it('marks an unchanged accepted draft clean and supports explicit cancellation', () => {
    const store = new ObjectStorageDraftStore(config('A'))
    store.update({ bucket: 'edited' })
    const submitted = store.capture()
    store.accept(submitted, submitted.value)
    expect(store.dirty).toBe(false)
    store.update({ bucket: '' })
    expect(store.activeDirty).toBe(true)
    expect(store.discardCurrent().bucket).toBe('edited')
    expect(store.dirty).toBe(false)
  })
})
