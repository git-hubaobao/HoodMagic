import {afterEach,describe,it,expect,vi} from 'vitest'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {getReviewedVideoModelCapabilities,type VideoTask} from '@hoodmagic/video-core'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../media/mediaConfigurationV5Service'
import type {MainCoreRuntime} from './MainCoreRuntime'
import type {MainWorkflowRuntime} from './MainWorkflowRuntime'
import type {H3RegenerationReceiptDto} from '../../shared/ipc/miniMaxRegeneration'
import {createMainH3RegenerationComposition} from './MainH3RegenerationComposition'
vi.mock('electron',()=>({ipcMain:{handle:vi.fn(),removeHandler:vi.fn()}}))
const dirs:string[]=[]
afterEach(async()=>{for(const p of dirs.splice(0))await rm(p,{recursive:true,force:true})})
const box = (name: string, payload: Buffer) => {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(payload.length + 8)
  header.write(name, 4)
  return Buffer.concat([header, payload])
}
const videoContainer = () => {
  const tkhd = Buffer.alloc(84)
  tkhd.writeUInt32BE(1024 * 65536, 76)
  tkhd.writeUInt32BE(768 * 65536, 80)
  const mdhd = Buffer.alloc(24)
  mdhd.writeUInt32BE(24000, 12)
  mdhd.writeUInt32BE(124000, 16)
  const hdlr = Buffer.alloc(20)
  hdlr.write('vide', 8)
  const stts = Buffer.alloc(16)
  stts.writeUInt32BE(1, 4)
  stts.writeUInt32BE(124, 8)
  stts.writeUInt32BE(1000, 12)
  const stsdHead = Buffer.alloc(8)
  stsdHead.writeUInt32BE(1, 4)
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000')),
    box(
      'moov',
      box(
        'trak',
        Buffer.concat([
          box('tkhd', tkhd),
          box(
            'mdia',
            Buffer.concat([
              box('mdhd', mdhd),
              box('hdlr', hdlr),
              box(
                'minf',
                box(
                  'stbl',
                  Buffer.concat([
                    box('stsd', Buffer.concat([stsdHead, box('avc1', Buffer.alloc(78))])),
                    box('stts', stts),
                  ]),
                ),
              ),
            ]),
          ),
        ]),
      ),
    ),
  ])
}

