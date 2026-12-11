import { describe, expect, it } from 'vitest'

import { classifyRetiredAudioSnapshot, rejectRetiredAudioSnapshot } from './retiredAudioSnapshot'

describe('retired audio snapshot boundary', () => {
  it.each(['openai-speech', 'hoodmagic-speech'])(
    'classifies persisted %s snapshots without producing an executable binding',
    (protocol) => {
      expect(
        classifyRetiredAudioSnapshot(
          { text: 'A historical request.' },
          { protocol, providerId: 'legacy-provider', model: 'legacy-model' },
        ),
      ).toEqual({ reasonCode: 'model_protocol_retired' })
      expect(() =>
        rejectRetiredAudioSnapshot(
          { text: 'A historical request.' },
          { protocol, providerId: 'legacy-provider', model: 'legacy-model' },
        ),
      ).toThrow('retired')
    },
  )

  it('does not classify a malformed or unknown snapshot as executable', () => {
    expect(classifyRetiredAudioSnapshot({}, {})).toBeUndefined()
    expect(() => rejectRetiredAudioSnapshot({}, {})).not.toThrow()
  })
})

it.each(['moyu.seed-audio', 'moyu.mureka'])('rejects old %s snapshot before resolving a live/default binding', async adapterId => {
  const { AudioGenerationInvocationCompiler } = await import('../../AudioGenerationInvocation')
  const { vi } = await import('vitest')
  const resolveRuntimeBinding = vi.fn()
  const compiler = new AudioGenerationInvocationCompiler({ resolveRuntimeBinding })
  const run = { id: 'old-run', mediaKind: 'audio', inputSnapshot: { adapterId }, configurationSnapshot: { adapterId } } as unknown as import('@hoodmagic/generation-core').GenerationRun
  await expect(compiler.compile(run, { recoverAcceptedTask: true })).rejects.toMatchObject({ code: 'model_protocol_retired' })
  expect(resolveRuntimeBinding).not.toHaveBeenCalled()
})
