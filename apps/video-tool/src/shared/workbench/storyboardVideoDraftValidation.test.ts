import { describe, expect, it } from 'vitest'
import { parseStoryboardDraft } from './storyboardValidation'

const empty = { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] }
const videoBooleanKeys = ['generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'] as const

describe('Storyboard video draft persistence contract', () => {
  it('retains explicit false and zero in an editable draft before a model is selected', () => {
    const draft = { ...empty, prompt: 'Video direction kept separately from the cell value', mode: 'text_only', parameters: { seed: 0, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } }
    expect(parseStoryboardDraft(draft)).toEqual(draft)
    expect(parseStoryboardDraft(draft).modelConfigId).toBeUndefined()
  })
  it.each(videoBooleanKeys)('requires a boolean for %s and keeps inheritance distinct from false', (key) => {
    for (const value of [true, false]) {
      const draft = { ...empty, parameters: { [key]: value } }
      expect(parseStoryboardDraft(draft)).toEqual(draft)
    }
    expect(Object.hasOwn(parseStoryboardDraft(empty).parameters, key)).toBe(false)
    for (const value of [null, 0, 1, 'false', 'true', {}, []]) {
      expect(() => parseStoryboardDraft({ ...empty, parameters: { [key]: value } })).toThrow()
    }
  })
  it('keeps unsupported execution fields and supplier payloads outside the saved scalar draft', () => {
    for (const parameters of [{ primarySource: 'asset://native' }, { provider: 'moyu' }, { providerResources: [] }, { seed: Number.NaN }]) {
      expect(() => parseStoryboardDraft({ ...empty, parameters })).toThrow()
    }
  })
})
