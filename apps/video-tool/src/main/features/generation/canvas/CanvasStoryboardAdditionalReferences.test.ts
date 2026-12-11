import { createPrimaryWorkflow, createStoryboardRowEdge, type AssetItem, type WorkflowDocument, type WorkflowStoryboardSourceNode, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { expect,it,vi } from 'vitest'
import { createStoryboardAdditionalReferenceResolver } from './CanvasStoryboardAdditionalReferences'

it('uses ordinary Main asset/binding verification for extras while skipping the canonical shot edge',async()=>{
  const source:WorkflowStoryboardSourceNode={id:'story',type:'storyboard_source',position:{x:0,y:0},data:{bookId:'book',rowScope:{kind:'all'}}}
  const video:WorkflowVideoGenerationNode={id:'target',type:'video_generation',position:{x:0,y:0},data:{label:'Video',modelConfigId:'model',prompt:'local',generationMode:'reference',ratio:'16:9',resolution:'720p',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false,storyboardInput:{overrides:{}}}}
  const asset={assetId:'extra',name:'Extra audio',assetUrl:'managed://extra',status:'Active' as const,namespace:'hoodmagic' as const}
  const workflow:WorkflowDocument={...createPrimaryWorkflow('canvas'),nodes:[source,video,{id:'audio',type:'audio_asset',position:{x:0,y:0},data:asset}],edges:[createStoryboardRowEdge(source,'row','target','shot'),{id:'extra-edge',sourceNodeId:'audio',sourceHandle:'audio',targetNodeId:'target',targetHandle:'referenceAudios',order:0,binding:{mode:'asset',sourceNodeId:'audio',assetId:'extra'}}]}
  const bindings={resolve:vi.fn(async()=>({selections:{},candidates:{},artifacts:{},diagnostics:[]}))}
  const getAsset=vi.fn(async()=>({id:'extra',assetType:'Audio',status:'Active',contentHash:'c'.repeat(64),videoInputMediaFacts:{durationSeconds:3}} as AssetItem))
  const resolve=createStoryboardAdditionalReferenceResolver(bindings as never,getAsset)
  const result=await resolve(workflow,video,{providerId:'p',modelId:'model',modelConfigId:'model',outputMediaKind:'video',acceptedInputMediaKinds:['image','video','audio']})
  expect(result.references).toHaveLength(1)
  expect(result.references[0]).toMatchObject({edgeId:'extra-edge',source:{kind:'asset',assetId:'extra'},contentHash:'c'.repeat(64),mediaKind:'audio',role:'reference_audio'})
  expect(result.validation).toEqual([{role:'reference_audio',original:{mediaKind:'audio',durationMs:3000}}])
  expect(workflow.edges[0]!.binding).toMatchObject({bookId:'book',rowId:'row'})
  getAsset.mockResolvedValueOnce({id:'extra',assetType:'Audio',status:'Active',contentHash:'forged'} as AssetItem)
  await expect(resolve(workflow,video,{providerId:'p',modelId:'model',outputMediaKind:'video',acceptedInputMediaKinds:['audio']})).rejects.toMatchObject({code:'material_hash_missing'})
})


it('classifies an empty ordinary text source and merges its repaired text with the shot path', async () => {
  const video = { id:'target',type:'video_generation',position:{x:0,y:0},data:{label:'Video',modelConfigId:'model',prompt:'local',generationMode:'reference',ratio:'16:9',resolution:'720p',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false,storyboardInput:{overrides:{}}}} as WorkflowVideoGenerationNode
  const source = { id:'text',type:'prompt' as const,position:{x:0,y:0},data:{text:''} }
  const workflow = { ...createPrimaryWorkflow('canvas-text'),nodes:[video,source],edges:[{id:'text-edge',sourceNodeId:'text',sourceHandle:'text',targetNodeId:'target',targetHandle:'prompt',order:0}] } as WorkflowDocument
  const resolve = createStoryboardAdditionalReferenceResolver({resolve:async()=>({selections:{},candidates:{},artifacts:{},diagnostics:[]})} as never,vi.fn())
  await expect(resolve(workflow,video,undefined)).rejects.toMatchObject({code:'upstream_text_empty',edgeId:'text-edge'})
  source.data.text='合法额外文本'
  expect((await resolve(workflow,video,undefined)).prompts?.[0]?.text).toBe('合法额外文本')
  expect((await resolve({...workflow,edges:[]},video,undefined)).prompts).toEqual([])
})