const withAudio=()=>{
 const silent=videoContainer(),handler=Buffer.alloc(20),header=Buffer.alloc(8)
 handler.write('soun',8);header.writeUInt32BE(1,4)
 const track=box('trak',box('mdia',Buffer.concat([box('hdlr',handler),box('minf',box('stbl',box('stsd',Buffer.concat([header,box('mp4a',Buffer.alloc(28))]))))])))
 const length=silent.readUInt32BE(0)
 return Buffer.concat([silent.subarray(0,length),box('moov',Buffer.concat([silent.subarray(length+8),track]))])
}
const fixture=async()=>{
 const dir=await mkdtemp(join(tmpdir(),'h3-real-composition-'));dirs.push(dir)
 const path=join(dir,'original.mp4');await writeFile(path,withAudio())
 const now=new Date(Date.now()-60000).toISOString()
 const runtime:MainOnlyResolvedProviderRuntimeBinding={modelConfigId:'model-1',providerProfileId:'profile-1',providerConnectionId:'connection-1',providerDefinitionId:'minimax',adapterId:'minimax.h3',contractVersion:1,mediaKind:'video',upstreamModel:'MiniMax-H3',endpointSchemaId:'endpoint.minimax-h3.v1',endpointConfig:{baseUrl:'https://api.minimax.io'},credentials:{apiKey:'synthetic-only'},capabilitySchemaId:'capability.minimax.h3.v1',capabilityValues:getReviewedVideoModelCapabilities('MiniMax-H3')!}
 const original:VideoTask={id:'original',conversationId:'chat-1',provider:'minimax',providerProfileId:'profile-1',providerConnectionId:'connection-1',adapterId:'minimax.h3',contractVersion:1,upstreamModel:'MiniMax-H3',modelConfigId:'model-1',providerTaskId:'remote-original',model:'MiniMax-H3',mode:'text_only',status:'succeeded',createdAt:now,updatedAt:now,localFilePath:path,acceptedRecipe:{version:1,inputSnapshot:{prompt:'Frozen original prompt',references:[]},configurationSnapshot:{provider:'minimax',model:'MiniMax-H3',modelConfigId:'model-1',resolution:'768p',ratio:'16:9',duration:5,generationMode:'text_only',generateAudio:false,minimax:{promptExpansionMode:'quality'}}}}
 const fetch=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input)
  const task={id:url.endsWith('remote-original')?'remote-original':'remote-regeneration',model:'MiniMax-H3',status:'succeeded',created_at:Math.floor(Date.now()/1000)-60,task_type:url.endsWith('remote-original')?'generation':'regeneration',modality:'video',resolution:url.endsWith('remote-original')?'768P':'2K',content:{url:'https://fixture.invalid/result.mp4'}}
  return new Response(JSON.stringify(init?.method==='POST'?{task_id:'remote-regeneration'}:{task}),{status:200,headers:{'content-type':'application/json'}})
 })
 const uploadFile=vi.fn(async()=>({publicUrl:'https://fixture.invalid/owned-source.mp4'})),adoptAcceptedTask=vi.fn(async(task:VideoTask)=>task),assertRuntimeBinding=vi.fn()
 const core={
  getVideoToolDataDir:()=>dir,getGeneratedVideoResultsDir:()=>dir,
  readVideoToolData:async()=>({tasks:[original],settings:{objectStorage:{}}}),
  getMediaConfigurationV5Service:()=>({resolveRuntimeBinding:async()=>runtime}),
  getProviderGenerationAdapterRegistry:()=>({assertRuntimeBinding}),
  getProviderHttpFetch:()=>fetch,getGenerationStorageRuntime:()=>({store:{}}),
  getVideoAuxiliaryPreparation:()=>({resolveReference:vi.fn(),prepareRun:vi.fn()}),
  objectStorageService:{uploadFile},getVideoTaskCoordinator:()=>({adoptAcceptedTask}),
 } as unknown as MainCoreRuntime
 const workflows={getGenerationRuntimeHost:()=>({queries:{getRun:vi.fn(),getArtifacts:vi.fn()}})} as unknown as MainWorkflowRuntime
 return{core,workflows,original,fetch,uploadFile,adoptAcceptedTask,service:createMainH3RegenerationComposition(core,workflows)}
}
describe('H3 production composition from owned local Chat result',()=>{
 it('inspects actual file without transmission, reconstructs frozen request and adopts a distinct normal result',async()=>{
  const f=await fixture(),source={kind:'video_task' as const,taskId:'original',conversationId:'chat-1'}
  await expect(f.service.operate({operation:'inspect',source})).resolves.toMatchObject({baseVideoEligible:true})
  expect(f.fetch).not.toHaveBeenCalled();expect(f.uploadFile).not.toHaveBeenCalled()
  const receipt=await f.service.operate({operation:'start',source,method:'base_video',watermark:false}) as H3RegenerationReceiptDto
  expect(f.uploadFile).toHaveBeenCalledOnce();expect(f.fetch).toHaveBeenCalledOnce()
  expect(JSON.parse(String(f.fetch.mock.calls[0]![1]!.body))).toMatchObject({model:'MiniMax-H3',resolution:'2K',content:[{type:'text',text:'Frozen original prompt'},{type:'video_url',video_url:{url:'https://fixture.invalid/owned-source.mp4'},role:'base_video'}]})
  await f.service.operate({operation:'refresh',receiptId:receipt.receiptId})
  expect(f.adoptAcceptedTask).toHaveBeenCalledOnce()
  const accepted=f.adoptAcceptedTask.mock.calls[0]![0]
  expect(accepted).toMatchObject({conversationId:'chat-1',model:'MiniMax-H3',mode:'text_only',status:'succeeded',acceptedRecipe:{configurationSnapshot:{resolution:'2k',minimax:{promptExpansionMode:'quality'}}}})
  expect(accepted.id).not.toBe('original');expect(accepted.request).toBeUndefined()
  expect(f.original.acceptedRecipe?.configurationSnapshot.resolution).toBe('768p')
 })
 it('source-task route never uploads original media, retains exactly one POST across reopen',async()=>{
  const f=await fixture(),source={kind:'video_task' as const,taskId:'original',conversationId:'chat-1'}
  const receipt=await f.service.operate({operation:'start',source,method:'source_task',watermark:false}) as H3RegenerationReceiptDto
  expect(f.uploadFile).not.toHaveBeenCalled()
  const reopened=createMainH3RegenerationComposition(f.core,f.workflows)
  await reopened.operate({operation:'start',source,method:'base_video',watermark:false})
  await reopened.operate({operation:'refresh',receiptId:receipt.receiptId})
  expect(f.fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
  expect(f.uploadFile).not.toHaveBeenCalled()
 })
})
