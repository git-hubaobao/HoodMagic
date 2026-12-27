import { createPrimaryWorkflow, type WorkflowNode } from '@hoodmagic/video-core'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasSelectionTarget, CreativeCanvasSelectionReference } from '../../shared/creative/assistant'
import { createCreativeInputContext } from './CreativeInputContext'
import { assertCreativeCanvasNodeData } from './tools/CreativeCanvasToolContract'
import { projectNativeChatCanvasResult, validateNativeChatCanvasResult } from './tools/NativeChatCanvasResultSchemas'
import { selectedBindings } from './PluginProjection'
import { resolveCreativeCanvasSelection } from './CreativeCanvasSelectionReference'

function fixture() {
  const projectId = 'P', sessionId = 'S', workItemId = 'canvas', owner = 'owner'
  const workflow = createPrimaryWorkflow(owner)
  const text = '前😀后\r\n结束'
  const node = { id:'some-node', type:'text_generation', data:{documentText:text}, position:{x:0,y:0} } as WorkflowNode
  let graph = { ...workflow, nodes:[node] }
  const d = {
    library: undefined as Parameters<typeof resolveCreativeCanvasSelection>[0]['library'],
    workflows:{ getWorkflow:vi.fn(async()=>graph) },
    projects:{
      requireProject:vi.fn(async()=>({value:{lifecycle:'active'}})),
      session:vi.fn(async()=>({projectId,value:{lifecycle:'active'}})),
      assertTask:vi.fn(async()=>{}),
      canvasWorkflowOwnerId:vi.fn(async()=>owner),
    },
  }
  const reference = (target:CanvasSelectionTarget):CreativeCanvasSelectionReference => ({
    kind:'canvas_selection',schemaVersion:1,id:'',projectId,sessionId,workItemId,
    workflowId:workflow.id,nodeId:node.id,sourceGraphRevision:workflow.revision,target,
  })
  const call = (candidate: CreativeCanvasSelectionReference, unissued = false) =>
    resolveCreativeCanvasSelection(d as unknown as Parameters<typeof resolveCreativeCanvasSelection>[0],projectId,sessionId,candidate,unissued)
  const fieldHash=createHash('sha256').update(text,'utf8').digest('hex')
  return {d,reference,call,fieldHash,setNode:(value:WorkflowNode)=>{graph={...graph,nodes:[value]}},setRevision:(revision:number)=>{graph={...graph,revision}}}
}

