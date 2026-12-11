import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { VideoToolSettings } from '@hoodmagic/storage'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { useCanvasModelOptions } from './useCanvasModelOptions'

it('keeps duplicate model connections distinguishable and forwards only the admitted watermark capability',()=>{
  const models=[true,false,undefined].map((supportsWatermark,index)=>({
    modelConfigId:`connection-${index}`,mediaKind:'video' as const,
    display:{groupLabel:`Connection ${index}`,modelLabel:'Same model'},
    readiness:'ready' as const,surfaces:{chat:'ready' as const,canvas:'ready' as const},
    capabilities:{supportedResolutions:['720p' as const],supportedRatios:['16:9' as const],durationMin:4,durationMax:12,allowSmartDuration:false,supportsAudio:false,supportsWebSearch:false,supportsLastFrame:false,supportsOmniReference:false,supportsFirstFrame:false,supportsFirstLastFrame:false,...(supportsWatermark===undefined?{}:{supportsWatermark})},
  }))
  const catalog:ProviderRuntimeCatalogPublicDto={schemaVersion:1,models,defaults:{},retiredModels:[]}
  let result:ReturnType<typeof useCanvasModelOptions>|undefined
  function Harness(){result=useCanvasModelOptions({} as VideoToolSettings,catalog);return null}
  renderToStaticMarkup(createElement(Harness))
  expect(result?.videoModelOptions.map(option=>({id:option.id,label:option.label,menuLabel:option.menuLabel,watermark:option.supportsWatermark}))).toEqual([
    {id:'connection-0',label:'Same model',menuLabel:'Connection 0 · Same model',watermark:true},
    {id:'connection-1',label:'Same model',menuLabel:'Connection 1 · Same model',watermark:false},
    {id:'connection-2',label:'Same model',menuLabel:'Connection 2 · Same model',watermark:false},
  ])
})

