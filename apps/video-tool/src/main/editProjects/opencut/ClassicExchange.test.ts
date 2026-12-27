import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { EditProject } from '../../../shared/ipc/editProjects'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from '../../workbench/projects/ProjectContainerWriter'
import { exchangeClassicEdit } from './ClassicExchange'
import { classicMediaProof } from './OpenCutClassicAdapter'

const bytes = Buffer.from('synthetic original')
const sha256 = classicMediaProof('video',bytes).sha256
const id = sha256 + '.mp4'
const source = { assetId:id, contentHash:sha256, nodeId:'edit-asset-'+createHash('sha256').update(id).digest('hex'), durationMs:1600 }
const date = '2026-12-15T00:00:00.000Z'
const input = { editProjectId:'edit', expectedRevision:2, action:'export' }
const synthetic: EditProject = { id:'edit',revision:2,name:'Synthetic', canUndo:true,canRedo:false,createdAt:date,updatedAt:date,
  assets:[{id,source,name:'used.mp4',kind:'video',hasAudio:false}, {id:'unused',source,name:'unrelated.mp4',kind:'video',hasAudio:false}],
  sequence:{id:'edit',revision:2,version:2,settings:{ width:320,height:180,frameRate:{numerator:25,denominator:1} },
    tracks:[{id:'picture',kind:'video',clips:[{id:'clip',source,startMs:0,inMs:0,outMs:1600,muted:false}]}] } }

async function fixture() {
  const root = resolve('../../tmp/f-opencut')
  await mkdir(root,{recursive:true})
  const dir = await mkdtemp(join(root,'exchange-'))
  const host=join(dir,'host'), staging=join(host,'stage'), path=join(dir,'exchange.hoodclassic'), filePath=join(host,'original.mp4')
  await mkdir(host); await writeFile(filePath,bytes)
  const choose = vi.fn(async (): Promise<string|undefined> =>path)
  const service = {get:vi.fn(async()=>synthetic)}
  const assets = {resolveOriginal:vi.fn(async()=>({filePath,url:'never-sent'}))}
  const deps = {host,staging,service,assets,choose,authorize:vi.fn()}
  return {deps,path,filePath,dir}
}

it('accepts picker destinations only, rejects stale scopes and does not publish after revocation', async()=>{
  const {deps, path} = await fixture()
  await expect(exchangeClassicEdit({...input,path},deps)).rejects.toThrow('request')
  await expect(exchangeClassicEdit({...input,expectedRevision:3},deps)).rejects.toThrow('stale_project')
  expect(deps.choose).not.toHaveBeenCalled()
  deps.choose.mockResolvedValueOnce(undefined)
  expect(await exchangeClassicEdit(input,deps)).toEqual({status:'cancelled'})
  deps.choose.mockResolvedValueOnce(join(deps.host,'denied.hoodclassic'))
  await expect(exchangeClassicEdit(input,deps)).rejects.toThrow('location')
  deps.choose.mockImplementationOnce(async()=>{deps.authorize.mockImplementation(()=>{throw new Error('revoked')}); return path})
  await expect(exchangeClassicEdit(input,deps)).rejects.toThrow('revoked')
  await expect(readFile(path)).rejects.toMatchObject({code:'ENOENT'})
})

it('preserves existing exports and rejects changes to native originals or the editing revision',async()=>{
  const {deps,path,filePath}=await fixture()
  expect(await exchangeClassicEdit(input,deps)).toMatchObject({status:'exported',mediaCount:1})
  expect(deps.assets.resolveOriginal).toHaveBeenCalledTimes(1)
  const first=await readFile(path)
  await expect(exchangeClassicEdit(input,deps)).rejects.toThrow()
  expect(await readFile(path)).toEqual(first)
  deps.choose.mockImplementationOnce(async()=>{deps.service.get.mockResolvedValueOnce({...synthetic,revision:3}); return path})
  await expect(exchangeClassicEdit({...input,action:'inspect'},deps)).rejects.toThrow('stale_project')
  await writeFile(filePath,'changed')
  await expect(exchangeClassicEdit({...input,action:'inspect'},deps)).rejects.toThrow('original_missing_or_changed')
})

it.each(['binary','extra','scene','manifest'])('rejects a tampered %s before returning any command and cleans staging',async mode=>{
  const {deps,path,dir}=await fixture()
  await exchangeClassicEdit(input,deps)
  const stage=await stageProjectContainer(path,deps.staging)
  const destination=join(dir,'tampered.hoodclassic')
  try {
    const changed=(path:string):ProjectWriteEntry=>{
      const bad=Buffer.from('{}')
      return {path,source:{kind:'bytes',bytes:bad},sha256:classicMediaProof(path,bad).sha256,sizeBytes:bad.length}
    }
    const entries:ProjectWriteEntry[]=[...stage.files.values()].map(({path,filePath,sizeBytes,sha256})=>{
      if(path===mode+'.json'||mode==='binary'&&path.startsWith('media/'))return changed(path)
      return {path,source:{kind:'file',filePath},sizeBytes,sha256}
    })
    if(mode==='extra')entries.push(changed('unused.json'))
    await writeProjectContainer({destination,entries,format:'zip',createOnly:true,protectedDataDirectory:deps.host})
  } finally {await stage.dispose()}
  deps.choose.mockResolvedValueOnce(destination)
  await expect(exchangeClassicEdit({...input,action:'inspect'},deps)).rejects.toThrow()
  expect(await readdir(deps.staging)).toEqual([])
})
