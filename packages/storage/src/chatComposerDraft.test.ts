import { expect, it } from 'vitest'
import { sanitizeChatComposerDraft } from './chatComposerDraft'

it('round trips editable chat intent while dropping raw locations and unknown reference payloads', () => {
  const draft = {
    videoPrompt: 'Video intent',
    imagePrompt: 'Image intent',
    videoReferences: [{ assetId: 'managed-video', role: 'reference_video', path: 'private-file', url: 'private-url' }],
    image: {
      modelConfigId: 'image-model',
      providerProfileId: 'provider',
      size: '1024x1024',
      aspectRatio: '1:1',
      resolutionTier: '2k',
      explicitPixels: false,
      quality: 'high',
      outputFormat: 'png',
      count: 2,
      references: [
        {
          source: 'staged_file',
          referenceId: 'managed-image',
          name: 'Reference',
          mimeType: 'image/png',
          size: 42,
          width: 8,
          height: 8,
          expiresAt: '2099-01-01T00:00:00.000Z',
          filePath: 'private-file',
          bytes: 'raw',
        },
        { source: 'file', filePath: 'arbitrary-path' },
      ],
    },
  }
  const result = sanitizeChatComposerDraft(draft)
  expect(result?.videoReferences).toEqual([{ assetId: 'managed-video', role: 'reference_video' }])
  expect(result?.image.references).toHaveLength(1)
  expect(result?.videoPrompt).toBe('Video intent')
  expect(result?.imagePrompt).toBe('Image intent')
  expect(JSON.stringify(result)).not.toMatch(/private-file|private-url|raw|arbitrary-path/)
  expect(sanitizeChatComposerDraft({ ...draft, image: { ...draft.image, count: Infinity } })).toBeUndefined()
})

it('retains opaque video intent in Chat drafts but never accepts a raw video location', () => {
 const videoInputReceipt = '37f8e64e-0121-43d1-adef-427e912f02ed'
 const draft = { videoPrompt:'',imagePrompt:'intent',image:{modelConfigId:'model',providerProfileId:'provider',size:'1024x1024',aspectRatio:'1:1',resolutionTier:'1k',explicitPixels:false,quality:'auto',outputFormat:'png',count:1,references:[],advancedOptions:{videoInputReceipt}} }
 expect(sanitizeChatComposerDraft(JSON.parse(JSON.stringify(draft)))?.image.advancedOptions).toEqual({videoInputReceipt})
 expect(sanitizeChatComposerDraft({...draft,image:{...draft.image,advancedOptions:{videoInputReceipt:'files/raw-provider-id'}}})).toBeUndefined()
})
it.each(['xhigh','max'] as const)('round trips exact image quality %s and explicit stream draft', quality=>{
 const draft={videoPrompt:'',imagePrompt:'intent',image:{modelConfigId:'model',providerProfileId:'provider',size:'1024x1024',aspectRatio:'1:1',resolutionTier:'1k',explicitPixels:false,quality,outputFormat:'png',count:1,references:[],advancedOptions:{stream:true,partialImages:2}}}
 expect(sanitizeChatComposerDraft(draft)?.image).toMatchObject({quality,advancedOptions:{stream:true,partialImages:2}})
})
