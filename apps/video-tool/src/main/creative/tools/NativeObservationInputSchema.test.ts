import { describe, expect, it, vi } from 'vitest'
import { validateNativeDomainSchema } from './CreativeDomainToolContract'
import { NativeMediaObservation, nativeObservationInputSchema, validateNativeObservationInput, type NativeMediaObservationRequest } from './NativeMediaObservation'

const expectedContentHash = 'a'.repeat(64)
const originals = [
  { source: { kind: 'generation_run', id: 'run', revision: 7 }, artifactId: 'artifact', expectedContentHash },
  { source: { kind: 'image_task', id: 'image-task', parentId: 'chat' }, artifactId: 'artifact', expectedContentHash },
  { source: { kind: 'library_entry', id: 'entry', parentId: 'placement', revision: 5 }, expectedEntryRevision: 5, expectedPlacementRevision: 3, expectedContentHash },
  { source: { kind: 'director_export', id: 'export', parentId: 'scene', revision: 5 }, expectedContentHash },
  { source: { kind: 'animation_render', id: 'render', parentId: 'animation', revision: 3 }, expectedContentHash },
] as const

describe('native_observe full public conditional input schema', () => {
  it('declares the object root required by actual MCP client SDK tool schemas', () => {
    expect(nativeObservationInputSchema).toMatchObject({ type: 'object', additionalProperties: false, required: ['source', 'expectedContentHash', 'method'], oneOf: expect.any(Array) })
  })
  it.each(originals)('accepts each exact original reader identity through both schema and validator: $source.kind', input => {
    const request = { ...input, method: 'original' }
    expect(() => validateNativeDomainSchema(nativeObservationInputSchema, request)).not.toThrow()
    expect(() => validateNativeObservationInput(request)).not.toThrow()
  })
  it.each([originals[0], { source: { kind: 'video_task', id: 'video-task', parentId: 'chat' }, expectedContentHash }, ...originals.slice(2)])('accepts bounded frame sampling only with its complete source fields: $source.kind', input => {
    const request = { ...input, method: 'video_frames', frameTimesSeconds: [0, 1.25, 2, 3] }
    expect(() => validateNativeDomainSchema(nativeObservationInputSchema, request)).not.toThrow()
    expect(() => validateNativeObservationInput(request)).not.toThrow()
  })
  it.each([
    [{ source: { kind: 'generation_run', id: 'run' }, artifactId: 'artifact', expectedContentHash, method: 'original' }, '$.source.revision'],
    [{ source: { kind: 'image_task', id: 'task' }, artifactId: 'artifact', expectedContentHash, method: 'original' }, '$.source.parentId'],
    [{ source: { kind: 'generation_run', id: 'run', revision: 2 }, expectedContentHash, method: 'original' }, '$.artifactId'],
    [{ source: { kind: 'library_entry', id: 'entry', parentId: 'placement' }, expectedContentHash, expectedPlacementRevision: 0, method: 'original' }, '$.expectedEntryRevision'],
    [{ source: { kind: 'library_entry', id: 'entry', parentId: 'placement' }, expectedContentHash, expectedEntryRevision: 0, method: 'original' }, '$.expectedPlacementRevision'],
    [{ source: { kind: 'video_task', id: 'video', parentId: 'chat' }, expectedContentHash, method: 'original' }, '$.method'],
    [{ ...originals[1], method: 'video_frames', frameTimesSeconds: [0] }, '$.method'],
    [{ ...originals[0], method: 'video_frames' }, '$.frameTimesSeconds'],
    [{ ...originals[0], method: 'video_frames', frameTimesSeconds: [0, 0] }, '$.frameTimesSeconds'],
    [{ ...originals[0], method: 'video_frames', frameTimesSeconds: [0, 1, 2, 3, 4] }, '$.frameTimesSeconds'],
    [{ ...originals[0], method: 'original', frameTimesSeconds: [0] }, '$.frameTimesSeconds'],
    [{ ...originals[0], method: 'original', expectedEntryRevision: 0 }, '$.expectedEntryRevision'],
    [{ ...originals[2], method: 'original', artifactId: 'unverified-ignored-output' }, '$.artifactId'],
    [{ source: { kind: 'director_export', id: 'export', revision: 5 }, expectedContentHash, method: 'original' }, '$.source.parentId'],
    [{ source: { kind: 'animation_render', id: 'render', parentId: 'animation' }, expectedContentHash, method: 'original' }, '$.source.revision'],
    [{ source: { kind: 'director_export', id: 'export', parentId: 'scene', revision: 0 }, expectedContentHash, method: 'original' }, '$.source.revision'],
    [{ source: { kind: 'animation_render', id: 'render', parentId: 'animation', revision: 0 }, expectedContentHash, method: 'original' }, '$.source.revision'],
    [{ ...originals[3], method: 'original', artifactId: 'unverified-output' }, '$.artifactId'],
    [{ ...originals[4], method: 'original', expectedEntryRevision: 0 }, '$.expectedEntryRevision'],
  ])('rejects the conditional field at %s before authorization or original I/O', async (request, expectedPath) => {
    expect(() => validateNativeDomainSchema(nativeObservationInputSchema, request)).toThrow()
    expect(() => validateNativeObservationInput(request)).toThrow(String(expectedPath))
    const authorize = vi.fn(), readOriginal = vi.fn()
    await expect(new NativeMediaObservation({ authorize, readOriginal }).observe({ ...request, scope: { projectId: 'project', sessionId: 'session', operationId: 'read' } } as unknown as NativeMediaObservationRequest)).rejects.toMatchObject({ diagnostics: [{ path: expectedPath, effect: 'none' }] })
    expect(authorize).not.toHaveBeenCalled(); expect(readOriginal).not.toHaveBeenCalled()
  })
  it('excludes Main-injected scope from public model arguments', () => {
    const request = { ...originals[0], method: 'original', scope: { projectId: 'untrusted' } }
    expect(() => validateNativeDomainSchema(nativeObservationInputSchema, request)).toThrow()
    expect(() => validateNativeObservationInput(request)).toThrow('$.scope')
  })
})
