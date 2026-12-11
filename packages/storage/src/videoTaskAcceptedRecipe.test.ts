import { describe, expect, it } from 'vitest'
import { sanitizeTask } from './videoToolDataSanitizers'

const task = () => ({
  id: 'historical-task', provider: 'volcengine', model: 'retired-model', status: 'succeeded',
  createdAt: '2026-10-04T00:00:00Z', updatedAt: '2026-10-04T00:00:00Z',
  localFilePath: 'C:\\controlled\\original.mp4',
  acceptedRecipe: { version: 1, inputSnapshot: { prompt: 'Full prompt', references: [
    { source: { kind: 'asset', assetId: 'original-local-ref' }, mediaKind: 'image', role: 'first_frame', order: 0, contentHash: 'a'.repeat(64) },
  ] }, configurationSnapshot: { modelConfigId: 'removed-model', generationMode: 'first_frame', duration: -1, generateAudio: false, seed: 0 } },
})
describe('video task accepted recipe persistence sanitation', () => {
  it('retains the detached historical identity/hash and does not fill absent fields on repeated reads', () => {
    const original = task(), first = sanitizeTask(original)!
    expect(first.acceptedRecipe).toEqual(original.acceptedRecipe)
    expect(sanitizeTask(JSON.parse(JSON.stringify(first)))).toEqual(first)
    expect(first.acceptedRecipe!.configurationSnapshot).not.toHaveProperty('watermark')
    expect(first.acceptedRecipe).not.toBe(original.acceptedRecipe)
  })
  it.each([
    { version: 2, inputSnapshot: {}, configurationSnapshot: {} },
    { ...task().acceptedRecipe, apiKey: 'private' },
    { ...task().acceptedRecipe, inputSnapshot: { references: [{ source: { kind: 'asset', assetId: 'input' }, mediaKind: 'audio', role: 'first_frame', order: 0 }] } },
  ])('drops only invalid recipe metadata, not the valid historical output', acceptedRecipe => {
    const parsed = sanitizeTask({ ...task(), acceptedRecipe })!
    expect(parsed).not.toHaveProperty('acceptedRecipe')
    expect(parsed).toMatchObject({ status: 'succeeded', localFilePath: 'C:\\controlled\\original.mp4' })
  })
  it('keeps a legacy task without recipe read-only-compatible without inventing an empty recipe', () => {
    const { acceptedRecipe: _recipe, ...legacy } = task()
    expect(sanitizeTask(legacy)).toEqual(legacy)
  })
})
