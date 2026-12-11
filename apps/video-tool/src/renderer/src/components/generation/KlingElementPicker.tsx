import { useEffect, useRef, useState } from 'react'
import type { KlingElementApi, KlingElementResourceList } from '../../../../shared/ipc/klingElements'
export type KlingElementSelection = Readonly<{ receiptId: string; alias: string }>
export function KlingElementPicker({ api, modelConfigId, value = [], onChange, maxCount = 10, disabled = false, allowVideo = false, aliasPrefix = 'element', chinese = true }: {
  api: Pick<KlingElementApi,'listKlingElements'|'syncKlingElements'>
  modelConfigId: string
  value?: readonly KlingElementSelection[] | undefined
  onChange(value: readonly KlingElementSelection[]): void
  maxCount?: number
  disabled?: boolean
  allowVideo?: boolean
  aliasPrefix?: 'element' | 'object'
  chinese?: boolean
}) {
  const [snapshot,setSnapshot] = useState<KlingElementResourceList>(), [busy,setBusy] = useState(false), [error,setError] = useState('')
  const epoch=useRef(0), activeModel=useRef(modelConfigId), snapshotModel=useRef<string|undefined>(undefined), busyRef=useRef(false)
  if (activeModel.current!==modelConfigId) { activeModel.current=modelConfigId; epoch.current++; snapshotModel.current=undefined; busyRef.current=false }
  useEffect(() => { setSnapshot(undefined); setBusy(false); setError(''); return () => { epoch.current++; busyRef.current=false } },[modelConfigId])
  const read = async (remote?: 'custom'|'official') => {
    if (busyRef.current || disabled || !modelConfigId) return
    const current=epoch.current; busyRef.current=true; setBusy(true); setError('')
    try {
      const local=await api.listKlingElements({modelConfigId})
      if (current!==epoch.current) return
      const next=remote ? await api.syncKlingElements({modelConfigId,expectedScope:local.scope,kind:remote,page:1}) : local
      if (current===epoch.current) { snapshotModel.current=modelConfigId; setSnapshot(next) }
    } catch { if(current===epoch.current)setError(chinese?'主体资源不可用，请检查当前账号并在模型设置中管理。':'Subject resources are unavailable. Check the account and manage resources in model settings.') }
    finally { if(current===epoch.current) { busyRef.current=false; setBusy(false) } }
  }
  const currentSnapshot=snapshotModel.current===modelConfigId?snapshot:undefined
  const available=currentSnapshot?.resources.filter(item=>item.state==='ready'&&!item.stale&&(allowVideo||item.referenceType==='image_refer'))??[]
  const choose = (id: string) => {
    if (value.some(item=>item.receiptId===id)) onChange(value.filter(item=>item.receiptId!==id))
    else if(value.length<maxCount) {
      let index=1
      while(value.some(item=>item.alias===aliasPrefix+'_'+index))index++
      onChange([...value,{receiptId:id,alias:aliasPrefix+'_'+index}])
    }
  }
  return <fieldset disabled={disabled||busy}>
    <legend>{chinese?'持久主体引用':'Persistent subject references'}</legend>
    <p>{chinese?'仅选择同一账号下已验证的主体。引用会随参数保存，发送生成前再次核对账号与状态。':'Select verified subjects from the same account. References are saved with parameters and rechecked before generation.'}</p>
    <button type="button" onClick={()=>void read()}>{chinese?'读取本地主体':'Read local subjects'}</button>
    <button type="button" onClick={()=>void read('custom')}>{chinese?'同步自定义主体（联网）':'Sync custom subjects (online)'}</button>
    <button type="button" onClick={()=>void read('official')}>{chinese?'同步官方主体（联网）':'Sync official subjects (online)'}</button>
    {error?<p role="alert">{error}</p>:null}
    {available.map(item=><label key={item.receiptId}><input type="checkbox" checked={value.some(selected=>selected.receiptId===item.receiptId)} disabled={value.length>=maxCount&&!value.some(selected=>selected.receiptId===item.receiptId)} onChange={()=>choose(item.receiptId)}/>{item.name}</label>)}
    {value.map((item,index)=><div key={item.receiptId}>
      <span>{currentSnapshot?.resources.find(resource=>resource.receiptId===item.receiptId)?.name??(chinese?'保留的主体引用':'Retained subject reference')} · {index+1}</span>
      <label>{chinese?'提示词别名':'Prompt alias'}<input value={item.alias} maxLength={64} pattern="[A-Za-z][A-Za-z0-9_]*" onChange={event=>onChange(value.map((entry,i)=>i===index?{...entry,alias:event.target.value}:entry))}/></label>
      <span>{'<<<'+item.alias+'>>>'}</span><button type="button" onClick={()=>onChange(value.filter((_entry,i)=>i!==index))}>{chinese?'移除':'Remove'}</button>
    </div>)}
    <p>{chinese?`最多 ${maxCount} 个主体；更多资源和创建入口在模型设置中。换账号不会自动替换保留的引用。`:`Up to ${maxCount} subjects. Manage additional resources in model settings. Changing accounts does not replace retained references.`}</p>
  </fieldset>
}
