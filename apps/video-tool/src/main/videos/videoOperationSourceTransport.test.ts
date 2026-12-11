import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { VideoGenerationRequest, ObjectStorageUploadResult } from '@hoodmagic/video-core'
import { VideoToolDataStore } from '../videoToolDataStore'
import { createVideoOperationSourceTransport } from './videoOperationSourceTransport'
import { uploadManagedMedia } from './videoOperationSourceTransport'
import { ObjectStorageConfigurationError } from '../services/objectStorage/objectStorageService'

const box = (name: string, payload: Buffer) => {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(payload.length + 8)
  header.write(name, 4)
  return Buffer.concat([header, payload])
}
const videoContainer = () => {
  const tkhd = Buffer.alloc(84)
  tkhd.writeUInt32BE(1280 * 65536, 76)
  tkhd.writeUInt32BE(720 * 65536, 80)
  const mdhd = Buffer.alloc(24)
  mdhd.writeUInt32BE(24000, 12)
  mdhd.writeUInt32BE(120000, 16)
  const hdlr = Buffer.alloc(20)
  hdlr.write('vide', 8)
  const stts = Buffer.alloc(16)
  stts.writeUInt32BE(1, 4)
  stts.writeUInt32BE(120, 8)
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

const request:VideoGenerationRequest={model:'wan3.0-video',provider:'bailian',modelConfigId:'wan-config',conversationId:'chat-original',prompt:'Extend',mode:'extend',content:[{type:'text',text:'Extend'}],duration:5,ratio:'adaptive',resolution:'720p',generateAudio:false,extendDirection:'forward',primarySource:{kind:'video_task',taskId:'original'}}
const fixtureData=async()=>{
  const root=resolve(process.cwd(),'../../tmp/advanced-video-source');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'case-'))
  const file=join(dir,'original.mp4');await writeFile(file,videoContainer())
  const store=new VideoToolDataStore(join(dir,'data.json'));const data=await store.read()
  data.tasks=[{id:'original',provider:'bailian',model:'wan3.0-video',status:'succeeded',createdAt:'2026-09-15T00:00:00Z',updatedAt:'2026-09-15T00:00:00Z',localFilePath:file,conversationId:'chat-original'}]
  return {file,data}
}
const uploaded=(url='https://media.example.test/managed.mp4'):ObjectStorageUploadResult=>({vendor:'aliyun-oss',bucket:'bucket',key:'source',url,publicUrl:url,size:490,mimeType:'video/mp4'})
describe('Main saved video source transport',()=>{
  it.each([
    ['video_reference_storage_unconfigured', new ObjectStorageConfigurationError('private config detail')],
    ['video_reference_upload_failed', new Error('https://private.invalid/?signature=secret')],
  ] as const)('reports %s before provider submission without exposing raw storage diagnostics', async (code, failure) => {
    const { file, data } = await fixtureData()
    const uploadFile = vi.fn(async () => { throw failure })
    const result = await uploadManagedMedia({ uploadFile }, file, 'Video', data).then(value => ({ value }), error => ({ error }))
    expect(result).toMatchObject({ error: { code } })
    expect(JSON.stringify(result)).not.toMatch(/signature|private|secret/)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(data.tasks[0]!.localFilePath).toBe(file)
  })
  it('distinguishes storage lookup and invalid uploaded locators without uploading or retrying', async () => {
    const { file, data } = await fixtureData()
    const uploadFile = vi.fn(async () => uploaded())
    await expect(uploadManagedMedia({ uploadFile, headObject: async () => { throw new Error('private host') } }, file, 'Video', data, true)).rejects.toMatchObject({ code: 'video_reference_storage_lookup_failed' })
    expect(uploadFile).not.toHaveBeenCalled()
    await expect(uploadManagedMedia({ uploadFile: async () => uploaded('hoodmagic-media://private/original') }, file, 'Video', data)).rejects.toMatchObject({ code: 'video_reference_transport_invalid' })
  })
  it('measures saved original bytes and uploads them with their verified hash',async()=>{
    const {file,data}=await fixtureData();const uploadFile=vi.fn(async()=>uploaded())
    const result=await createVideoOperationSourceTransport({uploadFile})(request,data)
    expect(result).toMatchObject({identity:{kind:'video_task',taskId:'original'},url:'https://media.example.test/managed.mp4',facts:{width:1280,height:720,durationSeconds:5,framesPerSecond:24}})
    expect(uploadFile).toHaveBeenCalledWith(expect.objectContaining({filePath:file,contentHash:expect.stringMatching(/^[a-f0-9]{64}$/),objectKey:expect.stringMatching(/^video-operation-sources\//)}),data.settings.objectStorage)
  })
  it('rejects a missing, unfinished, or cross-conversation source before uploading',async()=>{
    const {data}=await fixtureData();const uploadFile=vi.fn(async()=>uploaded());const resolveSource=createVideoOperationSourceTransport({uploadFile})
    await expect(resolveSource({...request,conversationId:'other-chat'},data)).rejects.toThrow()
    data.tasks[0]!.status='running';await expect(resolveSource(request,data)).rejects.toThrow()
    data.tasks=[];await expect(resolveSource(request,data)).rejects.toThrow();expect(uploadFile).not.toHaveBeenCalled()
  })
  it('rejects source mutation during upload and unusable returned transport URLs',async()=>{
    const {file,data}=await fixtureData()
    await expect(createVideoOperationSourceTransport({uploadFile:async()=>uploaded('file:///private.mp4')})(request,data)).rejects.toThrow()
    await expect(createVideoOperationSourceTransport({uploadFile:async()=>{await writeFile(file,Buffer.from('changed'));return uploaded()}})(request,data)).rejects.toThrow()
  })
})


it('reuses only hash-and-size verified cached private annotation images',async()=>{
 const {file,data}=await fixtureData(),image=file.replace('.mp4','.png')
 const sharp=(await import('sharp')).default
 const bytes=await sharp({create:{width:1280,height:720,channels:3,background:'#ff4d5e'}}).png().toBuffer();await writeFile(image,bytes)
 const hash=(await import('node:crypto')).createHash('sha256').update(bytes).digest('hex')
 data.settings.objectStorage={...data.settings.objectStorage,publicDomain:'https://public.test',generatePublicUrl:true,bucket:'fixture'}
 const asset={id:`video-annotation-${hash}`,name:'Annotation',assetType:'Image' as const,status:'Active' as const,libraryKind:'local' as const,localFilePath:image,assetUrl:'hoodmagic-image://artifact/annotation',contentHash:hash}
 const uploadFile=vi.fn(async()=>uploaded()),headObject=vi.fn(async()=>({exists:true,size:bytes.length,contentHash:hash}))
 const {createLocalVideoReferenceTransport}=await import('./videoOperationSourceTransport')
 const prepared=await createLocalVideoReferenceTransport({uploadFile,headObject})(asset,data)
 expect(prepared?.url).toContain(hash);expect(uploadFile).not.toHaveBeenCalled();expect(headObject).toHaveBeenCalledOnce()
 await expect(createLocalVideoReferenceTransport({uploadFile,headObject:async()=>({exists:true,size:bytes.length,contentHash:'wrong'})})(asset,data)).rejects.toThrow('校验失败')
 expect(uploadFile).not.toHaveBeenCalled()
})
