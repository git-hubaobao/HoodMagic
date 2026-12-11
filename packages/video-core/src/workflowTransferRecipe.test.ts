import { describe, expect, it } from 'vitest'
import { completeWorkflowTransferRecipeFields, sanitizeWorkflowTransferRecipe, type WorkflowTransferRecipeState } from './workflowTransferRecipe'

const recipe: WorkflowTransferRecipeState = { version: 1, source: 'chat_result',
  missingFields: ['duration', 'generateAudio', 'prompt', 'lyrics', 'instrumental', 'parameterState.voiceId'],
  inputs: [
    { key: 'video:primary', mediaKind: 'video', role: 'primary', order: 0, state: 'missing' },
    { key: 'video:annotation', mediaKind: 'document', role: 'annotation', order: 0, state: 'missing' },
    { key: 'audio:reference:0', mediaKind: 'audio', role: 'reference_audio', order: 0, state: 'unretained' },
  ] }

describe('restored recipe explicit completion', () => {
  it('acknowledges explicitly chosen false/0/empty string, never unrelated missing fields', () => {
    const next = completeWorkflowTransferRecipeFields(recipe, { duration: 0, generateAudio: false, prompt: '' })
    expect(next?.missingFields).toEqual(['lyrics', 'instrumental', 'parameterState.voiceId'])
    expect(next?.inputs).toEqual(recipe.inputs)
    expect(recipe.missingFields).toHaveLength(6)
  })
  it('does not acknowledge an absent/null/undefined value, catalog refresh or mounting', () => {
    expect(completeWorkflowTransferRecipeFields(recipe, { duration: undefined, prompt: null, label: 'New title' })).toEqual(recipe)
    expect(completeWorkflowTransferRecipeFields(undefined, { prompt: '' })).toBeUndefined()
  })
  it('completes only edited nested content and parameters', () => {
    const next = completeWorkflowTransferRecipeFields(recipe, { audioContent: { instrumental: false }, parameterState: { values: { voiceId: 'chosen-voice' } } })
    expect(next?.missingFields).toEqual(['duration', 'generateAudio', 'prompt', 'lyrics'])
  })
  it('removes only explicit input replacement markers, including annotations bound to a replaced primary', () => {
    expect(completeWorkflowTransferRecipeFields(recipe, { primarySource: { kind: 'asset', assetId: 'new-primary' } })?.inputs.map(input => input.key)).toEqual(['audio:reference:0'])
    expect(completeWorkflowTransferRecipeFields(recipe, { audioReferenceAssets: [] })?.inputs.map(input => input.key)).toEqual(['video:primary', 'video:annotation'])
  })
  it('round-trips safe serializable markers and rejects stale retained identities under unretained state', () => {
    expect(sanitizeWorkflowTransferRecipe(JSON.parse(JSON.stringify(recipe)))).toEqual(recipe)
    const corrupted = { ...recipe, inputs: [{ ...recipe.inputs[0], contentId: 'old-content', assetId: 'old-asset' }] }
    expect(sanitizeWorkflowTransferRecipe(corrupted)).toBeUndefined()
    expect(sanitizeWorkflowTransferRecipe({ ...recipe, filePath: 'C:\\private\\file' })).toBeUndefined()
  })
})
