import type { ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'
import type { RuntimeImageModel } from '../../app/AppImageState'
import { createImageGenerationActions } from './imageGenerationActions'
import { reconcileImageSizing } from './useImageComposerState'

const model: RuntimeImageModel = {
  id: 'stable-id',
  label: 'Image',
  capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
  supportedSizes: ['1024x1024', '1920x1920', '2160x2160'],
  supportedQualities: ['auto', 'high'],
  supportedFormats: ['png'],
  maxOutputCount: 10,
  maxReferenceImages: 16,
  defaultSize2k: '1920x1920',
  defaultSize4k: '2160x2160',
  sizeSelections: [
    { aspectRatio: '1:1', resolutionTier: '2k', size: '1920x1920', available: true, experimental: false },
    { aspectRatio: '1:1', resolutionTier: '4k', size: '2160x2160', available: true, experimental: true },
  ],
}
describe('editable image intent reconciliation', () => {
  it.each([true, false])(
    'refills a historical task without rebinding unsupported pixels or intent (explicit intent=%s)',
    async (explicit) => {
      const setImageSizing = vi.fn()
      const setImageAdvancedOptions = vi.fn()
      const setImageModelConfigId = vi.fn()
      const actions = createImageGenerationActions({
        api:{getImageTaskRecipe:vi.fn(async()=>({references:[],unavailableReferenceCount:0}))},
        imagePrompt:'',imageReferences:[],imageDraftRevisionRef:{current:0},imageComposerActionController:{replaceReferences:vi.fn(async()=>{})},
        effectiveImageProfiles: [{ id: 'profile', models: [model] }],
        preserveInvalidImageSelectionRef: { current: false },
        imagePromptRef: { current: null },
        setMediaKind: vi.fn(),
        setImagePrompt: vi.fn(),
        setImageProviderProfileId: vi.fn(),
        setImageModelConfigId,
        setImageSizing,
        setImageQuality: vi.fn(),
        setImageOutputFormat: vi.fn(),
        setImageOutputCount: vi.fn(),
        setImageAdvancedOptions,
        setReferencesMustBeStagedAgain: vi.fn(),
        setImageValidationError: vi.fn(),
      } as never)
      await actions.editImageTask({
        request: {
          providerProfileId: 'profile',
          modelConfigId: 'stable-id',
          prompt: 'Saved portrait',
          size: '1344x2016',
          quality: 'high',
          outputFormat: 'png',
          count: 1,
          ...(explicit ? { parameterSelection: { aspectRatio: '2:3', resolutionTier: '2k' } } : {}),
        },
      } as ImageTask)
      expect(setImageAdvancedOptions).toHaveBeenCalledExactlyOnceWith({})
      expect(setImageModelConfigId).toHaveBeenCalledWith('stable-id')
      expect(setImageSizing).toHaveBeenCalledWith({
        size: '1344x2016',
        aspectRatio: '2:3',
        resolutionTier: '2k',
        explicitPixels: !explicit,
      })
    },
  )

  it('atomically upgrades an old square draft while preserving explicit 4K intent', () => {
    expect(
      reconcileImageSizing({ size: '3840x3840', aspectRatio: '1:1', resolutionTier: '4k' }, '1920x1920', model),
    ).toEqual({ size: '2160x2160', aspectRatio: '1:1', resolutionTier: '4k' })
  })
  it('does not replace a standard pixel selection on model capability refresh', () => {
    const current = {
      size: '1024x1024',
      aspectRatio: 'smart' as const,
      resolutionTier: '2k' as const,
      explicitPixels: true,
    }
    expect(reconcileImageSizing(current, '1024x1024', model)).toBe(current)
  })
  it('preserves an unavailable non-square intent instead of replacing it with the model default', () => {
    expect(
      reconcileImageSizing({ size: '1536x2048', aspectRatio: '3:4', resolutionTier: '2k' }, '1920x1920', model),
    ).toEqual({ size: '1536x2048', aspectRatio: '3:4', resolutionTier: '2k' })
  })
  it('preserves a legacy size when refreshed capabilities no longer list it', () => {
    const current = {
      size: '1370x1148',
      aspectRatio: 'smart' as const,
      resolutionTier: '2k' as const,
      explicitPixels: true,
    }
    expect(reconcileImageSizing(current, '1920x1920', model)).toBe(current)
  })
  it('retains explicit tier if two model presets share the same pixels', () => {
    const fixed = {
      ...model,
      supportedSizes: ['1024x1024'],
      sizeSelections: [
        {
          aspectRatio: '1:1' as const,
          resolutionTier: '4k' as const,
          size: '1024x1024',
          available: true,
          experimental: false,
          atModelLimit: true,
        },
      ],
    }
    const current = { size: '1024x1024', aspectRatio: '1:1' as const, resolutionTier: '4k' as const }
    expect(reconcileImageSizing(current, '1024x1024', fixed)).toBe(current)
  })
})


it.each(['512px','1k'] as const)('retains independent low tier %s through model capability refresh',resolutionTier=>{
  const size=resolutionTier==='512px'?'448x600':'864x1184'
  const nativeModel={...model,supportedSizes:[size],sizeSelections:[{aspectRatio:'3:4' as const,resolutionTier,size,available:true,experimental:false}]}
  const current={size,aspectRatio:'3:4' as const,resolutionTier}
  expect(reconcileImageSizing(current,size,nativeModel)).toEqual(current)
  expect(reconcileImageSizing(current,'1920x1920',model)).toEqual(current)
})
