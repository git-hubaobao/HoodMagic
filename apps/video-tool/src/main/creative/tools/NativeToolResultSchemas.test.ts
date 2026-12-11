import { describe, expect, it } from 'vitest'
import { createAnimationContent } from '../../../shared/animation/model'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { creativeAnimationContentSchema, validateNativeDomainSchema } from './CreativeDomainToolContract'
import { animationNativeDefinitions } from './NativeAnimationToolRegistry'
import { additionalCreativeDomainToolSpecs } from './NativeDomainToolRegistry'
import { nativeAnimationDocumentSchema, nativeAnimationRenderSchema, nativeDirectorSceneSchema, nativeResultSchemaNames, schemaForNativeResult } from './NativeToolResultSchemas'

describe('native result schemas shared by runtime and MCP',()=>{
  it('has an explicit result schema for every added domain operation and animation action',()=>{
    for(const name of [...additionalCreativeDomainToolSpecs,...animationNativeDefinitions].map(tool=>tool.name))expect(schemaForNativeResult(name),name).toBeDefined()
    expect(new Set(nativeResultSchemaNames).size).toBe(nativeResultSchemaNames.length)
    expect(schemaForNativeResult('animation_arbitrary_script')).toBeUndefined()
  })
  it('retains editor content, frozen render snapshot and precise output required fields',()=>{
    const at='2026-11-13T00:00:00.000Z',content=createAnimationContent('Native source','title',label=>`native-${label}`)
    const doc={id:'animation-A',revision:3,content,createdAt:at,updatedAt:at}
    expect(()=>validateNativeDomainSchema(nativeAnimationDocumentSchema,doc)).not.toThrow()
    const render={id:'render-A',animationId:doc.id,sourceRevision:3,sourceHash:'hash',environment:'environment',format:'png',frame:0,snapshot:content,state:'succeeded',completedFrames:1,totalFrames:1,contentId:'managed.png',entryId:'entry-A',createdAt:at,updatedAt:at}
    expect(()=>validateNativeDomainSchema(nativeAnimationRenderSchema,render)).not.toThrow()
    const {snapshot:_snapshot,...missing}=render
    expect(()=>validateNativeDomainSchema(nativeAnimationRenderSchema,missing)).toThrow('$.snapshot')
    expect(()=>validateNativeDomainSchema(nativeAnimationRenderSchema,{...render,state:'accepted-as-complete'})).toThrow('$.state')
    expect((nativeAnimationDocumentSchema.properties as Record<string,unknown>).content).toBe(creativeAnimationContentSchema)
    let id=0;expect(()=>validateNativeDomainSchema(nativeDirectorSceneSchema,{id:'scene-A',revision:1,content:createDirectorSceneContent('Native',()=>`entity-${++id}`),createdAt:at,updatedAt:at})).not.toThrow()
  })
})
