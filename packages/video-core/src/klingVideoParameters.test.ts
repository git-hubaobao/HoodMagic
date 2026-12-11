import { describe, expect, it } from 'vitest'
import { parseVideoOperationParameters } from './videoOperationParameters'
import { parseKlingVideoParameters } from './klingVideoParameters'
import { sanitizeVideoTaskAcceptedRecipe } from './videoTaskAcceptedRecipe'

const editSession = {receiptId:'local-receipt_1',selectionRevision:2,editMode:'swap' as const,quality:'pro' as const,negativePrompt:'No blur'}
describe('opaque Kling edit selection parameters', () => {
  it('preserves the typed selection through parser and accepted history roundtrip', () => {
    const kling = {editSession}
    expect(parseKlingVideoParameters(kling)).toEqual(kling)
    const parsed = parseVideoOperationParameters({kling})
    expect(parsed).toEqual({kling})
    expect(parsed?.kling?.editSession).not.toBe(editSession)
    const recipe = {version:1,inputSnapshot:{prompt:'Replace the cup',references:[]},configurationSnapshot:{modelConfigId:'model',generationMode:'edit',kling}}
    expect(sanitizeVideoTaskAcceptedRecipe(JSON.parse(JSON.stringify(recipe)))).toEqual(recipe)
  })
  it.each([
    {...editSession,sessionId:'remote'}, {...editSession,sourceUrl:'https://example.invalid/video'},
    {...editSession,selectionRevision:-1}, {...editSession,selectionRevision:0.5},
    {...editSession,receiptId:'https://example.invalid'}, {...editSession,receiptId:''},
    {...editSession,quality:'ultra'}, {...editSession,editMode:'edit'},
    {...editSession,negativePrompt:'x'.repeat(2501)},
  ])('rejects forged or invalid session settings before transport', value => {
    expect(parseKlingVideoParameters({editSession:value})).toBeUndefined()
    expect(parseVideoOperationParameters({kling:{editSession:value}})).toBeUndefined()
  })
  it('rejects unknown outer parameters and preserves explicit optional absence', () => {
    expect(parseKlingVideoParameters({editSession,remoteSession:'secret'})).toBeUndefined()
    const {negativePrompt:_negativePrompt,...withoutNegativePrompt} = editSession
    expect(parseKlingVideoParameters({editSession:withoutNegativePrompt})).toEqual({editSession:withoutNegativePrompt})
  })
})