describe('exact saved Canvas selection references',()=>{
  it('signs distinct native node, port and UTF-16 range identities; exposes only selected bytes',async()=>{
    const f=fixture()
    const node=await f.call(f.reference({type:'node'}),true)
    const port=await f.call(f.reference({type:'port',direction:'source',handle:'text'}),true)
    const text=await f.call(f.reference({type:'text_range',field:'documentText',fieldHash:f.fieldHash,start:1,end:3}),true)
    expect(new Set([node.reference.id,port.reference.id,text.reference.id]).size).toBe(3)
    expect(text.text).toBe('😀')
    expect(node.text).toBeUndefined()
    expect(await f.call(text.reference)).toEqual(text)
    f.setRevision(text.reference.sourceGraphRevision+1)
    await expect(f.call(text.reference)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
  })

  it('derives PhotoEditor identity from the saved node and rechecks its link and revision', async () => {
    const f=fixture()
    const node:WorkflowNode={ id:'some-node', type:'photocraft_source', position:{x:0,y:0}, data:{documentId:'linked-id',sourceRevision:2,label:'label-is-not-an-id'} }
    f.setNode(node)
    const graph=await f.d.workflows.getWorkflow()
    const projected = projectNativeChatCanvasResult('canvas_read',graph)
    validateNativeChatCanvasResult('canvas_read',projected)
    expect(projected).toMatchObject({ nodes:[node] })
    expect(()=>assertCreativeCanvasNodeData([{type:'add_nodes',nodes:[node]}])).toThrow()
    expect(selectedBindings(graph,[])).toEqual([])
    expect(selectedBindings(graph,[node.id])).toEqual([{kind:'photocraft',nodeId:node.id,id:'linked-id',sourceRevision:2}])
    const {reference}=await f.call(f.reference({type:'node'}),true)
    const get=vi.fn(async()=>({id:'linked-id',revision:3}))
    const list=vi.fn(async()=>[{value:{objectKind:'photocraft',objectId:'linked-id'}}])
    const context=createCreativeInputContext({...f.d,projects:{...f.d.projects,list},photoEditor:{assertProject:vi.fn(),get}} as unknown as Parameters<typeof createCreativeInputContext>[0])
    const prepare=()=>context.prepare('P',[{...reference,label:'spoofed'}])
    expect(await prepare()).toContain('photoId "linked-id", saved revision 3')
    expect(get).toHaveBeenCalledWith('linked-id')
    list.mockResolvedValueOnce([])
    await expect(prepare()).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    get.mockResolvedValueOnce({id:'linked-id',revision:1})
    await expect(prepare()).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
  })

  it('issues only an exact timed reference for a verified local original, never an observation',async()=>{
    const f=fixture(), dir=await mkdtemp(join(tmpdir(),'hoodmagic-selection-range-'))
    try{
      const root=join(dir,'local-assets')
      await mkdir(root)
      const path=join(root,'sound.wav')
      const sampleRate=8000, dataSize=sampleRate*2*2, bytes=Buffer.alloc(44+dataSize)
      bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16)
      bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(sampleRate,24);bytes.writeUInt32LE(sampleRate*2,28)
      bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(dataSize,40)
      await writeFile(path,bytes)
      const sourceHash=createHash('sha256').update(bytes).digest('hex')
      const assetUrl='hoodmagic-media://artifact/sound-1'
      const asset={id:'sound-1',assetUrl,assetType:'Audio',contentHash:sourceHash,status:'Active',libraryKind:'local',sourceType:'local_file',localFilePath:path,sizeBytes:bytes.length}
      const readData=vi.fn(async()=>({assetCache:{items:[asset]}}))
      f.d.library={dependencies:{readData,dataDirectory:dir}} as unknown as NonNullable<typeof f.d.library>
      f.setNode({id:'some-node',type:'audio_asset',position:{x:0,y:0},data:{name:'Synthetic audio',assetId:asset.id,assetUrl,status:'Active',namespace:'hoodmagic'}})
      const range={type:'media_range',mediaKind:'audio',startMs:500,endMs:1600,sourceHash} as const
      const issued=await f.call(f.reference(range),true)
      expect(issued).toMatchObject({reference:{label:'Synthetic audio',inputSupport:'tool_reference',target:range}})
      expect(issued.text).toBeUndefined()
      expect(await f.call(issued.reference)).toEqual(issued)
      const reject={detail:{code:'input_reference_changed'}}
      await expect(f.call(f.reference({...range,endMs:2100}),true)).rejects.toMatchObject(reject)
      await expect(f.call(f.reference({...range,sourceHash:'a'.repeat(64)}),true)).rejects.toMatchObject(reject)
      await expect(f.call(f.reference({...range,startMs:1600}),true)).rejects.toMatchObject(reject)
      await writeFile(path,Buffer.from(bytes).fill(1,44))
      await expect(f.call(issued.reference)).rejects.toMatchObject(reject)
    }finally{await rm(dir,{recursive:true,force:true})}
  })

  it('rejects forged ids, split surrogate pairs, mismatched native ports and revoked project scope',async()=>{
    const f=fixture()
    const candidate=f.reference({type:'node'})
    for (const invalid of [
      {...candidate,id:'forged'},
      f.reference({type:'text_range',field:'documentText',fieldHash:f.fieldHash,start:2,end:3}),
      f.reference({type:'port',direction:'source',handle:'image'}),
      {...candidate,projectId:'Other'},
    ]) await expect(f.call(invalid,true)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    await expect(f.call(candidate)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
    f.d.projects.assertTask.mockRejectedValueOnce(new Error('permission denied'))
    await expect(f.call(candidate,true)).rejects.toMatchObject({detail:{code:'input_reference_changed'}})
  })
})
