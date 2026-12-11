import { createHash } from 'node:crypto'
import {readFile,realpath,stat} from 'node:fs/promises'
import {relative,isAbsolute,sep} from 'node:path'
import type {AssetItem} from '@hoodmagic/video-core'
import {createManagedVideoInlineImage} from './MainVideoInlineImage'
import {inspectVideoInputFile} from '../assets/VideoInputMediaFacts'
export const createManagedVideoInlineMedia=async(root:string,asset:Pick<AssetItem,'assetType'|'localFilePath'|'mimeType'|'contentHash'|'sizeBytes'|'width'|'height'>,expectedIdentity:string,signal?:AbortSignal):Promise<string|undefined>=>{
 if(asset.assetType==='Image')return createManagedVideoInlineImage(root,asset,expectedIdentity,signal)
 if(asset.assetType!=='Video'||!asset.localFilePath||asset.mimeType!=='video/mp4'||expectedIdentity!=='sha256:'+asset.contentHash||!asset.sizeBytes||asset.sizeBytes>128*1024*1024||signal?.aborted)return undefined
 try{
  const [owned,file]=await Promise.all([realpath(root),realpath(asset.localFilePath)]),child=relative(owned,file)
  if(!child||child==='..'||child.startsWith('..'+sep)||isAbsolute(child))return undefined
  const info=await stat(file);if(!info.isFile()||info.size!==asset.sizeBytes)return undefined
  const facts=await inspectVideoInputFile(file,'Video');if(facts.mimeType!=='video/mp4'||!facts.durationSeconds)return undefined
  const bytes=await readFile(file)
  if(signal?.aborted||bytes.length!==info.size||createHash('sha256').update(bytes).digest('hex')!==asset.contentHash)return undefined
  return 'data:video/mp4;base64,'+bytes.toString('base64')
 }catch{return undefined}
}
