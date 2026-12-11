import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readKlingElementSource } from './KlingElementSource'
const folders:string[]=[]
afterEach(async()=>{await Promise.all(folders.splice(0).map(path=>rm(path,{recursive:true,force:true})))})
const folder=async()=>{const dir=await mkdtemp(join(tmpdir(),'kling-element-source-'));folders.push(dir);return dir}
const png=(color:string,width=300,height=300)=>sharp({create:{width,height,channels:3,background:color}}).png().toBuffer()
const box=(name:string,payload:Buffer)=>{const h=Buffer.alloc(8);h.writeUInt32BE(payload.length+8);h.write(name,4);return Buffer.concat([h,payload])}
const movie=(width=1920,height=1080,seconds=5)=>{
 const tkhd=Buffer.alloc(84);tkhd.writeUInt32BE(width*65536,76);tkhd.writeUInt32BE(height*65536,80)
 const mdhd=Buffer.alloc(24);mdhd.writeUInt32BE(24000,12);mdhd.writeUInt32BE(seconds*24000,16)
 const hdlr=Buffer.alloc(20);hdlr.write('vide',8)
 const stts=Buffer.alloc(16);stts.writeUInt32BE(1,4);stts.writeUInt32BE(seconds*24,8);stts.writeUInt32BE(1000,12)
 const head=Buffer.alloc(8);head.writeUInt32BE(1,4)
 return Buffer.concat([box('ftyp',Buffer.from('isom0000')),box('moov',box('trak',Buffer.concat([box('tkhd',tkhd),box('mdia',Buffer.concat([box('mdhd',mdhd),box('hdlr',hdlr),box('minf',box('stbl',Buffer.concat([box('stsd',Buffer.concat([head,box('avc1',Buffer.alloc(78))])),box('stts',stts)])))]))])))])
}
describe('Kling explicit source validation',()=>{
 it('fully decodes distinct frontal and extra PNG views and returns base64, not paths',async()=>{
  const dir=await folder(),a=join(dir,'a.png'),b=join(dir,'b.png'),bytes=await png('#ff0000')
  await writeFile(a,bytes);await writeFile(b,await png('#0000ff'))
  const result=await readKlingElementSource([a,b],'image_refer')
  expect(result.images).toHaveLength(2);expect(result.images?.[0]).toBe(bytes.toString('base64'));expect(JSON.stringify(result)).not.toContain(dir)
 })
 it('rejects duplicate, undersized and corrupt source files before network',async()=>{
  const dir=await folder(),a=join(dir,'a.png'),b=join(dir,'b.png')
  await writeFile(a,await png('#ff0000'));await writeFile(b,await png('#0000ff',299))
  await expect(readKlingElementSource([a,a],'image_refer')).rejects.toThrow('differ')
  await expect(readKlingElementSource([a,b],'image_refer')).rejects.toThrow('300px')
  await writeFile(b,'not-an-image');await expect(readKlingElementSource([a,b],'image_refer')).rejects.toThrow()
 })
 it('uses verified 1080p video bytes and content hash for the explicit upload callback',async()=>{
  const dir=await folder(),path=join(dir,'source.mp4'),bytes=movie()
  await writeFile(path,bytes)
  const upload=vi.fn(async()=> 'https://media.example/source.mp4')
  expect(await readKlingElementSource([path],'video_refer',upload)).toEqual({videoUrl:'https://media.example/source.mp4'})
  expect(upload).toHaveBeenCalledWith({bytes,extension:'.mp4',mimeType:'video/mp4',contentHash:createHash('sha256').update(bytes).digest('hex')})
 })
 it.each([[1280,720,5],[1920,1080,2],[1920,1080,9]])('rejects out-of-contract video %s x %s / %ss before upload',async(width,height,seconds)=>{
  const dir=await folder(),path=join(dir,'source.mp4');await writeFile(path,movie(width,height,seconds))
  const upload=vi.fn(async()=> 'https://media.example/source.mp4')
  await expect(readKlingElementSource([path],'video_refer',upload)).rejects.toThrow('3–8 second')
  expect(upload).not.toHaveBeenCalled()
 })
})
