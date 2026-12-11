import { describe, expect, it } from 'vitest'
import { AnimationError } from '../../shared/animation/model'
import { DirectorInputError } from '../../shared/workbench/directorValidation'
import { StoryboardInputError } from '../../shared/workbench/storyboardValidation'
import { nativeDomainPreflight } from '../persistence/NativeDomainPreflight'
import { authoritativePreflightProof, markAuthoritativePreflightRefusal } from '../persistence/AuthoritativePreflightRefusal'
import { deserializeGenerationStorageError, serializeGenerationStorageError } from '../features/generation/sqlite/SqliteGenerationWorkerProtocol'
import { atLocalCasBoundary, localCasRejection, notifyAfterLocalPublication } from './CreativeLocalCasRejection'
import { KnownToolRejectionError } from './CreativeToolRejection'

describe('owned native preflight refusal provenance', () => {
  it('restores an owned deletion guard refusal as known no-effect without trusting the same public code', async () => {
    const untrusted = new AnimationError('animation_deletion_blocked', 'Public code alone')
    expect(localCasRejection(untrusted, 'animation')).toBe(untrusted)
    expect(serializeGenerationStorageError(untrusted).localPreflightRefusal).toBeUndefined()
    const owned = markAuthoritativePreflightRefusal(new AnimationError('animation_deletion_blocked', 'Owned before-write guard'), 'animation')
    const serialized = serializeGenerationStorageError(owned)
    const restored = deserializeGenerationStorageError(serialized)
    await expect(atLocalCasBoundary('animation', async () => { throw restored })).rejects.toMatchObject({ code: 'animation_deletion_blocked', outcome: 'not_executed' })
    const copied = Object.assign(new AnimationError('animation_deletion_blocked', 'Copied remote marker'), { localPreflightRefusal: serialized.localPreflightRefusal })
    expect(localCasRejection(copied, 'animation')).toBe(copied)
    expect(serializeGenerationStorageError(copied).localPreflightRefusal).toBeUndefined()
    let publishedFailure: unknown
    try { notifyAfterLocalPublication(() => { throw restored }) } catch (error) { publishedFailure = error }
    expect(authoritativePreflightProof(publishedFailure)).toBeUndefined()
  })
  it('preserves native pure-parser provenance for each domain without trusting a copied code or wrong domain', () => {
    for(const [source,error] of [['animation',new AnimationError('animation_size_invalid','Even dimensions required')],['storyboard',new StoryboardInputError('storyboard_input_invalid','Wrong cell value')],['director',new DirectorInputError('director_object_missing','Reread native scene')]] as const){
      let caught:unknown
      try { nativeDomainPreflight(source,()=>{throw error}) } catch(failure){caught=failure}
      expect(authoritativePreflightProof(caught)).toEqual({source,code:error.code})
      const restored=deserializeGenerationStorageError(serializeGenerationStorageError(caught))
      expect(authoritativePreflightProof(restored)).toEqual({source,code:error.code})
    }
    const wrongDomain=new AnimationError('animation_size_invalid','Wrong boundary')
    expect(()=>nativeDomainPreflight('director',()=>{throw wrongDomain})).toThrow(wrongDomain)
    expect(authoritativePreflightProof(wrongDomain)).toBeUndefined()
    const transport=Object.assign(new Error('Transport payload is not native parser provenance'),{code:'director_object_missing'})
    expect(()=>nativeDomainPreflight('director',()=>{throw transport})).toThrow(transport)
    expect(authoritativePreflightProof(transport)).toBeUndefined()
  })
  it('preserves an explicitly marked native lease refusal through the worker error codec and matching store boundary', async () => {
    const error = new AnimationError('animation_manual_lease_active', 'The human editor owns the source.')
    expect(authoritativePreflightProof(error)).toBeUndefined()
    const marked = markAuthoritativePreflightRefusal(error)
    const serialized = serializeGenerationStorageError(marked)
    expect(serialized.localCasRefusal).toBeUndefined()
    expect(serialized.localPreflightRefusal).toEqual({ source: 'animation', code: 'animation_manual_lease_active' })
    const restored = deserializeGenerationStorageError(serialized)
    expect(authoritativePreflightProof(restored)).toEqual({ source: 'animation', code: 'animation_manual_lease_active' })
    expect(localCasRejection(restored, 'chat_text')).toBe(restored)
    expect(localCasRejection(restored, 'creative')).toBe(restored)
    await expect(atLocalCasBoundary('animation', async () => { throw restored })).rejects.toMatchObject({ code: 'animation_manual_lease_active', outcome: 'not_executed' })
  })
  it('preserves an owned dynamic frame diagnostic across the private worker codec without trusting copied paths', async () => {
    let caught: unknown
    try { nativeDomainPreflight('animation', () => { throw new AnimationError('animation_frame_invalid', 'Frame must be inside the current animation timeline.') }, '$.frame') }
    catch (error) { caught = error }
    const serialized = serializeGenerationStorageError(caught)
    expect(serialized.localPreflightRefusal).toEqual({ source: 'animation', code: 'animation_frame_invalid', path: '$.frame' })
    const restored = deserializeGenerationStorageError(serialized)
    await expect(atLocalCasBoundary('animation', async () => { throw restored })).rejects.toMatchObject({
      code: 'animation_frame_invalid', outcome: 'not_executed',
      diagnostics: [{ path: '$.frame', category: 'parameter', effect: 'none', recovery: 'after_correction' }],
    })
    const copied = Object.assign(new AnimationError('animation_frame_invalid', 'Untrusted same-code error'), { path: '$.frame', localPreflightRefusal: serialized.localPreflightRefusal })
    expect(localCasRejection(copied, 'animation')).toBe(copied)
    expect(serializeGenerationStorageError(copied).localPreflightRefusal).toBeUndefined()
    expect(authoritativePreflightProof(deserializeGenerationStorageError({ ...serialized, localPreflightRefusal: { ...serialized.localPreflightRefusal!, path: '$.frame\nprivate data' } }))).toBeUndefined()
  })

  it('does not trust typed same-code errors, copied proof fields, names or remote tool payloads', () => {
    const errors = [
      new AnimationError('animation_manual_lease_active', 'Public code alone'),
      Object.assign(new Error('Public code and marker'), { name: 'AnimationError', code: 'animation_manual_lease_active', localPreflightRefusal: { source: 'animation', code: 'animation_manual_lease_active' } }),
      { code: 'animation_manual_lease_active', message: 'Remote MCP payload', localPreflightRefusal: { source: 'animation', code: 'animation_manual_lease_active' } },
    ]
    for (const error of errors) {
      expect(authoritativePreflightProof(error)).toBeUndefined()
      expect(localCasRejection(error, 'animation')).toBe(error)
      const serialized = serializeGenerationStorageError(error)
      expect(serialized.localPreflightRefusal).toBeUndefined()
      expect(localCasRejection(deserializeGenerationStorageError(serialized), 'animation')).not.toBeInstanceOf(KnownToolRejectionError)
    }
  })

  it('rejects mismatched restored codes and refuses to mark unrelated errors', () => {
    const marked = markAuthoritativePreflightRefusal(new AnimationError('animation_manual_lease_active', 'Native guard'))
    const serialized = serializeGenerationStorageError(marked)
    expect(authoritativePreflightProof(deserializeGenerationStorageError({ ...serialized, code: 'animation_revision_conflict' }))).toBeUndefined()
    expect(() => markAuthoritativePreflightRefusal(new AnimationError('animation_revision_conflict', 'Use the existing CAS proof.'))).toThrow('Invalid authoritative preflight refusal code')
  })

  for (const trusted of [false, true]) it(`strips ${trusted ? 'trusted' : 'same-code'} callback refusal provenance after publication`, () => {
    const error = new AnimationError('animation_manual_lease_active', 'Notification failure after publish')
    const callbackError = trusted ? markAuthoritativePreflightRefusal(error) : error
    let caught: unknown
    try { notifyAfterLocalPublication(() => { throw callbackError }) } catch (failure) { caught = failure }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBe(callbackError)
    expect(caught).not.toBeInstanceOf(KnownToolRejectionError)
    expect(authoritativePreflightProof(caught)).toBeUndefined()
    expect(localCasRejection(caught, 'animation')).toBe(caught)
    const serialized = serializeGenerationStorageError(caught)
    expect(serialized.localPreflightRefusal).toBeUndefined()
    expect(localCasRejection(deserializeGenerationStorageError(serialized), 'animation')).not.toBeInstanceOf(KnownToolRejectionError)
  })
})
