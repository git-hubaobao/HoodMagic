import { describe, expect, it } from 'vitest'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
import { specializedVideoIssue } from './specializedVideoReadiness'
import { buildVideoGenerationRequest } from '../../views/generation/videoGenerationModel'
const policy: VideoOperationParameterPolicy = { preferredInputLibrary: 'local', specializedParameters: [], durationSource: 'user', resolutionSource: 'user', ratioSource: 'user', minimaxParameters: ['promptExpansionMode'] }
describe('MiniMax prompt expansion selection', () => {
  it.each(['disabled', 'balanced', 'quality'] as const)('accepts reviewed %s only when exposed by the exact policy', promptExpansionMode => {
    const value = { minimax: { promptExpansionMode } }
    expect(specializedVideoIssue('reference', value, policy)).toBeUndefined()
    expect(specializedVideoIssue('reference', value, { ...policy, minimaxParameters: [] })).toBe('minimax_unsupported')
  })
  it('preserves unspecified intent without manufacturing a provider default', () => {
    expect(specializedVideoIssue('reference', {}, policy)).toBeUndefined()
    expect(specializedVideoIssue('reference', { minimax: {} })).toBeUndefined()
  })
  it('rejects a malformed saved value instead of coercing it', () => {
    expect(specializedVideoIssue('reference', { minimax: { promptExpansionMode: 'invented' as 'quality' } }, policy)).toBe('minimax_invalid')
  })
  it('freezes a cloned mode into the Chat request', () => {
    const minimax = { promptExpansionMode: 'quality' as const }
    const result = buildVideoGenerationRequest({ workspaceItemId: 'chat', modelConfigId: 'h3-max', model: 'MiniMax-H3-Max', prompt: 'A tracking shot', videoGenerationMode: 'text_only', selectedMedia: [], resolution: '720p', ratio: '16:9', duration: '6', generateAudio: false, seed: '', watermark: false, returnLastFrame: false, useWebSearch: false, specializedVideoParameters: { minimax } })
    expect(result.minimax).toEqual(minimax); expect(result.minimax).not.toBe(minimax)
  })
})

describe('Video Agent exact template admission', () => {
  const agentPolicy: VideoOperationParameterPolicy = {...policy, minimaxParameters:['videoAgent'], videoAgentTemplates:[{id:'template-local-test',labelZh:'隔离模板',labelEn:'Isolated template',requiresImage:true,requiresText:true}]}
  it('requires explicit selection without changing an empty draft', () => {
    const draft = {}; expect(specializedVideoIssue('first_frame',draft,agentPolicy)).toBe('minimax_invalid'); expect(draft).toEqual({})
  })
  it('admits only a template in the exact projected directory', () => {
    expect(specializedVideoIssue('first_frame',{minimax:{videoAgent:{templateId:'template-local-test'}}},agentPolicy)).toBeUndefined()
    expect(specializedVideoIssue('first_frame',{minimax:{videoAgent:{templateId:'unknown'}}},agentPolicy)).toBe('minimax_invalid')
    expect(specializedVideoIssue('text_only',{minimax:{videoAgent:{templateId:'template-local-test'}}},{...agentPolicy,videoAgentTemplates:[]})).toBe('minimax_invalid')
  })
  it('preserves but blocks incompatible H3 expansion intent', () => {
    const value={minimax:{promptExpansionMode:'quality' as const,videoAgent:{templateId:'template-local-test'}}}
    expect(specializedVideoIssue('first_frame',value,agentPolicy)).toBe('minimax_unsupported')
    expect(value.minimax.promptExpansionMode).toBe('quality')
    expect(specializedVideoIssue('first_frame',{minimax:{videoAgent:{templateId:'template-local-test'}}},policy)).toBe('minimax_unsupported')
  })
})
