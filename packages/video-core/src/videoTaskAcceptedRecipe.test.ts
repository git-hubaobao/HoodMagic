import { describe, expect, it } from 'vitest'
import { sanitizeVideoTaskAcceptedRecipe } from './videoTaskAcceptedRecipe'

const recipe = () => ({
  version: 1, inputSnapshot: { prompt: '', references: [
    { source: { kind: 'asset', assetId: 'original-input' }, mediaKind: 'image', order: 0, role: 'last_frame', contentHash: 'a'.repeat(64) },
    { source: { kind: 'unresolved' }, mediaKind: 'audio', order: 1, role: 'reference_audio', name: 'unmanaged.wav' },
  ] },
  configurationSnapshot: { modelConfigId: 'retired-model', resolution: '4k', ratio: 'adaptive', generationMode: 'reference',
    duration: 0, seed: -1, generateAudio: false, watermark: false },
})
describe('Main accepted video history schema', () => {
  it('retains exact H3 expansion and 512p while rejecting unknown provider payload injection', () => {
    for(const promptExpansionMode of ['disabled','balanced','quality']){
      const source={...recipe(),configurationSnapshot:{...recipe().configurationSnapshot,resolution:'512p',minimax:{promptExpansionMode}}}
      expect(sanitizeVideoTaskAcceptedRecipe(source)).toEqual(source)
      expect(sanitizeVideoTaskAcceptedRecipe({...source,configurationSnapshot:{...source.configurationSnapshot,minimax:{promptExpansionMode,source_task_id:'remote'}}})).toBeUndefined()
    }
  })
  it('round-trips exact primitives and absence without exposing transport fields or filling defaults', () => {
    const source = recipe(), parsed = sanitizeVideoTaskAcceptedRecipe(source)!
    expect(parsed).toEqual(source)
    expect(parsed).not.toBe(source)
    expect(parsed.configurationSnapshot).not.toHaveProperty('returnLastFrame')
  })
  it.each(['url', 'filePath', 'apiKey', 'providerAttachments'])('rejects unreviewed %s fields', field => {
    const source = recipe()
    expect(sanitizeVideoTaskAcceptedRecipe({ ...source, [field]: 'private' })).toBeUndefined()
    expect(sanitizeVideoTaskAcceptedRecipe({ ...source, configurationSnapshot: { ...source.configurationSnapshot, [field]: 'private' } })).toBeUndefined()
    expect(sanitizeVideoTaskAcceptedRecipe({ ...source, inputSnapshot: { ...source.inputSnapshot, references: [{ ...source.inputSnapshot.references[0], [field]: 'private' }] } })).toBeUndefined()
  })
  it('rejects a mistyped identity, media role, duplicate order, unsafe hash and unbounded input list', () => {
    const source = recipe(), first = source.inputSnapshot.references[0]!
    for (const reference of [
      { ...first, source: { kind: 'asset', assetId: 'A', filePath: 'C:\\private' } },
      { ...first, role: 'reference_audio' },
      { ...first, source: { kind: 'video_task', taskId: 'not-an-image' } },
      { ...first, contentHash: 'untrusted' }, { ...first, order: -1 },
    ]) expect(sanitizeVideoTaskAcceptedRecipe({ ...source, inputSnapshot: { references: [reference] } })).toBeUndefined()
    expect(sanitizeVideoTaskAcceptedRecipe({ ...source, inputSnapshot: { references: [first, first] } })).toBeUndefined()
    expect(sanitizeVideoTaskAcceptedRecipe({ ...source, inputSnapshot: { references: Array.from({ length: 129 }, (_, order) => ({ ...first, order })) } })).toBeUndefined()
  })
})
