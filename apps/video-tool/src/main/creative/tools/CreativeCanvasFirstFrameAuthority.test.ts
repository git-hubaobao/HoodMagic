import { describe, expect, it } from 'vitest'
import { exactSelectedFirstFramePin } from './CreativeCanvasFirstFrameAuthority'

function fixture() {
  const pin = {mode:'pinned',sourceNodeId:'original-image',runId:'run',artifactId:'artifact',contentIdentity:'sha256:'+'a'.repeat(64)}
  const source = {kind:'generation_artifact',runId:pin.runId,artifactId:pin.artifactId}
  const slot = {role:'first_frame',edgeId:'frame',sourceNodeId:pin.sourceNodeId,source,contentIdentity:pin.contentIdentity}
  const video = {id:'new-video',type:'video_generation',data:{generationMode:'first_frame',frameInputs:{version:1,slots:[slot]}}}
  const frame = {id:slot.edgeId,sourceNodeId:pin.sourceNodeId,sourceHandle:'image',targetNodeId:video.id,targetHandle:'referenceImages',inputRole:'first_frame',binding:pin}
  const add = {type:'add_nodes',nodes:[video]}, connect = {type:'connect_edges',edges:[frame]}
  const input = {workflowId:'exact-workflow',expectedGraphRevision:9,operations:[add,connect]}
  return {input,pin,add,connect,frame,video,slot,source}
}
describe('exact selected first-frame use inside a single native Canvas command',()=>{
  it('recognizes a strictly scoped pin without changing the supplied command',()=>{
    const f=fixture(), snapshot=structuredClone(f.input)
    expect(exactSelectedFirstFramePin(f.input)).toEqual({workflowId:'exact-workflow',graphRevision:9,pin:f.pin})
    expect(f.input).toEqual(snapshot)
  })
  it.each([
    ['source replaced', (f:ReturnType<typeof fixture>)=>{f.video.id=f.pin.sourceNodeId}],
    ['reverse port', (f:ReturnType<typeof fixture>)=>{f.frame.sourceHandle='referenceImages'}],
    ['different target', (f:ReturnType<typeof fixture>)=>{f.frame.targetNodeId='sibling'}],
    ['wrong bound run', (f:ReturnType<typeof fixture>)=>{f.source.runId='sibling-run'}],
    ['wrong content', (f:ReturnType<typeof fixture>)=>{f.slot.contentIdentity='sha256:'+'b'.repeat(64)}],
    ['extra consumer', (f:ReturnType<typeof fixture>)=>{f.connect.edges.push({...f.frame,id:'other-edge'})}],
    ['extra nested run identity', (f:ReturnType<typeof fixture>)=>{Object.assign(f.video.data,{other:{sourceRunId:f.pin.runId}})}],
    ['extra nested artifact identity', (f:ReturnType<typeof fixture>)=>{Object.assign(f.video.data,{artifactId:f.pin.artifactId})}],
    ['orphan duplicate run literal', (f:ReturnType<typeof fixture>)=>{Object.assign(f.video.data,{extra:[f.pin.runId]})}],
    ['second frame slot', (f:ReturnType<typeof fixture>)=>{f.video.data.frameInputs.slots.push({...f.slot,role:'last_frame'})}],
    ['extra mutation', (f:ReturnType<typeof fixture>)=>{f.input.operations.push({...f.connect,type:'delete_nodes'})}],
  ])('refuses %s',(_name,mutate)=>{
    const f=fixture()
    mutate(f)
    expect(exactSelectedFirstFramePin(f.input)).toBeUndefined()
  })
})
