import { ipcMain } from 'electron'
import { GOOGLE_GROUNDED_IMAGE_CHANNELS as channels, type GoogleGroundedImageApi } from '../../shared/ipc/googleGroundedImages'
import type { GoogleGroundedImageService } from './GoogleGroundedImageService'
export function registerGoogleGroundedImageIpc(service:GoogleGroundedImageService,listModels:GoogleGroundedImageApi['listGoogleGroundedImageModels']):void{
 const owners=new Set<number>()
 const parse=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid transient preview request.')
  const row=value as Record<string,unknown>
  if(Object.keys(row).length!==keys.length||keys.some(key=>!Object.hasOwn(row,key))||keys.includes('confirmed')&&row.confirmed!==true)throw Error('Invalid transient preview request.')
  for(const key of keys.filter(key=>key!=='confirmed'))if(typeof row[key]!=='string'||String(row[key]).length>(key==='prompt'?10000:4096))throw Error('Invalid transient preview request.')
  return row
 }
 ipcMain.handle(channels.models,()=>listModels())
 ipcMain.handle(channels.prepare,(event,input:unknown)=>{
  const row=parse(input,['modelConfigId']),owner=event.sender.id
  if(!owners.has(owner)){owners.add(owner);event.sender.once('destroyed',()=>{owners.delete(owner);service.releaseOwner(owner)})}
  return service.prepare(owner,row.modelConfigId as string)
 })
 ipcMain.handle(channels.generate,(event,input:unknown)=>service.generate(event.sender.id,parse(input,['contextId','requestId','prompt','aspectRatio','search','confirmed']) as Parameters<GoogleGroundedImageApi['generateGoogleGroundedImage']>[0]))
 ipcMain.handle(channels.displayed,(event,input:unknown)=>service.acknowledge(event.sender.id,parse(input,['resultId']).resultId as string))
 ipcMain.handle(channels.save,(event,input:unknown)=>{const row=parse(input,['resultId','confirmed']);return service.save(event.sender.id,row.resultId as string,true)})
 ipcMain.handle(channels.release,(event,input:unknown)=>service.release(event.sender.id,parse(input,['contextId']).contextId as string))
 ipcMain.handle(channels.open,(event,input:unknown)=>{const row=parse(input,['resultId','url']);return service.open(event.sender.id,row.resultId as string,row.url as string)})
}
