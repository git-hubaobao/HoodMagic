import { describe, expect, it } from 'vitest'
import { creativeInputReferences } from './creativeInputReferences'

describe('creative input reference safe Main projections', () => {
  it('preserves exact object, placement, version and capability fields while excluding runtime payloads', () => {
    const reference = { kind: 'library_entry' as const, id: 'asset-real', label: 'Image reference', revision: 8, contentHash: 'a'.repeat(64), placementId: 'placement-real', placementRevision: 4, contentKind: 'image/png', inputSupport: 'tool_reference' as const, reasonZh: '工具引用', reasonEn: 'Tool reference' }
    expect(creativeInputReferences([{ ...reference, runtimePayload: { private: 'never forward' } }])).toEqual([reference])
    const extension = { kind: 'extension' as const, id: 'skill-real', revision: 3, version: 'exact-commit', contentHash: 'b'.repeat(64), label: 'Writing helper' }
    expect(creativeInputReferences([extension])).toEqual([extension])
  })
  it('retains blank canvases alongside same-title native works', () => {
    const objects = ['board','photo-a','photo-b'].map((id,i)=>({kind:'object',objectKind:i?'photocraft':'task',label:'初稿',revision:i,id}))
    expect(creativeInputReferences(objects)).toEqual(objects)
  })
  it('rejects malformed identities, revisions and capabilities rather than inventing an available reference', () => {
    for (const value of [null, {}, [{ kind: 'object', id: '' }], [{ kind: 'runtime', id: 'raw' }], [{ kind: 'object', id: 'a', revision: 0 }], [{ kind: 'object', id: 'a', placementRevision: 1.5 }], [{ kind: 'object', id: 'a', inputSupport: 'trusted' }], [{ kind: 'extension', id: 'a', version: 5 }]]) expect(() => creativeInputReferences(value)).toThrow()
    expect(creativeInputReferences([{ kind: 'object', id: 'unavailable', inputSupport: 'unsupported', reasonEn: 'Permission revoked' }])).toEqual([{ kind: 'object', id: 'unavailable', inputSupport: 'unsupported', reasonEn: 'Permission revoked' }])
  })
})
