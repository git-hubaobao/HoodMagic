import { expect, it } from 'vitest'
import { sanitizeChatComposerDraft } from './chatComposerDraft'
it.each(['1:4','1:8','4:1','4:5','5:4','8:1'])('preserves %s and native effort through Chat draft reload', aspectRatio => {
 const draft={videoPrompt:'',imagePrompt:'A cup',videoReferences:[],image:{modelConfigId:'model',providerProfileId:'provider',size:'1536x12288',aspectRatio,resolutionTier:'4k',explicitPixels:false,quality:'auto',outputFormat:'png',count:1,references:[],advancedOptions:{thinkingLevel:'high'}}}
 const saved=sanitizeChatComposerDraft(draft)
 expect(saved?.image).toMatchObject({aspectRatio,advancedOptions:{thinkingLevel:'high'}})
 expect(sanitizeChatComposerDraft(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
 expect(sanitizeChatComposerDraft({...draft,image:{...draft.image,advancedOptions:{thinkingLevel:'medium'}}})).toBeUndefined()
})
