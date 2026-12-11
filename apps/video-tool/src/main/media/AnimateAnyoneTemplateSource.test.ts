import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { assertAnimateAnyoneTemplateFacts, inspectAnimateAnyoneAvi, readAnimateAnyoneTemplateSource } from './AnimateAnyoneTemplateSource'

const roots: string[] = []
afterEach(async () => {await Promise.all(roots.splice(0).map(path => rm(path,{recursive:true,force:true})))})
const chunk = (name:string, body:Buffer) => {
  const header=Buffer.alloc(8);header.write(name);header.writeUInt32LE(body.length,4)
  return Buffer.concat([header,body,...(body.length%2?[Buffer.alloc(1)]:[])])
}
const avi = (codec='H264') => {
  const sh=Buffer.alloc(56);sh.write('vids');sh.write(codec,4);sh.writeUInt32LE(1,20);sh.writeUInt32LE(30,24);sh.writeUInt32LE(150,32)
  const sf=Buffer.alloc(40);sf.writeUInt32LE(40);sf.writeInt32LE(720,4);sf.writeInt32LE(1280,8);sf.write(codec,16)
  const data=Buffer.concat([Buffer.from('AVI '),chunk('LIST',Buffer.concat([Buffer.from('hdrl'),
    chunk('LIST',Buffer.concat([Buffer.from('strl'),chunk('strh',sh),chunk('strf',sf)]))]))])
  return chunk('RIFF',data)
}
const facts = {mimeType:'video/mp4',sizeBytes:1000,width:720,height:1280,framesPerSecond:30,durationSeconds:5,codec:'avc1'}
it('enforces documented limits rather than the ordinary 15-second video reference limits',()=>{
  for(const change of [{durationSeconds:2},{durationSeconds:60},{width:200,height:600},{width:2048,height:2048},{framesPerSecond:120},{sizeBytes:200*1024*1024}])
    expect(()=>assertAnimateAnyoneTemplateFacts({...facts,...change})).not.toThrow()
  for(const change of [{durationSeconds:1.99},{durationSeconds:60.01},{width:199},{height:2049},{width:200,height:601},
    {framesPerSecond:23.99},{framesPerSecond:NaN},{sizeBytes:200*1024*1024+1},{codec:'vp09'},{mimeType:'video/webm'}])
    expect(()=>assertAnimateAnyoneTemplateFacts({...facts,...change})).toThrow('video_invalid')
})
it('reads actual AVI stream facts and rejects malformed, zero-timing and unsupported codecs',async()=>{
  expect(inspectAnimateAnyoneAvi(avi())).toMatchObject({width:720,height:1280,durationSeconds:5,framesPerSecond:30,codec:'H264'})
  expect(()=>inspectAnimateAnyoneAvi(avi().subarray(0,80))).toThrow()
  await mkdir(join(process.cwd(),'tmp'),{recursive:true})
  const root=await mkdtemp(join(process.cwd(),'tmp','animate-source-test-'));roots.push(root)
  const file=join(root,'motion.avi');await writeFile(file,avi())
  const source=await readAnimateAnyoneTemplateSource(file)
  expect(source.contentHash).toMatch(/^[a-f0-9]{64}$/u);expect(source.extension).toBe('.avi')
  await writeFile(file,avi('VP90'));await expect(readAnimateAnyoneTemplateSource(file)).rejects.toThrow('video_invalid')
  const zero=avi();zero.writeUInt32LE(0,zero.indexOf('strh')+8+20);await writeFile(file,zero)
  await expect(readAnimateAnyoneTemplateSource(file)).rejects.toThrow('video_invalid')
  const disguised=join(root,'motion.mp4');await writeFile(disguised,avi())
  await expect(readAnimateAnyoneTemplateSource(disguised)).rejects.toThrow()
})
