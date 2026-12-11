import { describe, expect, it } from 'vitest'
import { AnimationError } from '../../shared/animation/model'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { authoritativeCasProof, markAuthoritativeCasRefusal } from '../persistence/AuthoritativeCasRefusal'
import { serializeGenerationStorageError, deserializeGenerationStorageError } from '../features/generation/sqlite/SqliteGenerationWorkerProtocol'
import { CreativeConflictError } from './CreativeStore'
import { atLocalCasBoundary, localCasRejection } from './CreativeLocalCasRejection'
import { KnownToolRejectionError } from './CreativeToolRejection'

describe('Main-only authoritative CAS provenance', () => {
  for (const [source, error] of [
    ['animation', new AnimationError('animation_revision_conflict', 'Re-read animation.')],
    ['chat_text', new WorkbenchInputError('chat_text_revision_conflict', 'Re-read text.')],
    ['creative', new CreativeConflictError('revision_conflict', 'Re-read document.')],
  ] as const) it(`carries only explicit ${source} CAS provenance through the owned worker protocol`, async () => {
    expect(authoritativeCasProof(error)).toBeUndefined()
    const marked = markAuthoritativeCasRefusal(error, source), serialized = serializeGenerationStorageError(marked)
    expect(serialized.localCasRefusal).toEqual({ source, code: error.code })
    const restored = deserializeGenerationStorageError(serialized)
    expect(authoritativeCasProof(restored)).toEqual({ source, code: error.code })
    await expect(atLocalCasBoundary(source, async () => { throw restored })).rejects.toMatchObject({ code: error.code, outcome: 'not_executed' })
  })

  it('does not trust arbitrary domain errors, copied marker fields or remote tool text', () => {
    const errors = [new AnimationError('animation_revision_conflict', 'Not proof'), new WorkbenchInputError('chat_text_revision_conflict', 'Not proof'), Object.assign(new Error('animation_revision_conflict'), { name: 'AnimationError', code: 'animation_revision_conflict', localCasRefusal: { source: 'animation', code: 'animation_revision_conflict' } }), { code: 'animation_revision_conflict', message: 'remote MCP failure', localCasRefusal: { source: 'animation', code: 'animation_revision_conflict' } }]
    for (const error of errors) {
      expect(authoritativeCasProof(error)).toBeUndefined()
      expect(localCasRejection(error, 'animation')).toBe(error)
      const serialized = serializeGenerationStorageError(error)
      expect(serialized.localCasRefusal).toBeUndefined()
      expect(localCasRejection(deserializeGenerationStorageError(serialized), 'animation')).not.toBeInstanceOf(KnownToolRejectionError)
    }
  })

  it('rejects mismatched provenance and normalizes only the matching trusted adapter', () => {
    const error = markAuthoritativeCasRefusal(new AnimationError('animation_revision_conflict', 'Re-read.'), 'animation')
    expect(localCasRejection(error, 'chat_text')).toBe(error)
    const serialized = serializeGenerationStorageError(error)
    expect(authoritativeCasProof(deserializeGenerationStorageError({ ...serialized, localCasRefusal: { source: 'animation', code: 'chat_text_revision_conflict' } }))).toBeUndefined()
    expect(() => markAuthoritativeCasRefusal(new WorkbenchInputError('operation_conflict', 'Not a CAS refusal'), 'chat_text')).toThrow('Invalid authoritative CAS refusal source')
  })
})
