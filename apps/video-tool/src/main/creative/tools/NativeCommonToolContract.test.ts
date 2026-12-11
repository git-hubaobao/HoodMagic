import { describe, expect, it } from 'vitest'
import { STORYBOARD_REFERENCE_ROLES } from '../../../shared/workbench/storyboardContracts'
import { validateNativeCommonToolInput } from './NativeCommonToolContract'

describe('common native operation discriminants', () => {
  it('separates bounded choice questions from free text decisions before admission', () => {
    const choices = [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }]
    expect(() => validateNativeCommonToolInput('request_decision', { question: 'Choose', choices })).not.toThrow()
    expect(() => validateNativeCommonToolInput('request_decision', { question: 'Describe', choices: [], answerType: 'text', maxLength: 2000 })).not.toThrow()
    for (const args of [{ question: 'Choose', choices: [] }, { question: 'Describe', choices, answerType: 'text' }, { question: 'Choose', choices, maxLength: 2000 }, { question: '  ', choices }]) {
      expect(() => validateNativeCommonToolInput('request_decision', args)).toThrow()
    }
  })
  it('publishes actual storyboard reference roles and rejects mixed adoption destinations', () => {
    const target = { kind: 'storyboard', target: { bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' }, expectedValueRevision: 2 }
    for (const role of STORYBOARD_REFERENCE_ROLES) expect(() => validateNativeCommonToolInput('animation_adopt', { animationId: 'animation', renderId: 'render', target: { ...target, role } })).not.toThrow()
    expect(() => validateNativeCommonToolInput('animation_adopt', { animationId: 'animation', renderId: 'render', target: { ...target, role: 'reference' } })).toThrow()
    expect(() => validateNativeCommonToolInput('animation_adopt', { animationId: 'animation', renderId: 'render', target: { kind: 'chat', workspaceItemId: 'chat', expectedGraphRevision: 2 } })).toThrow()
  })
})
