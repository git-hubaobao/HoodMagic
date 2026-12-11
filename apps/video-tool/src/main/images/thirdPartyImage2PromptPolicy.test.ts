import type { ResolvedImageProviderRequest } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'
import { compileThirdPartyImage2Prompt, freezeThirdPartyImage2PromptPolicy } from './thirdPartyImage2PromptPolicy'

const binding = {
  providerDefinitionId: 'third-party-compatible',
  adapterId: 'openai.images',
  upstreamModel: 'gpt-image-2',
  contractVersion: 1,
  mediaKind: 'image',
} as const
const request = (overrides: Partial<ResolvedImageProviderRequest> = {}): ResolvedImageProviderRequest => ({
  providerProfileId: 'profile',
  modelConfigId: 'model',
  upstreamModel: 'gpt-image-2',
  configurationFingerprint: 'test',
  prompt: 'A landscape poster with a cat.  ',
  size: '1536x2048',
  quality: 'auto',
  outputFormat: 'png',
  count: 1,
  origin: { kind: 'chat', workspaceItemId: 'chat' },
  parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
  ...overrides,
})
const withoutSelection = (size: string): ResolvedImageProviderRequest => {
  const input = request({ size })
  delete input.parameterSelection
  return input
}

describe('Main-only third-party image-2 prompt policy', () => {
  it.each(['3:4', '4:3', '16:9', '1:1'] as const)(
    'freezes the explicit %s selection without changing user text',
    (aspectRatio) => {
      const input = request({ parameterSelection: { aspectRatio, resolutionTier: '2k' } })
      const policy = freezeThirdPartyImage2PromptPolicy(binding, input)
      expect(Object.isFrozen(policy)).toBe(true)
      expect(policy).toMatchObject({ id: 'third-party-image2-visual-v2', aspectRatio, operation: 'generation' })
      const prompt = compileThirdPartyImage2Prompt(input.prompt, policy)
      expect(prompt.startsWith(input.prompt)).toBe(true)
      expect(prompt).toContain(`strict ${aspectRatio} ratio`)
      expect(prompt.match(/Aspect ratio constraint:/g)).toHaveLength(1)
      expect(compileThirdPartyImage2Prompt(input.prompt, policy)).toBe(prompt)
      expect(input.prompt).toBe('A landscape poster with a cat.  ')
    },
  )

  it.each([
    { ...binding, providerDefinitionId: 'openai-compatible' },
    { ...binding, providerDefinitionId: undefined },
    { ...binding, providerDefinitionId: 'custom' },
    { ...binding, upstreamModel: 'gpt-image-2.5-flare' },
    { ...binding, upstreamModel: 'gpt-image-2-preview' },
    { ...binding, upstreamModel: 'doubao-seedream-5-0-260128', adapterId: 'volcengine.ark-images' },
    { ...binding, upstreamModel: 'wan3.0-video', adapterId: 'bailian.wan' },
    { ...binding, adapterId: 'google.gemini-images' },
    { ...binding, contractVersion: 2 },
    { ...binding, mediaKind: 'video' },
  ])('preserves the original prompt for unqualified identity or contract %#', (identity) => {
    const input = request()
    const policy = freezeThirdPartyImage2PromptPolicy(identity, input)
    expect(policy.id).toBe('original-prompt')
    expect(compileThirdPartyImage2Prompt(input.prompt, policy)).toBe(input.prompt)
  })

  it('keeps missing provider identity diagnosable without inferring official or third-party identity', () => {
    expect(
      freezeThirdPartyImage2PromptPolicy({ ...binding, providerDefinitionId: undefined }, request()),
    ).toMatchObject({ reason: 'provider-identity-unknown' })
  })

  it.each([
    request({ parameterSelection: { aspectRatio: 'smart', resolutionTier: '2k' } }),
    withoutSelection('auto'),
    withoutSelection(''),
  ])('does not invent a ratio for smart or absent targets %#', (input) => {
    const prompt = compileThirdPartyImage2Prompt(input.prompt, freezeThirdPartyImage2PromptPolicy(binding, input))
    expect(prompt).not.toContain('Aspect ratio constraint:')
    expect(prompt).not.toContain('Target canvas dimensions:')
    expect(prompt).toContain('Image quality: auto')
  })

  it('reduces explicit custom pixels when no semantic selection exists', () => {
    expect(freezeThirdPartyImage2PromptPolicy(binding, withoutSelection('1200x1600'))).toMatchObject({
      aspectRatio: '3:4',
    })
  })

  it('uses the effective masked canvas instead of an unrelated generation selection', () => {
    for (const [size, ratio] of [
      ['1024x1024', '1:1'],
      ['2048x1536', '4:3'],
      ['1312x1199', '1312:1199'],
    ] as const) {
      const input = request({ editMode: 'masked_edit', editSizeOverride: size })
      const policy = freezeThirdPartyImage2PromptPolicy(binding, input)
      expect(policy).toMatchObject({ operation: 'masked_edit', aspectRatio: ratio })
      expect(compileThirdPartyImage2Prompt(input.prompt, policy)).not.toContain('strict 3:4 ratio')
    }
    const input = request({ editMode: 'masked_edit' })
    const prompt = compileThirdPartyImage2Prompt(input.prompt, freezeThirdPartyImage2PromptPolicy(binding, input))
    expect(prompt).not.toContain('Aspect ratio constraint:')
    expect(prompt).not.toContain('Target canvas dimensions:')
    expect(prompt).not.toContain('Requested resolution tier:')
  })

  it('freezes each operation and ratio independently for switching and retries', () => {
    const input = request({ editMode: 'reference' })
    const portrait = freezeThirdPartyImage2PromptPolicy(binding, input)
    input.parameterSelection = { aspectRatio: '4:3', resolutionTier: '2k' }
    const landscape = freezeThirdPartyImage2PromptPolicy(binding, input)
    const retried = compileThirdPartyImage2Prompt(input.prompt, portrait)
    expect(retried).toContain('strict 3:4 ratio')
    const copied = compileThirdPartyImage2Prompt(input.prompt, landscape)
    expect(copied).toContain('strict 4:3 ratio')
    expect(copied).not.toContain('strict 3:4 ratio')
    expect(portrait.operation).toBe('reference')
  })

  it.each(['gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'])(
    'compiles all selected visual parameters for exact %s without mutating its snapshot',
    (model) => {
      for (const quality of ['auto', 'low', 'medium', 'high'] as const) {
        const input = request({
          upstreamModel: model,
          quality,
          parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
        })
        const before = JSON.stringify(input)
        const policy = freezeThirdPartyImage2PromptPolicy({ ...binding, upstreamModel: model }, input)
        const compiled = compileThirdPartyImage2Prompt(input.prompt, policy)
        expect(compiled).toContain('strict 3:4 ratio')
        expect(compiled).toContain('Requested resolution tier: 2K.')
        expect(compiled).toContain('Target canvas dimensions: 1536x2048 pixels.')
        expect(compiled).toContain(`Image quality: ${quality}`)
        expect(compiled.match(/Visual generation constraints:/gu)).toHaveLength(1)
        expect(compileThirdPartyImage2Prompt(input.prompt, policy)).toBe(compiled)
        expect(JSON.stringify(input)).toBe(before)
      }
    },
  )

  it('freezes smart resolution and quality without forcing a catalog fallback ratio or size', () => {
    const input = request({
      size: '1920x1920',
      quality: 'high',
      parameterSelection: { aspectRatio: 'smart', resolutionTier: '2k' },
    })
    const policy = freezeThirdPartyImage2PromptPolicy(binding, input)
    input.quality = 'low'
    input.parameterSelection = { aspectRatio: '16:9', resolutionTier: '4k' }
    const compiled = compileThirdPartyImage2Prompt(input.prompt, policy)
    expect(compiled).toContain('Requested resolution tier: 2K.')
    expect(compiled).toContain('Image quality: high.')
    expect(compiled).not.toContain('1920x1920')
    expect(compiled).not.toContain('16:9')
    expect(compiled).not.toContain('4K')
  })

  it('ignores request-side identity and policy fields instead of allowing an official override', () => {
    const input = Object.assign(request(), {
      providerDefinitionId: 'third-party-compatible',
      image2PromptPolicy: { id: 'third-party-image2-ratio-v1', aspectRatio: '3:4' },
    })
    const policy = freezeThirdPartyImage2PromptPolicy({ ...binding, providerDefinitionId: 'openai-compatible' }, input)
    expect(compileThirdPartyImage2Prompt(input.prompt, policy)).toBe(input.prompt)
  })

  it('keeps simultaneous official and third-party compilations independent', async () => {
    const results = await Promise.all(
      ['openai-compatible', 'third-party-compatible', undefined].map(async (providerDefinitionId) => {
        const input = request()
        const policy = freezeThirdPartyImage2PromptPolicy({ ...binding, providerDefinitionId }, input)
        await Promise.resolve()
        return compileThirdPartyImage2Prompt(input.prompt, policy)
      }),
    )
    expect(results[0]).toBe(request().prompt)
    expect(results[1]).toContain('strict 3:4 ratio')
    expect(results[2]).toBe(request().prompt)
  })
})
