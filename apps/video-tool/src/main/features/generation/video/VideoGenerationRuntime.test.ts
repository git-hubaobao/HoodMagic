import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { VideoGenerationRuntime } from './VideoGenerationRuntime'

const videoRun = (id = 'run-1'): GenerationRun =>
  ({ id, workflowId: 'workflow-1', nodeId: 'video-1', mediaKind: 'video', submissionSequence: 1 }) as GenerationRun

const workflow = (): WorkflowDocument =>
  ({
    id: 'workflow-1',
    revision: 4,
    nodes: [{ id: 'video-1', type: 'video_generation', data: {} }],
    edges: [],
  }) as unknown as WorkflowDocument

const fixture = (runtimeV2Enabled = true) => {
  const host = {
    startMainAuthoredVideo: vi.fn(async (input: unknown) => input),
    retry: vi.fn(async () => videoRun('retry-run')),
    cancel: vi.fn(async () => videoRun()),
    pinArtifact: vi.fn(async () => ({ artifactId: 'artifact-1' })),
    resumeAutoSelection: vi.fn(async () => ({ artifactId: 'artifact-1' })),
    waitForIdle: vi.fn(async () => undefined),
    queries: {
      requireRun: vi.fn(async () => videoRun()),
      listNodeRuns: vi.fn(async () => ({ items: [videoRun()], nextCursor: undefined })),
      getSelection: vi.fn(async () => undefined),
      getArtifacts: vi.fn(async () => []),
      readEvents: vi.fn(async () => []),
    },
  }
  const getWorkflow = vi.fn(async () => workflow())
  return {
    host,
    getWorkflow,
    runtime: new VideoGenerationRuntime({ host: host as never, getWorkflow, runtimeV2Enabled }),
  }
}

describe('VideoGenerationRuntime', () => {
  it('submits the exact renderer identifier-only request to the Main-authoritative host path', async () => {
    const { host, runtime } = fixture()
    const request = {
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      expectedNodeRevision: 4,
    }

    await expect(runtime.start(request)).resolves.toEqual(request)
    expect(host.startMainAuthoredVideo).toHaveBeenCalledExactlyOnceWith(request)
  })

  it('scopes retry and cancel commands to video runs', async () => {
    const { host, runtime } = fixture()

    await runtime.retrySameSnapshot('run-1', 'retry-1')
    await runtime.cancel('run-1', 'cancel-1')

    expect(host.retry).toHaveBeenCalledWith({
      type: 'retry_generation',
      commandId: 'retry-1',
      sourceRunId: 'run-1',
      mode: 'same_snapshot',
    })
    expect(host.cancel).toHaveBeenCalledWith({
      type: 'cancel_generation',
      commandId: 'cancel-1',
      runId: 'run-1',
      reason: 'user',
    })
  })

  it('rejects start, retry, pin, and auto-selection while V2 is disabled without removing legacy IPC', async () => {
    const { runtime } = fixture(false)
    const start = { commandId: 'command-1', workflowId: 'workflow-1', nodeId: 'video-1', expectedNodeRevision: 4 }

    await expect(runtime.start(start)).rejects.toThrow('Video generation V2 is disabled.')
    await expect(runtime.retrySameSnapshot('run-1', 'retry-1')).rejects.toThrow('Video generation V2 is disabled.')
    await expect(
      runtime.pinArtifact({
        commandId: 'pin-1',
        workflowId: 'workflow-1',
        nodeId: 'video-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: 0,
      }),
    ).rejects.toThrow('Video generation V2 is disabled.')
    await expect(
      runtime.resumeAutoSelection({
        commandId: 'auto-1',
        workflowId: 'workflow-1',
        nodeId: 'video-1',
        expectedSelectionRevision: 0,
      }),
    ).rejects.toThrow('Video generation V2 is disabled.')
  })

  it('returns a video-only node view and rejects a foreign run', async () => {
    const { host, runtime } = fixture()
    host.queries.listNodeRuns.mockResolvedValueOnce({
      items: [videoRun('video-run'), { ...videoRun('image-run'), mediaKind: 'image' }],
      nextCursor: undefined,
    })

    await expect(runtime.getNodeView('workflow-1', 'video-1')).resolves.toMatchObject({
      runtimeV2Enabled: true,
      runs: [expect.objectContaining({ id: 'video-run', mediaKind: 'video' })],
    })

    host.queries.requireRun.mockResolvedValueOnce({ ...videoRun(), mediaKind: 'image' })
    await expect(runtime.cancel('foreign-run', 'cancel-foreign')).rejects.toThrow('not owned by the video runtime')
  })
})

 it('projects retained managed originals including nonactive pinned history and terminates a failed read', async () => {
   const { host, getWorkflow } = fixture()
   const artifact = { id:'a', runId:'run-1', nodeId:'video-1', workflowId:'workflow-1', mediaKind:'video', availability:'available', contentIdentity:'sha256:'+'a'.repeat(64), metadata:{}, locator:{kind:'controlled_local',url:'hoodmagic-media://workbench/'+'a'.repeat(64)+'.mp4'} } as any
   host.queries.getArtifacts.mockResolvedValue([artifact] as never)
   const resolveManagedMediaFacts = vi.fn(async () => ({mimeType:'video/mp4',sizeBytes:12,durationSeconds:8}))
   const runtime = new VideoGenerationRuntime({host:host as never,getWorkflow,resolveManagedMediaFacts} as any)
   expect((await runtime.getNodeView('workflow-1','video-1')).artifacts[0]?.metadata).toMatchObject({durationSeconds:8,mediaFactsState:'ready'})
   resolveManagedMediaFacts.mockRejectedValueOnce(new Error('private path must not escape'))
   expect((await runtime.getNodeView('workflow-1','video-1')).artifacts[0]?.metadata).toMatchObject({mediaFactsState:'failed'})
 })

