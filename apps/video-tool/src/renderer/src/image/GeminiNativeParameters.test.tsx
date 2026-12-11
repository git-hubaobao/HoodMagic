import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { buildImageSizeSelections, geminiImageModelContract, imageAdvancedOptionKeys } from '@hoodmagic/image-core'
import { sanitizeWorkflowImageAdvancedOptions } from '@hoodmagic/video-core'
import { ImageAdvancedOptionsControls } from '../components/generation/ImageAdvancedOptionsControls'
import { getImageAspectRatioOptions, inferImageParameterSelection, resolveImageSizeForSelection } from './imageGenerationParameters'

describe('Gemini native renderer projection',()=>{
 it.each(['gemini-3.1-flash-image','gemini-3.1-flash-lite-image','gemini-3-pro-image'] as const)('uses only Main-admitted ratios for %s',model=>{
  const contract=geminiImageModelContract(model,'interactions')!
  const selections=buildImageSizeSelections(contract)
  const ratios=getImageAspectRatioOptions({},selections)
  expect(getImageAspectRatioOptions()).toHaveLength(9)
  expect(ratios).toHaveLength(contract.ratios.length+1)
  for(const ratio of contract.ratios){
   expect(ratios.some(option=>option.value===ratio)).toBe(true)
   const size=resolveImageSizeForSelection({ratio,resolution:'1k',supportedSizes:contract.supportedSizes,sizeSelections:selections})
   expect(size).toBe(contract.sizesByRatio['1k']?.[ratio])
   expect(inferImageParameterSelection(size,selections)).toEqual({ratio,resolution:'1k'})
  }
  expect(!!resolveImageSizeForSelection({ratio:'1:8',resolution:'1k',supportedSizes:contract.supportedSizes,sizeSelections:selections})).toBe(model==='gemini-3.1-flash-image')
  if(model==='gemini-3.1-flash-lite-image')expect(resolveImageSizeForSelection({ratio:'1:1',resolution:'2k',supportedSizes:contract.supportedSizes,sizeSelections:selections})).toBe('')
 })
 it.each([true,false])('shows explicit default/minimal/high without changing a draft or fetching (Chinese=%s)',chinese=>{
  const onChange=vi.fn(), fields=imageAdvancedOptionKeys('google.gemini-interactions','gemini-3.1-flash-image',true)
  const value=sanitizeWorkflowImageAdvancedOptions({thinkingLevel:'high'})
  const markup=renderToStaticMarkup(createElement(ImageAdvancedOptionsControls,{fields,value,onChange,chinese}))
  expect(markup).toContain(chinese?'思考强度':'Thinking effort')
  expect(markup).toContain(chinese?'最少':'Minimal')
  expect(markup).toContain(chinese?'默认':'Default')
  expect(markup).not.toContain(chinese?'关闭':'Off')
  expect(onChange).not.toHaveBeenCalled()
 })
 it('retains an incompatible thinking value visibly after switching to Pro',()=>{
  const markup=renderToStaticMarkup(createElement(ImageAdvancedOptionsControls,{fields:imageAdvancedOptionKeys('google.gemini-interactions','gemini-3-pro-image',false),value:{thinkingLevel:'high'},onChange:vi.fn(),chinese:false}))
  expect(markup).toContain('Clear unsupported options')
  expect(markup).not.toContain('Thinking effort')
 })
})
