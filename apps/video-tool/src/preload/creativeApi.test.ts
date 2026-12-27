import { describe, expect, it, vi } from 'vitest'
import { createCreativeApi } from './creativeApi'
import { CREATIVE_CHANNEL } from '../shared/creative/contracts'
import { PHOTO_CHANNEL } from '../shared/photo-editor'
import { readCreativeBridgeError } from '../shared/creative/errorBridge'

describe('creative safe preload bridge',()=>{
  it('starts a local conversation on the existing creative channel without a project file', async () => {
    const result = { projectId: 'project-local', sessionId: 'session-local' }
    const invoke = vi.fn().mockResolvedValue({ result })
    const request = { type: 'startLocalAssistant' as const, operationId: 'home-start' }
    expect(await createCreativeApi({ invoke }).creative(request)).toEqual({ result })
    expect(invoke).toHaveBeenCalledExactlyOnceWith(CREATIVE_CHANNEL, request)
  })
  it('limits the bridge to project requests, animation, PhotoEditor and assistant events', async () => {
    const invoke = vi.fn()
    const api = createCreativeApi({ invoke })
    expect(Object.keys(api).sort()).toEqual(['animation', 'creative', 'onCreativeConversation', 'photoEditor'])
    expect(invoke).not.toHaveBeenCalled()
    await api.photoEditor.catalog({ trashed: false })
    expect(invoke).toHaveBeenCalledExactlyOnceWith(PHOTO_CHANNEL, 'catalog', { trashed: false })
    await api.photoEditor.fonts({})
    expect(invoke).toHaveBeenLastCalledWith(PHOTO_CHANNEL,'fonts',{})
  })

  it('forwards exact local reference previews and preserves unavailable-version reasons without expanding model support',async()=>{
    const reference={kind:'library_entry' as const,id:'original-a',revision:3,placementId:'local-a',placementRevision:2,contentKind:'image',inputSupport:'tool_reference' as const},request={type:'inputReferencePreview' as const,projectId:'project-a',sessionId:'session-a',reference}
    const result={reference,title:'Original A',kind:'image',state:'available',mediaUrl:'hoodmagic-workbench://content/original-a'}
    const detail={code:'input_reference_changed',messageZh:'引用已变化，请重新选择。',messageEn:'The reference changed. Select it again.',scope:'permission' as const,retryable:false}
    const invoke=vi.fn().mockResolvedValueOnce({result}).mockResolvedValueOnce({error:detail}),api=createCreativeApi({invoke})
    expect(await api.creative(request)).toEqual({result})
    const error=await api.creative(request).catch(error=>error) as Error
    expect(readCreativeBridgeError(error)).toEqual(detail);expect(invoke.mock.calls).toEqual([[CREATIVE_CHANNEL,request],[CREATIVE_CHANNEL,request]])
    expect(result.reference.inputSupport).toBe('tool_reference')
  })
  it('reads a lost queue-change receipt using the complete original identity and never resubmits it',async()=>{
    const original={type:'updateQueuedInput' as const,operationId:'original-edit',sessionId:'session-a',inputOperationId:'queued-a',expectedRevision:3,text:'Exact edited text',remove:false},request={type:'readQueuedInputChange' as const,original},result={state:'applied',receipt:{operationId:'queued-a',state:'queued'}}
    const invoke=vi.fn().mockResolvedValueOnce({result}).mockResolvedValueOnce({result:{state:'not_recorded'}}),api=createCreativeApi({invoke})
    expect(await api.creative(request)).toEqual({result});expect(await api.creative(request)).toEqual({result:{state:'not_recorded'}})
    expect(invoke.mock.calls).toEqual([[CREATIVE_CHANNEL,request],[CREATIVE_CHANNEL,request]])
    expect(invoke.mock.calls.every(([,value])=>value.type!=='updateQueuedInput')).toBe(true)
  })
  it('retains an exact human reconciliation attempt for read-only receipt recovery after the gate has advanced',async()=>{
    const attempt={operationId:'human-release',projectId:'project-a',gateId:'gate-a',expectedRevision:3,reason:'Exact original finding'}
    const result={state:'applied',gate:{id:'gate-a',revision:7,value:{active:true}},receipt:{gateId:'gate-a',revision:4,resumedByHuman:true}}
    const query={type:'readEffectGateRelease' as const,...attempt},invoke=vi.fn().mockResolvedValueOnce({result:[]}).mockResolvedValueOnce({result}),api=createCreativeApi({invoke})
    await api.creative({type:'effectGates',projectId:'project-a',sessionId:'session-a',includeResolved:true})
    expect(await api.creative(query)).toEqual({result})
    expect(invoke.mock.calls).toEqual([[CREATIVE_CHANNEL,{type:'effectGates',projectId:'project-a',sessionId:'session-a',includeResolved:true}],[CREATIVE_CHANNEL,query]])
    expect(invoke.mock.calls.every(([,request])=>request.type!=='resolveEffectGate')).toBe(true)
  })
  it('forwards the complete active-project order and revision receipt without expanding its scope',async()=>{
    const request={type:'reorderProjects' as const,operationId:'drag-projects',scope:'active' as const,projects:[{projectId:'project-b',expectedRevision:3},{projectId:'project-a',expectedRevision:7}]}
    const result={scope:'active',projects:[{projectId:'project-b',revision:4,sortOrder:0},{projectId:'project-a',revision:8,sortOrder:1}]}
    const invoke=vi.fn().mockResolvedValue({result}),api=createCreativeApi({invoke})
    expect(await api.creative(request)).toEqual({result})
    expect(invoke).toHaveBeenCalledExactlyOnceWith(CREATIVE_CHANNEL,request)
  })
  it('preserves the native parent and captured version and relays an ambiguous-owner rejection without changing scope',async()=>{
    const detail={code:'creative_object_ambiguous',messageZh:'多个作品使用同一局部对象编号',messageEn:'Multiple works use this local object ID.',scope:'permission' as const,retryable:false}
    const request={type:'locateObject' as const,projectId:'project-a',objectKind:'canvas_node',objectId:'node-1',parentId:'workflow-second-primary',revision:3}
    const invoke=vi.fn().mockResolvedValueOnce({result:{kind:'task',id:'canvas-second'}}).mockResolvedValueOnce({error:detail}),api=createCreativeApi({invoke})
    expect(await api.creative(request)).toEqual({result:{kind:'task',id:'canvas-second'}})
    const error=await api.creative({type:'locateObject',projectId:'project-a',objectKind:'canvas_node',objectId:'node-1'}).catch(error=>error) as Error
    expect(readCreativeBridgeError(error)).toEqual(detail)
    expect(invoke.mock.calls).toEqual([[CREATIVE_CHANNEL,request],[CREATIVE_CHANNEL,{type:'locateObject',projectId:'project-a',objectKind:'canvas_node',objectId:'node-1'}]])
  })
  it('forwards session-scoped review queries and exact structured approval responses without adding authority',async()=>{
    const invoke=vi.fn().mockResolvedValue({result:[]}),api=createCreativeApi({invoke})
    await api.creative({type:'toolApprovals',projectId:'project-a',sessionId:'session-a',includeResolved:true})
    await api.creative({type:'resolveToolApproval',operationId:'human-a',projectId:'project-a',sessionId:'session-a',approvalId:'approval-a',expectedRevision:1,decision:'approve'})
    expect(invoke.mock.calls).toEqual([[CREATIVE_CHANNEL,{type:'toolApprovals',projectId:'project-a',sessionId:'session-a',includeResolved:true}],[CREATIVE_CHANNEL,{type:'resolveToolApproval',operationId:'human-a',projectId:'project-a',sessionId:'session-a',approvalId:'approval-a',expectedRevision:1,decision:'approve'}]])
  })
  it('forwards explicit fixed-version checks and repairs while preserving bilingual bundle failures',async()=>{
    const status={installed:true,state:'ready',version:'1.19.5',compatibleVersion:'1.19.5',installedVersion:'1.19.5',source:'bundled',updateAvailable:false}
    const detail={code:'runtime_bundle_corrupt',messageZh:'应用内置助手环境校验失败',messageEn:'The bundled assistant environment failed verification.',scope:'runtime' as const,retryable:true,action:'install_runtime' as const}
    const invoke=vi.fn().mockResolvedValueOnce({result:status}).mockResolvedValueOnce({error:detail}),api=createCreativeApi({invoke})
    expect(await api.creative({type:'runtimeCheck',action:'check_update'})).toEqual({result:status})
    const error=await api.creative({type:'runtimeCheck',action:'repair'}).catch(error=>error) as Error
    expect(readCreativeBridgeError(new Error(error.message))).toEqual(detail)
    expect(invoke.mock.calls).toEqual([[CREATIVE_CHANNEL,{type:'runtimeCheck',action:'check_update'}],[CREATIVE_CHANNEL,{type:'runtimeCheck',action:'repair'}]])
  })
  it('retains bilingual domain errors and never turns an unaccepted input into success',async()=>{
    const detail={code:'runtime_missing',messageZh:'请安装助手环境',messageEn:'Install assistant environment',scope:'runtime' as const,retryable:false,action:'install_runtime' as const}
    const invoke=vi.fn(async()=>({error:detail})),api=createCreativeApi({invoke})
    const error = await api.creative({type:'send',sessionId:'session-a',operationId:'input-a',text:'Keep my draft'}).catch(error=>error) as Error
    expect(readCreativeBridgeError(new Error(error.message))).toEqual(detail)
    expect(invoke).toHaveBeenCalledExactlyOnceWith(CREATIVE_CHANNEL,{type:'send',sessionId:'session-a',operationId:'input-a',text:'Keep my draft'})
  })
  it('subscribes using a fixed channel, projects only the session identity, and removes its listener',()=>{
    const on=vi.fn(),removeListener=vi.fn(),listener=vi.fn(),api=createCreativeApi({invoke:vi.fn(),on,removeListener})
    const stop=api.onCreativeConversation!(listener),handle=on.mock.calls[0]![1] as (event:unknown,value:unknown)=>void
    handle({}, {sessionId:'session-a',payload:{secret:'private'}});handle({}, {sessionId:5});handle({},null)
    expect(listener).toHaveBeenCalledExactlyOnceWith({sessionId:'session-a'});stop()
    expect(removeListener).toHaveBeenCalledExactlyOnceWith('hoodmagic:creative:conversation',handle)
  })
})