it('returns a safe terminal failure for a hung facts read and supports the next explicit retry', async () => {
 vi.useFakeTimers()
 try {
  const {host,getWorkflow}=fixture()
  const artifact={id:'a',runId:'run-1',nodeId:'video-1',workflowId:'workflow-1',mediaKind:'video',availability:'available',contentIdentity:'sha256:'+'a'.repeat(64),metadata:{},locator:{kind:'controlled_local',url:'hoodmagic-media://workbench/'+'a'.repeat(64)+'.mp4'}} as any
  host.queries.getArtifacts.mockResolvedValue([artifact] as never)
  const read=vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValue({durationSeconds:7,mimeType:'video/mp4',sizeBytes:12})
  const runtime=new VideoGenerationRuntime({host:host as never,getWorkflow,resolveManagedMediaFacts:read})
  const first=runtime.getNodeView('workflow-1','video-1')
  await vi.advanceTimersByTimeAsync(10001)
  expect((await first).artifacts[0]?.metadata).toMatchObject({mediaFactsState:'failed'})
  expect((await runtime.getNodeView('workflow-1','video-1')).artifacts[0]?.metadata).toMatchObject({mediaFactsState:'ready',durationSeconds:7})
 } finally {vi.useRealTimers()}
})

it('derives asset facts from the stored target graph and projects no file or hash',async()=>{
 const {host,getWorkflow}=fixture()
 getWorkflow.mockResolvedValue({...workflow(),nodes:[{id:'video-1',type:'video_generation',data:{primarySource:{kind:'asset',assetId:'owned'}}}] } as any)
 const resolveAssetMediaFacts=vi.fn(async()=>({mimeType:'video/mp4',sizeBytes:12,durationSeconds:4}))
 const runtime=new VideoGenerationRuntime({host:host as never,getWorkflow,resolveAssetMediaFacts})
 expect((await runtime.getNodeView('workflow-1','video-1')).inputMediaFacts).toEqual({'asset:owned':{state:'ready',durationSeconds:4}})
 expect(resolveAssetMediaFacts).toHaveBeenCalledExactlyOnceWith('owned')
})
