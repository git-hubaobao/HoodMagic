import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { VideoToolDataStore } from './videoToolDataStore'
import { VideoTaskCoordinator } from './videoTaskCoordinator'
import { TaskEventBus } from './taskEventBus'
import type { VideoTask } from '@hoodmagic/video-core'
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


it.each([true, false])('projects actual saved video duration across list and restart (existing=%s)', async existing => {
  const root=resolve(process.cwd(),'../../tmp/canvas-output-duration'); await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,'case-')), file=join(directory,'source.mp4'), path=join(directory,'data.json')
  await writeFile(file, videoContainer())
  const dataStore=new VideoToolDataStore(path)
  const task: VideoTask={id:'original',provider:'bailian',model:'wan3.0-video',status:'succeeded',createdAt:'2026-09-20T00:00:00Z',updatedAt:'2026-09-20T00:00:00Z',videoUrl:'https://media.test/source.mp4', ...(existing?{localFilePath:file,localSaveStatus:'saved' as const}:{}), request:{duration:30} as never}
  await dataStore.transact(data => ({...data, tasks:[task]}))
  const persist=vi.fn(async()=>({filePath:file,fileUrl:'hoodmagic-media://artifact/original'}))
  const options={dataStore,eventBus:new TaskEventBus(),videoResultStore:{persist},createProviderService:()=>({createTask:vi.fn(),refreshTask:vi.fn(),cancelTask:vi.fn()})}
  const coordinator=new VideoTaskCoordinator(options)
  await coordinator.recoverLocalResults()
  const projected=(await coordinator.listTasks())[0]!
  expect(projected.outputDurationSeconds).toBe(5)
  expect(projected).not.toHaveProperty('localFilePath')
  expect(persist).toHaveBeenCalledTimes(existing?0:1)
  const reopened=new VideoTaskCoordinator({...options,dataStore:new VideoToolDataStore(path)})
  expect((await reopened.listTasks())[0]?.outputDurationSeconds).toBe(5)
  expect((await dataStore.read()).tasks[0]?.outputDurationSeconds).toBe(5)
})
it('leaves an unsupported saved original duration unknown, never using requested duration',async()=>{
  const root=resolve(process.cwd(),'../../tmp/canvas-output-duration');await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,'unknown-')),file=join(directory,'invalid.mp4'),dataStore=new VideoToolDataStore(join(directory,'data.json'))
  await writeFile(file,'unprobeable')
  await dataStore.transact(data=>({...data,tasks:[{id:'unknown',provider:'bailian',model:'wan3.0-video',status:'succeeded',createdAt:'2026-09-20T00:00:00Z',updatedAt:'2026-09-20T00:00:00Z',localFilePath:file,localSaveStatus:'saved',request:{duration:30} as never}]}))
  const persist=vi.fn()
  const coordinator=new VideoTaskCoordinator({dataStore,eventBus:new TaskEventBus(),videoResultStore:{persist},createProviderService:()=>({createTask:vi.fn(),refreshTask:vi.fn(),cancelTask:vi.fn()})})
  expect((await coordinator.listTasks())[0]).not.toHaveProperty('outputDurationSeconds')
  expect(persist).not.toHaveBeenCalled()
})
