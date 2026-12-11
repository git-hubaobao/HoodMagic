import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { EditProjectMedia } from './EditProjectMedia'
import { EditProjectService } from './EditProjectService'

it.skipIf(process.platform !== 'win32')('cancels an in-flight export and recovers a completed revision after reopening', async () => {
  const tmp = resolve('../../tmp'), out = resolve('../../output')
  await Promise.all([mkdir(tmp,{recursive:true}),mkdir(out,{recursive:true})])
  const dir = await mkdtemp(join(tmp,'editing-export-jobs-')), output = await mkdtemp(join(out,'editing-export-jobs-'))
  const source = join(dir,'original.mp4'), canceled = join(output,'cancelled.mp4'), destination = join(output,'已导出.mp4')
  execFileSync(bundledVideoTranscoder(), ['-nostdin','-v','error','-f','lavfi','-i','color=red:s=64x36:d=2:r=30','-c:v','libx264',source],{windowsHide:true})
  const contentHash = createHash('sha256').update(await readFile(source)).digest('hex')
  const service = new EditProjectService(dir,new WorkflowRepository({dataDirectory:dir}),undefined,async id=>({kind:'video',source:{nodeId:id,assetId:id,contentHash,durationMs:2000}}))
  const created = await service.create({operationId:'new',name:'Jobs'})
  const editProjectId = created.id
  const { project } = await service.apply({editProjectId,expectedRevision:0,operationId:'source',type:'appendAsset',assetId:'original'})
  let chosen = canceled
  let stall = true
  const media = new EditProjectMedia(service,join(dir,'staging'),async (_project,_source,signal)=>{
    if (stall) await new Promise<void>((_resolve,reject)=>{
      if(signal?.aborted)reject(new Error('cancelled'))
      else signal?.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true})
    })
    return {filePath:source}
  },async()=>chosen)
  const request = {editProjectId,expectedRevision:project.revision,width:64,height:36,frameRate:{numerator:30,denominator:1}}
  const first = await media.startExport(request)
  if(first.cancelled)throw Error('Unexpected picker cancellation')
  const identity = {editProjectId,jobId:first.job.id}
  expect((await media.exportStatus(identity)).status).toBe('rendering')
  expect((await media.cancelExport(identity)).status).toBe('cancelled')
  await expect(readFile(canceled)).rejects.toMatchObject({code:'ENOENT'})
  stall=false;chosen=destination
  const second = await media.startExport(request)
  if(second.cancelled)throw Error('Unexpected picker cancellation')
  // A later edit cannot alter the already frozen position or duration.
  const clipId = project.sequence.tracks[0]!.clips[0]!.id
  await service.apply({editProjectId,expectedRevision:project.revision,operationId:'newer',type:'patch',edits:[{clipId,outMs:800}]})
  await expect.poll(async()=> (await media.exportStatus({editProjectId,jobId:second.job.id})).status,{timeout:15_000}).toBe('complete')
  const result = inspectMp4Video(await readFile(destination))
  expect(result).toMatchObject({frameCount:60,durationSeconds:2})
  const reopened = new EditProjectMedia(service,join(dir,'staging'),async()=>undefined,async()=>undefined)
  expect(await reopened.latestExport(editProjectId)).toMatchObject({id:second.job.id,status:'complete',revision:project.revision,progress:1})
  expect((await reopened.exportStatus(identity)).status).toBe('cancelled')
  // Export identity is project scoped.
  await expect(reopened.exportStatus({editProjectId:'foreign',jobId:second.job.id})).rejects.toThrow('not_found')
},25_000)
