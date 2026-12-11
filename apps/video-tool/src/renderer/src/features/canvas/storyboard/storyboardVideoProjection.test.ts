import { describe, expect, it } from 'vitest'
import type { WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { StoryboardShotPreview } from '../../../../../shared/workbench/storyboardContracts'
import { projectStoryboardVideoNode, storyboardVideoControlPatch } from './storyboardVideoProjection'

const node: WorkflowVideoGenerationNode = { id:'video',type:'video_generation',position:{x:0,y:0},data:{label:'Video',prompt:'Dormant local prompt',modelConfigId:'target-model',generationMode:'text_only',ratio:'16:9',resolution:'720p',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false,storyboardInput:{overrides:{configuration:{modelConfigId:'hidden-old-model',mode:'first_frame'}},localDraft:{label:'Local',prompt:'Original local',ratio:'16:9',resolution:'720p',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false}}} }
const preview: StoryboardShotPreview = {bookId:'book',rowId:'row',state:'ready',prompt:'Description\n\nCamera movement\n\nSound description',segments:[],configuration:{modelConfigId:'hidden-old-model',mode:'reference',aspectRatio:'9:16',resolution:'1080p',durationSeconds:12,generateAudio:true,seed:0},references:[],diagnostics:[],contextToken:'token',semanticHash:'hash'}
describe('ordinary video composer storyboard host projection',()=>{
  it('projects the complete prompt/parameters onto the same real video node and uses its selected model',()=>{
    const projected=projectStoryboardVideoNode(node,preview)
    expect(projected.id).toBe(node.id)
    expect(projected.type).toBe('video_generation')
    expect(projected.data).toMatchObject({prompt:preview.prompt,generationMode:'reference',modelConfigId:'target-model',ratio:'9:16',resolution:'1080p',duration:12,generateAudio:true,seed:0})
    expect(node.data.prompt).toBe('Dormant local prompt')
    expect(projected.data.storyboardInput?.localDraft).toEqual(node.data.storyboardInput?.localDraft)
  })
  it('stores every ordinary parameter control as an explicit target override and preserves local recovery',()=>{
    const patch=storyboardVideoControlPatch(node,{prompt:'Typed 中文',ratio:'4:3',resolution:'480p',duration:8,generateAudio:false,seed:0,modelConfigId:'new-model',watermark:true,returnLastFrame:true,enableWebSearch:true})
    expect(patch).toMatchObject({generationMode:'reference',modelConfigId:'new-model',watermark:true,returnLastFrame:true,enableWebSearch:true,storyboardInput:{overrides:{prompt:{mode:'replace',text:'Typed 中文'},configuration:{aspectRatio:'4:3',resolution:'480p',durationSeconds:8,generateAudio:false,seed:0}}}})
    expect(patch.storyboardInput?.overrides.configuration).not.toHaveProperty('mode')
    expect(patch.storyboardInput?.overrides.configuration).not.toHaveProperty('modelConfigId')
    expect(patch.storyboardInput?.localDraft).toEqual(node.data.storyboardInput?.localDraft)
    expect(projectStoryboardVideoNode({...node,data:{...node.data,...patch}},preview).data.prompt).toBe('Typed 中文')
  })
  it('does not show a dormant local prompt before source preview arrives or select a hidden legacy model',()=>{
    const {modelConfigId:_model,...data}=node.data
    expect(projectStoryboardVideoNode({...node,data}).data).toMatchObject({prompt:'',generationMode:'reference'})
    expect(projectStoryboardVideoNode({...node,data}).data.modelConfigId).toBeUndefined()
  })
  it('preserves a retained recipe operation and explicit imported model rebind',()=>{
    const retained={...node,data:{...node.data,storyboardInput:{...node.data.storyboardInput!,retainedSnapshotId:'snapshot',overrides:{configuration:{modelConfigId:'local-rebind'}}}}}
    const projected=projectStoryboardVideoNode(retained,{...preview,configuration:{...preview.configuration,mode:'first_frame'}})
    expect(projected.data.generationMode).toBe('first_frame')
    expect(projected.data.modelConfigId).toBe('local-rebind')
  })
})
