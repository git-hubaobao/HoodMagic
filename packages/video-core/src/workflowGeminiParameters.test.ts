import { expect, it } from 'vitest'
import { sanitizeWorkflowImageAdvancedOptions } from './workflowImageAdvancedOptions'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'
it.each(['1:4','1:8','4:1','4:5','5:4','8:1'])('preserves Canvas %s and explicit native effort through reload', aspectRatio => {
 const node={id:'native-image',type:'image_generation',position:{x:0,y:0},data:{label:'Image',labelMode:'custom',providerProfileId:'profile',modelConfigId:'model',size:'1536x12288',aspectRatio,resolutionTier:'4k',quality:'auto',outputFormat:'png',count:1,advancedOptions:{thinkingLevel:'high'}}}
 const saved=sanitizeWorkflowNodeValue(node)
 expect(saved).toMatchObject({node:{data:{aspectRatio,advancedOptions:{thinkingLevel:'high'}}}})
 if(!('node' in saved)) throw new Error('Image node rejected')
 expect(sanitizeWorkflowNodeValue(JSON.parse(JSON.stringify(saved.node)))).toEqual(saved)
})
it('keeps the workflow ABI standalone and rejects unsupported efforts',()=>{
 expect(sanitizeWorkflowImageAdvancedOptions({thinkingLevel:'minimal'})).toEqual({thinkingLevel:'minimal'})
 expect(()=>sanitizeWorkflowImageAdvancedOptions({thinkingLevel:'low'})).toThrow()
 expect(()=>sanitizeWorkflowImageAdvancedOptions({thinkingLevel:true})).toThrow()
})
