import { useEffect, useRef, useState } from 'react'
import { TextInputDialog } from '../TextInputDialog'
import type { OpenAiConversationResourceApi, OpenAiConversationResourceList } from '../../../../shared/ipc/openAiConversations'
export function OpenAiConversationSettings({api,chinese=true}:{api:OpenAiConversationResourceApi;chinese?:boolean}){
  const [models,setModels]=useState<readonly Readonly<{id:string;label:string}>[]>([]),[model,setModel]=useState(''),[snapshot,setSnapshot]=useState<OpenAiConversationResourceList>()
  const [label,setLabel]=useState(''),[initial,setInitial]=useState(''),[remoteId,setRemoteId]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[attempted,setAttempted]=useState(false)
  const [rename,setRename]=useState<{modelConfigId:string;scope:OpenAiConversationResourceList['scope'];receiptId:string;label:string;epoch:number}>()
  const renameOpener=useRef<HTMLButtonElement|null>(null)
  const epoch=useRef(0),activeModel=useRef(model),busyRef=useRef(false),requestId=useRef<string|undefined>(undefined)
  if(activeModel.current!==model){activeModel.current=model;epoch.current++;busyRef.current=false}
  // biome-ignore lint/correctness/useExhaustiveDependencies: A model change must invalidate scoped receipts, pending dialogs, and asynchronous results.
  useEffect(()=>{setRename(undefined);setSnapshot(undefined);setConsent(false);setBusy(false);setError('');setAttempted(false);requestId.current=undefined;return()=>{epoch.current++;busyRef.current=false}},[model])
  const run=async(operation:()=>Promise<void>)=>{
    if(busyRef.current)return
    const captured=epoch.current;busyRef.current=true;setBusy(true);setError('')
    try{await operation()}catch{if(captured===epoch.current)setError(chinese?'操作失败或远端接受状态未知。请先读取回执并核对 OpenAI，勿重复创建。':'Operation failed or acceptance is unknown. Read receipts and check OpenAI before another creation.')}
    finally{if(captured===epoch.current){busyRef.current=false;setBusy(false)}}
  }
  const load=async()=>{const captured=epoch.current,rows=await api.listOpenAiConversations({modelConfigId:model});if(captured===epoch.current)setSnapshot(rows);return rows}
  const apply=async(operation:()=>Promise<OpenAiConversationResourceList>)=>{const captured=epoch.current,next=await operation();if(captured===epoch.current)setSnapshot(next)}
  if(typeof api.listOpenAiConversationModels!=='function')return null
  return <details className="settings-resource-management"><summary>{chinese?'OpenAI 远端会话（显式上下文）':'OpenAI remote conversations (explicit context)'}</summary>
    <p>{chinese?'此处只上传你在本表单输入的初始文本，不读取或上传本地聊天历史。会话保存在当前 OpenAI 账号；在 Canvas 显式选用后，所选生成输入及响应会保存到该远端会话。会话 items 不受 Response 对象的30天保存期限限制，store:false 不能表示这些 items 不会保存。':'Only the initial text entered here is sent. Local chat history is never read or uploaded. Explicit Canvas use saves selected generation inputs and responses to this OpenAI conversation. Conversation items have no response-object 30-day expiry; store:false does not mean these items are not retained.'}</p>
    <button type="button" disabled={busy} onClick={()=>void run(async()=>{const captured=epoch.current,rows=await api.listOpenAiConversationModels();if(captured===epoch.current)setModels(rows)})}>{chinese?'读取可用官方 Responses 配置':'Read configured official Responses models'}</button>
    <label>{chinese?'账号配置':'Account configuration'}<select value={model} disabled={busy} onChange={event=>setModel(event.target.value)}><option value="">{chinese?'选择配置':'Select configuration'}</option>{models.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
    <button type="button" disabled={busy||!model} onClick={()=>void run(async()=>{await load()})}>{chinese?'读取本地会话回执':'Read local conversation receipts'}</button>
    {error?<p role="alert">{error}</p>:null}
    <fieldset disabled={busy||!snapshot}><legend>{chinese?'新建远端上下文':'Create remote context'}</legend>
      <label>{chinese?'用途名称':'Purpose label'}<input value={label} maxLength={128} onChange={event=>setLabel(event.target.value)}/></label>
      <label>{chinese?'仅此处的初始文本（可留空）':'Initial text from this form only (optional)'}<textarea value={initial} maxLength={100000} onChange={event=>setInitial(event.target.value)}/></label>
      <label><input type="checkbox" checked={consent} onChange={event=>setConsent(event.target.checked)}/>{chinese?'我确认将上述文本和用途名称发送至所选 OpenAI 账号，创建持久远端上下文。':'I confirm sending this text and purpose label to the selected OpenAI account to create persistent remote context.'}</label>
      <button type="button" disabled={!consent||!label.trim()||attempted} onClick={()=>void run(async()=>{
        if(!snapshot)return;setAttempted(true);requestId.current??=crypto.randomUUID()
        await apply(()=>api.createOpenAiConversation({modelConfigId:model,expectedScope:snapshot.scope,requestId:requestId.current!,purpose:'responses-context',label,...(initial.trim()?{initialText:initial}:{}),confirmed:true}))
      })}>{chinese?'创建远端会话并传输以上文本':'Create remote conversation and send the text above'}</button>
      {attempted?<button type="button" onClick={()=>{if(window.confirm(chinese?'另建会话会创建独立的远端数据，未知状态不会自动撤销。确定准备另一次创建？':'A new attempt creates separate remote data. An unknown previous attempt is not cancelled. Prepare another creation?')){requestId.current=undefined;setAttempted(false);setConsent(false)}}}>{chinese?'准备另一次创建':'Prepare another creation'}</button>:null}
    </fieldset>
    <fieldset disabled={busy||!snapshot}><legend>{chinese?'显式关联已知远端会话':'Attach a known remote conversation'}</legend>
      <p>{chinese?'仅在 OpenAI 已确认存在时输入 conv_ ID；这会联网查询该 ID，不会复制本地历史。可用于找回接受状态未知的创建。':'Enter a conv_ ID confirmed in OpenAI. This explicitly queries that ID and does not copy local history. Use it to reconcile an uncertain creation.'}</p>
      <input aria-label={chinese?'已知远端会话 ID':'Known remote conversation ID'} value={remoteId} onChange={event=>setRemoteId(event.target.value)}/>
      <button type="button" disabled={!/^conv_[A-Za-z0-9_-]+$/.test(remoteId)} onClick={()=>void run(async()=>{if(snapshot)await apply(()=>api.attachOpenAiConversation({modelConfigId:model,expectedScope:snapshot.scope,conversationId:remoteId,confirmed:true}))})}>{chinese?'查询并关联此远端 ID':'Query and attach this remote ID'}</button>
    </fieldset>
    <ul>{snapshot?.resources.map(item=><li key={item.receiptId}>{item.label} · {item.state}
      <button type="button" disabled={busy||item.state!=='ready'} onClick={()=>void run(()=>apply(()=>api.refreshOpenAiConversation({modelConfigId:model,expectedScope:snapshot.scope,receiptId:item.receiptId})))}>{chinese?'联网核对':'Verify online'}</button>
      <button type="button" disabled={busy||item.state!=='ready'} onClick={event=>{renameOpener.current=event.currentTarget;setRename({modelConfigId:model,scope:snapshot.scope,receiptId:item.receiptId,label:item.label,epoch:epoch.current})}}>{chinese?'修改远端名称':'Update remote label'}</button>
      <button type="button" disabled={busy||item.state!=='ready'} onClick={()=>{if(window.confirm(chinese?'永久删除此 OpenAI 会话对象？其中的 items 不会被删除；这不是删除所有已上传数据。':'Permanently delete this OpenAI conversation object? Its items will NOT be deleted. This does not erase all uploaded data.'))void run(()=>apply(()=>api.deleteOpenAiConversation({modelConfigId:model,expectedScope:snapshot.scope,receiptId:item.receiptId,confirmed:true})))}}>{chinese?'删除会话对象（不删除 items）':'Delete conversation object (not items)'}</button>
    </li>)}</ul>
    {rename?<TextInputDialog
      open={true}
      title={chinese?'修改 OpenAI 远端名称':'Update OpenAI remote label'}
      label={chinese?'新用途名称将发送至所选 OpenAI 账号的会话元数据':'New purpose label to send as conversation metadata to the selected OpenAI account'}
      initialValue={rename.label}
      submitLabel={chinese?'确认发送新名称':'Confirm and send new label'}
      cancelLabel={chinese?'取消':'Cancel'}
      errorMessage={chinese?'修改失败或远端接受状态未知。请先核对回执和 OpenAI，不要盲目重发。':'Update failed or acceptance is unknown. Check receipts and OpenAI before resending.'}
      openerRef={renameOpener}
      onClose={()=>setRename(undefined)}
      onSubmit={async name=>{
        if(rename.epoch!==epoch.current||rename.modelConfigId!==activeModel.current||busyRef.current)throw Error('Conversation scope changed')
        if(name.length>128)throw Error('Label too long')
        const captured=epoch.current
        busyRef.current=true;setBusy(true)
        try{await apply(()=>api.updateOpenAiConversation({modelConfigId:rename.modelConfigId,expectedScope:rename.scope,receiptId:rename.receiptId,label:name,confirmed:true}))}
        finally{if(captured===epoch.current){busyRef.current=false;setBusy(false)}}
      }}
    />:null}
  </details>
}
