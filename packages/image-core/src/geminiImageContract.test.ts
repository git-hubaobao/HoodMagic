import { describe, expect, it } from 'vitest'
import { GEMINI_GENERATE_CONTENT_MODELS, GEMINI_INTERACTIONS_MODELS, geminiImageModelContract } from './geminiImageContract'
import { buildImageSizeSelections, IMAGE_2_PROVIDER_SIZES, resolveImage2ProviderSize } from './imageSize'
import { imageAdvancedOptionKeys, sanitizeImageAdvancedOptions } from './imageAdvancedOptions'
import { sanitizeImageParameterEvidence, sanitizeImageParameterSelection } from './imageParameterEvidence'

const contracts = [
  ...GEMINI_GENERATE_CONTENT_MODELS.map(model => ({ model, protocol: 'generateContent' as const })),
  ...GEMINI_INTERACTIONS_MODELS.map(model => ({ model, protocol: 'interactions' as const })),
]
describe('exact native Gemini image intent', () => {
  it.each(contracts)('$protocol $model exposes only reviewed ratio/tier combinations', ({ model, protocol }) => {
    const contract = geminiImageModelContract(model, protocol)!
    expect(contract.ratios).toHaveLength(model === 'gemini-3.1-flash-image' ? 14 : 10)
    expect(contract.ratios).toContain('4:5')
    expect(contract.ratios).toContain('5:4')
    for (const tier of contract.tiers) for (const ratio of contract.ratios) {
      const resolved = resolveImage2ProviderSize({ ...contract, aspectRatio: ratio, resolutionTier: tier })
      expect(resolved).toMatchObject({ ok: true, value: { aspectRatio: ratio, resolutionTier: tier, providerSize: contract.sizesByRatio[tier]?.[ratio] } })
      expect(buildImageSizeSelections(contract).find(value => value.aspectRatio === ratio && value.resolutionTier === tier)?.available).toBe(true)
      expect(sanitizeImageParameterSelection({ aspectRatio: ratio, resolutionTier: tier })).toEqual({ aspectRatio: ratio, resolutionTier: tier })
    }
    for (const ratio of ['1:4','1:8','4:1','8:1'] as const) {
      expect(resolveImage2ProviderSize({ ...contract, aspectRatio: ratio, resolutionTier: '1k' }).ok).toBe(model === 'gemini-3.1-flash-image')
    }
  })
  it('preserves exact Flash mappings and the documented 512px 21:9 discrepancy as intent only', () => {
    const contract = geminiImageModelContract('gemini-3.1-flash-image','generateContent')!
    expect(contract.sizesByRatio['512px']).toMatchObject({ '1:8':'192x1536','1:4':'256x1024','4:5':'464x576','5:4':'576x464','21:9':'792x336' })
    expect(contract.sizesByRatio['4k']).toMatchObject({ '1:8':'1536x12288','8:1':'12288x1536','1:4':'2048x8192','4:1':'8192x2048','4:5':'3712x4608','5:4':'4608x3712' })
  })
  it('does not expand Lite tiers/references, Pro thinking, or fixed OpenAI size contracts', () => {
    const lite = geminiImageModelContract('gemini-3.1-flash-lite-image','interactions')!
    expect(lite.tiers).toEqual(['1k'])
    expect(lite.maxReferenceImages).toBe(14)
    expect(geminiImageModelContract('gemini-2.5-flash-image','generateContent')!.maxReferenceImages).toBe(3)
    expect(Object.keys(IMAGE_2_PROVIDER_SIZES['2k'])).toHaveLength(8)
    for (const aspectRatio of ['1:4','1:8','4:1','4:5','5:4','8:1'])
      expect(resolveImage2ProviderSize({ aspectRatio, resolutionTier:'2k' }).ok).toBe(false)
    expect(geminiImageModelContract('gemini-3-pro-image','interactions')!.thinkingLevels).toEqual([])
    expect(geminiImageModelContract('gemini-3.1-flash-lite-image','generateContent')).toBeUndefined()
  })
  it.each(['minimal','high'] as const)('admits only explicit native thinking %s and preserves safe evidence', thinkingLevel => {
    expect(sanitizeImageAdvancedOptions({ thinkingLevel })).toEqual({ thinkingLevel })
    for (const hasReferences of [false,true]) {
      expect(imageAdvancedOptionKeys('google.gemini-images','gemini-3.1-flash-image',hasReferences)).toContain('thinkingLevel')
      expect(imageAdvancedOptionKeys('google.gemini-interactions','gemini-3.1-flash-lite-image',hasReferences)).toContain('thinkingLevel')
    }
    expect(imageAdvancedOptionKeys('google.gemini-images','gemini-3-pro-image-preview',false)).not.toContain('thinkingLevel')
    expect(imageAdvancedOptionKeys('moyu.images','gemini-3.1-flash-image',false)).not.toContain('thinkingLevel')
    const evidence = sanitizeImageParameterEvidence({version:1,stage:'request',intent:{aspectRatio:'1:8'},frozen:{},sent:{nativeThinkingLevel:thinkingLevel,nativeImageConfig:{aspectRatio:'1:8',imageSize:'4K'},private:'do not retain'},outputs:[]})
    expect(evidence?.sent).toEqual({nativeThinkingLevel:thinkingLevel,nativeImageConfig:{aspectRatio:'1:8',imageSize:'4K'}})
    expect(() => sanitizeImageAdvancedOptions({thinkingLevel:'medium'})).toThrow()
  })
})
