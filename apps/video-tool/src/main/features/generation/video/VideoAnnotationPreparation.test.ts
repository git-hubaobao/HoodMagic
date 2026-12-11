import { describe, expect, it, vi } from 'vitest'
import { prepareVideoAnnotation, supportsVideoAnnotationEditing } from './VideoAnnotationPreparation'

const binding = { adapterId: 'volcengine.seedance', contractVersion: 1, upstreamModel: 'doubao-seedance-2-5-260628' }
const source = { kind: 'asset' as const, assetId: 'source' }
const reference = { id: 'doc', version: 2, sourceRevision: 'rev' }
const frame = {
  assetId: `video-annotation-${'a'.repeat(64)}`,
  contentHash: 'a'.repeat(64),
  timestamp: 1.25,
  frameId: 'frame-a',
}
describe('Main exact annotation admission', () => {
  it('resolves only currently referenced bindings and excludes retained undo images from uploads', async () => {
    const active = { ...frame, entryId: 'active' }
    const retained = {
      ...frame,
      entryId: 'retained',
      frameId: 'retained-frame',
      timestamp: 2.5,
      contentHash: 'b'.repeat(64),
      assetId: `video-annotation-${'b'.repeat(64)}`,
    }
    const bindings = [active, retained].map((item) => ({
      bindingId: `annotation-${item.entryId}`,
      entryId: item.entryId,
      frameId: item.frameId,
      sourceRevision: reference.sourceRevision,
      timestamp: item.timestamp,
    }))
    const result = await prepareVideoAnnotation(
      { primarySource: source, annotationDocument: reference, annotationPrompt: { schemaVersion: 1, bindings } },
      'edit',
      binding,
      async () => ({ frames: [active, retained] }),
      'before {{hoodmagic:material-ref:annotation-active}} after',
    )
    expect(result.frames).toEqual([{ ...active, description: '' }])
    await expect(
      prepareVideoAnnotation(
        {
          primarySource: source,
          annotationDocument: reference,
          annotationPrompt: { schemaVersion: 1, bindings: [{ ...bindings[0]!, timestamp: 2 }] },
        },
        'edit',
        binding,
        async () => ({ frames: [active] }),
        '{{hoodmagic:material-ref:annotation-active}}',
      ),
    ).rejects.toMatchObject({ code: 'video_annotation_invalid' })
  })
  it('only admits the reviewed exact adapter and model binding', () => {
    expect(supportsVideoAnnotationEditing(binding)).toBe(true)
    for (const changed of [
      { adapterId: 'hoodmagic.seedance' },
      { contractVersion: 2 },
      { upstreamModel: 'doubao-seedance-2-0-260128' },
      { upstreamModel: 'wan3.0-video' },
    ])
      expect(supportsVideoAnnotationEditing({ ...binding, ...changed })).toBe(false)
  })
  it('does not export anything for unannotated ordinary edit', async () => {
    const resolve = vi.fn()
    expect(await prepareVideoAnnotation({ primarySource: source }, 'edit', binding, resolve)).toEqual({ frames: [] })
    expect(resolve).not.toHaveBeenCalled()
  })
  it('retains multiple actual timestamps which share identical exported pixels', async () => {
    const frames = [frame, { ...frame, frameId: 'frame-b', timestamp: 2.5 }]
    expect(
      (
        await prepareVideoAnnotation(
          { primarySource: source, annotationDocument: reference },
          'edit',
          binding,
          async () => ({ frames }),
        )
      ).frames,
    ).toEqual(frames)
  })
  it('requires an annotation export asset identity to match its actual byte hash', async () => {
    await expect(
      prepareVideoAnnotation({ primarySource: source, annotationDocument: reference }, 'edit', binding, async () => ({
        frames: [{ ...frame, assetId: `video-annotation-${'b'.repeat(64)}` }],
      })),
    ).rejects.toMatchObject({ code: 'video_annotation_invalid' })
  })
  it('uses the external range and respects explicit clearing without rewriting the saved document', async () => {
    const saved = { frames: [frame], editRange: { startSeconds: 1, endSeconds: 4 } }
    const parameters = { primarySource: source, annotationDocument: reference }
    expect(
      await prepareVideoAnnotation(
        { ...parameters, editRange: { startSeconds: 2, endSeconds: 3 } },
        'edit',
        binding,
        async () => saved,
      ),
    ).toEqual({ frames: [frame], editRange: { startSeconds: 2, endSeconds: 3 } })
    expect(await prepareVideoAnnotation(parameters, 'edit', binding, async () => saved)).toEqual({ frames: [frame] })
    expect(saved.editRange).toEqual({ startSeconds: 1, endSeconds: 4 })
  })
  it.each(['unsupported', 'missing-source', 'missing-resolver', 'duplicate-frame', 'invalid-hash'])(
    'fails closed on %s',
    async (scenario) => {
      const args = {
        primarySource: source,
        annotationDocument: reference,
      }
      await expect(
        prepareVideoAnnotation(
          scenario === 'missing-source' ? { annotationDocument: reference } : args,
          scenario === 'unsupported' ? 'extend' : 'edit',
          binding,
          scenario === 'missing-resolver'
            ? undefined
            : async () => ({
                frames:
                  scenario === 'duplicate-frame'
                    ? [frame, frame]
                    : scenario === 'invalid-hash'
                      ? [{ ...frame, contentHash: 'bad' }]
                      : [frame],
                editRange: { startSeconds: 1, endSeconds: 4 },
              }),
        ),
      ).rejects.toBeDefined()
    },
  )
})
