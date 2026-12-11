import { sanitizeStoryboardOverrides } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { CreativeDomainInputError, creativeDomainToolFields, validateCreativeDomainToolInput } from './CreativeDomainToolContract'

describe('published Storyboard native input boundaries', () => {
  it('preserves every native override field, scalar type and optional empty override', () => {
    const values = [{}, {
      configuration: { modelConfigId: 'video-model', mode: 'reference', aspectRatio: '16:9', resolution: '720p', durationSeconds: 5, generateAudio: false, seed: null },
      disabledParameters: ['seed'],
      prompt: { mode: 'append', text: 'Move slowly', contextEdit: { sourceText: 'Original context', text: 'Human edited context' } },
    }]
    for (const overrides of values) {
      expect(sanitizeStoryboardOverrides(overrides)).toEqual(overrides)
      expect(() => validateCreativeDomainToolInput('storyboard_compile_shot', { overrides })).not.toThrow()
    }
    expect(creativeDomainToolFields.storyboard_compile_shot!.overrides).toHaveProperty('additionalProperties', false)
  })

  it('rejects unsupported override fields and malformed nested prompts before native invocation', () => {
    for (const [overrides, expectedPath] of [
      [{ configuration: { arbitraryProvider: 'untrusted' } }, '$.overrides.configuration.arbitraryProvider'],
      [{ configuration: { modelConfigId: 'm'.repeat(501) } }, '$.overrides.configuration.modelConfigId'],
      [{ disabledParameters: ['seed', 'seed'] }, '$.overrides.disabledParameters'],
      [{ prompt: { mode: 'append', text: '', contextEdit: { sourceText: '', text: 9 } } }, '$.overrides.prompt.contextEdit.text'],
    ] as const) {
      try { validateCreativeDomainToolInput('storyboard_compile_shot', { overrides }); expect.fail('Malformed native input was accepted.') }
      catch (error) { expect(error).toBeInstanceOf(CreativeDomainInputError); expect(error).toMatchObject({ path: expectedPath, effect: 'none', recovery: 'after_correction' }) }
    }
  })

  it('uses each native selection bound and rejects duplicate/nonidentity list items', () => {
    expect(() => validateCreativeDomainToolInput('storyboard_add_canvas', { rowIds: ['row-A'] })).not.toThrow()
    expect(() => validateCreativeDomainToolInput('storyboard_excel_export', { rowIds: ['row-A'], columnOrder: [] })).not.toThrow()
    for (const [name, input, path] of [
      ['storyboard_add_canvas', { rowIds: [] }, '$.rowIds'],
      ['storyboard_add_canvas', { rowIds: Array.from({ length: 501 }, (_, i) => `row-${i}`) }, '$.rowIds'],
      ['storyboard_add_canvas', { rowIds: ['row-A', 'row-A'] }, '$.rowIds'],
      ['storyboard_excel_export', { rowIds: [7] }, '$.rowIds[0]'],
      ['storyboard_excel_export', { columnOrder: ['column-A', 'column-A'] }, '$.columnOrder'],
    ] as const) {
      expect(() => validateCreativeDomainToolInput(name, input)).toThrow(path)
    }
  })
})
