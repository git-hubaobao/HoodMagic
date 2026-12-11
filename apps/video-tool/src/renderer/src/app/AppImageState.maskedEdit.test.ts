import { describe, expect, it } from 'vitest'
import { type RuntimeImageProfile, runtimeImageTaskSupportsMaskedEdit } from './AppImageState'

const profile = (maskedEdit: boolean): RuntimeImageProfile => ({
  id: 'model-openai',
  name: 'User connection',
  enabled: true,
  models: [
    {
      id: 'model-openai',
      label: 'Image model',
      capabilities: { textToImage: true, referenceImage: true, maskedEdit },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['high'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 1,
    },
  ],
})

describe('runtime image task masked edit capability', () => {
  it('uses the opaque model identity when history carries a provider identity or a redacted empty field', () => {
    expect(
      runtimeImageTaskSupportsMaskedEdit([profile(true)], {
        providerProfileId: 'original-provider',
        modelConfigId: 'model-openai',
      }),
    ).toBe(true)
    expect(
      runtimeImageTaskSupportsMaskedEdit([profile(true)], { providerProfileId: '', modelConfigId: 'model-openai' }),
    ).toBe(true)
  })
  it('keeps unsupported and removed models gated without selecting a different model', () => {
    expect(
      runtimeImageTaskSupportsMaskedEdit([profile(false)], {
        providerProfileId: 'model-openai',
        modelConfigId: 'model-openai',
      }),
    ).toBe(false)
    expect(
      runtimeImageTaskSupportsMaskedEdit([profile(true)], {
        providerProfileId: 'model-openai',
        modelConfigId: 'removed-model',
      }),
    ).toBe(false)
    expect(
      runtimeImageTaskSupportsMaskedEdit([], { providerProfileId: 'model-openai', modelConfigId: 'model-openai' }),
    ).toBe(false)
  })
})
