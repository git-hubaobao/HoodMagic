import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { imageAdvancedOptionKeys, sanitizeImageAdvancedOptions } from '@hoodmagic/image-core'
import { expect, it, vi } from 'vitest'
import { ImageAdvancedOptionsControls } from './ImageAdvancedOptionsControls'
import { sanitizeWorkflowImageAdvancedOptions } from '@hoodmagic/video-core'
it.each([true,false])('renders only capability-admitted image fields without network actions (Chinese=%s)', chinese => {
  const onChange = vi.fn()
  const fields = imageAdvancedOptionKeys('minimax.images', 'image-01-live', true)
  const markup = renderToStaticMarkup(createElement(ImageAdvancedOptionsControls, { fields, value: { watermark: false, seed: 12 }, onChange, chinese }))
  expect(markup).toContain(chinese ? '画风' : 'Style')
  expect(markup).not.toContain(chinese ? '输出压缩' : 'Output compression')
  expect(onChange).not.toHaveBeenCalled()
})
it('retains unsupported draft values visibly instead of silently changing the recipe', () => {
  const markup = renderToStaticMarkup(createElement(ImageAdvancedOptionsControls, { fields: [], value: { seed: 9 }, onChange: () => {}, chinese: false }))
  expect(markup).toContain('Clear unsupported options')
})
it('keeps image-core and standalone workflow wire ABI parsers aligned', () => {
  const values = { seed: 0, watermark: false, background: 'transparent', imageFidelity: 0.6, resultType: 'series' }
  expect(sanitizeWorkflowImageAdvancedOptions(values)).toEqual(sanitizeImageAdvancedOptions(values))
  for (const invalid of [{ apiKey: 'forbidden' }, { imageFidelity: 2 }, { background: 'invalid' }]) {
    expect(() => sanitizeWorkflowImageAdvancedOptions(invalid)).toThrow()
    expect(() => sanitizeImageAdvancedOptions(invalid)).toThrow()
  }
})

it('shows 12 maximum group outputs only when sequential mode is explicitly enabled', async () => {
  const { imageAdvancedOutputCountLimit } = await import('./ImageAdvancedOptionsControls')
  const model = { maxOutputCount: 12, advancedOptions: { generation: imageAdvancedOptionKeys('bailian.images','wan2.7-image',false) } }
  expect(imageAdvancedOutputCountLimit(model)).toBe(4)
  expect(imageAdvancedOutputCountLimit(model, { sequential: true })).toBe(12)
})

it('clones structured image options and rejects invalid boxes and non-100-percent palettes in both wire ABIs', () => {
  const valid = { boundingBoxes: [[[0,0,20,30]]], colorPalette: [{ hex: '#112233', ratio: 25 }, { hex: '#445566', ratio: 25 }, { hex: '#778899', ratio: 50 }] }
  const frozen = sanitizeImageAdvancedOptions(valid)
  expect(sanitizeWorkflowImageAdvancedOptions(valid)).toEqual(frozen)
  valid.boundingBoxes[0]![0]![2] = 999
  valid.colorPalette[0]!.hex = '#ffffff'
  expect(frozen.boundingBoxes?.[0]?.[0]?.[2]).toBe(20)
  expect(frozen.colorPalette?.[0]?.hex).toBe('#112233')
  for (const invalid of [{ boundingBoxes: [[[20,0,10,30]]] }, { colorPalette: [{ hex:'#123456', ratio:20 },{ hex:'#123456',ratio:20 },{ hex:'#123456',ratio:20 }] }]) {
    expect(() => sanitizeImageAdvancedOptions(invalid)).toThrow()
    expect(() => sanitizeWorkflowImageAdvancedOptions(invalid)).toThrow()
  }
})
it('renders structured Wan editors inside the existing parameter panel without applying by opening', () => {
  const onChange = vi.fn()
  const markup = renderToStaticMarkup(createElement(ImageAdvancedOptionsControls, { fields: imageAdvancedOptionKeys('bailian.images','wan2.7-image',true), value: {}, onChange, chinese: false }))
  expect(markup).toContain('Edit regions (original pixels)')
  expect(markup).toContain('Color palette')
  expect(markup).toContain('Apply')
  expect(onChange).not.toHaveBeenCalled()
})

it('preserves only opaque unique element receipts across both image wire ABIs',()=>{
 const elements=[{receiptId:'1fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80',alias:'subject'}]
 const frozen=sanitizeImageAdvancedOptions({elements})
 expect(sanitizeWorkflowImageAdvancedOptions({elements})).toEqual(frozen)
 elements[0]!.alias='changed';expect(frozen.elements?.[0]?.alias).toBe('subject')
 for(const invalid of [{elements:[{elementId:'829836802793406551',alias:'subject'}]},{elements:[...elements,...elements]},{elements:[{...elements[0],alias:'bad url'}]}]){
   expect(()=>sanitizeImageAdvancedOptions(invalid)).toThrow();expect(()=>sanitizeWorkflowImageAdvancedOptions(invalid)).toThrow()
 }
 expect(imageAdvancedOptionKeys('kling.images','kling-v3-omni',false)).toContain('elements')
 expect(imageAdvancedOptionKeys('moyu.images','kling-v3-omni',false)).not.toContain('elements')
})
it('renders an explicit resource picker without listing or synchronizing by opening',()=>{
 const api={listKlingElements:vi.fn(),syncKlingElements:vi.fn()} as unknown as import('../../../../shared/ipc/klingElements').KlingElementApi
 const html=renderToStaticMarkup(createElement(ImageAdvancedOptionsControls,{fields:['elements'],modelConfigId:'model',api,onChange:vi.fn()}))
 expect(html).toContain('读取本地主体');expect(api.listKlingElements).not.toHaveBeenCalled();expect(api.syncKlingElements).not.toHaveBeenCalled()
})

it('exposes explicit temporary streaming controls and the conservative OpenAI single-output contract',async()=>{
 const {imageAdvancedOutputCountLimit}=await import('./ImageAdvancedOptionsControls')
 const fields=imageAdvancedOptionKeys('openai.images','gpt-image-2',false)
 const model={maxOutputCount:10,advancedOptions:{generation:fields}}
 expect(imageAdvancedOutputCountLimit(model,{stream:true})).toBe(1)
 expect(imageAdvancedOutputCountLimit(model)).toBe(10)
 const options={stream:true,partialImages:3}
 expect(sanitizeWorkflowImageAdvancedOptions(options)).toEqual(sanitizeImageAdvancedOptions(options))
 expect(renderToStaticMarkup(createElement(ImageAdvancedOptionsControls,{fields,value:options,onChange:vi.fn(),chinese:false}))).toContain('Partial previews (0–3)')
 expect(()=>sanitizeWorkflowImageAdvancedOptions({partialImages:2})).toThrow()
})
