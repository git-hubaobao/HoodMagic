import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { WorkflowVideoGenerationNode, WorkflowVideoResultNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import type { VideoGenerationNodeViewDto } from '../../../../../shared/video'
import { canvasVideoSourceArtifact } from './canvasVideoSourceArtifact'

const artifacts = ['one','two'].map(id=>({id,runId:'run',nodeId:'owner',mediaKind:'video',locator:{kind:'controlled_local',url:`asset://${id}`}})) as GenerationArtifact[]
const views = new Map([['owner',{runtimeV2Enabled:true,runs:[],artifacts,activeArtifact:artifacts[0],selection:{availability:'available',artifactId:'two',runId:'run'}} as unknown as VideoGenerationNodeViewDto]])
it('pins exact selected artifact even if active projection is stale',()=>{
  expect(canvasVideoSourceArtifact({id:'owner',type:'video_generation'} as WorkflowVideoGenerationNode,views)?.id).toBe('two')
})
it('matches fixed result snapshot and rejects ambiguous output',()=>{
  const source = {type:'video_result',data:{source:{kind:'node_run',workflowId:'workflow',runId:'run'},snapshot:{availability:'available',localFileUrl:'asset://two',createdAt:''}}} as WorkflowVideoResultNode
  expect(canvasVideoSourceArtifact(source,views)?.id).toBe('two')
  delete source.data.snapshot.localFileUrl
  expect(canvasVideoSourceArtifact(source,views)).toBeUndefined()
})
