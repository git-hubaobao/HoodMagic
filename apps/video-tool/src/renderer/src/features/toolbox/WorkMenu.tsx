import { useId, useState } from 'react'
import { ActionMenu, type ActionMenuItem } from '../../components/ActionMenu'
import { ModalSurface } from '../../components/ModalSurface'
import './work-catalog.css'

export type WorkAction = 'trash' | 'restore' | 'purge'
type Props = {
  title: string
  language: 'zh' | 'en'
  disabled?: boolean
  trashed?: boolean
  open(): void
  extras?: ActionMenuItem[]
  choose(action: WorkAction): void
}
export function WorkMenu({title,language,disabled=false,trashed,open,extras=[],choose}:Props) {
  const zh = language === 'zh'
  return <ActionMenu iconOnly label={title + (zh ? ' · 更多' : ' · More')} disabled={disabled}
    items={trashed ? [
      {id:'restore',label:zh?'恢复':'Restore',onSelect:()=>choose('restore')},
      {id:'purge',label:zh?'彻底删除':'Delete permanently',danger:true,onSelect:()=>choose('purge')},
    ] : [
      {id:'open',label:zh?'打开':'Open',onSelect:open},
      ...extras,
      {id:'trash',label:zh?'移入回收站':'Move to trash',onSelect:()=>choose('trash')},
    ]}/>
}

export function WorkConfirmation({title,language,action,linked,execute,close}:{
  title:string; language:'zh'|'en'; action:WorkAction; linked?:boolean
  execute(operationId:string):Promise<void>; close():void
}) {
  const label = useId()
  const [operationId] = useState(()=>crypto.randomUUID())
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(false)
  const zh = language==='zh'
  const name = action==='restore' ? (zh?'恢复':'Restore') : action==='trash' ? (zh?'移入回收站':'Move to trash') : (zh?'彻底删除':'Delete permanently')
  const submit = async () => {
    setBusy(true)
    try { await execute(operationId); close() }
    catch { setError(true); setBusy(false) }
  }
  return <ModalSurface open portal labelledBy={label} backdropClassName="work-backdrop" surfaceClassName="work-confirm" onClose={()=>{if(!busy)close()}}>
    <h2 id={label}>{name}</h2>
    <strong>{title}</strong>
    <p>{linked ? (zh?'请先在画板中移除关联的剪辑节点。':'Remove the linked editing node from Canvas first.') :
      action==='purge' ? (zh?'工程与编辑历史将彻底删除，无法恢复。素材原件和已导出文件会保留。':'The project and its history will be permanently deleted. Source media and exports will be kept.') :
      action==='restore' ? (zh?'恢复后可继续编辑。':'Restore to continue editing.') : (zh?'可从所属工具的回收站恢复。':'You can restore this work from the tool’s trash.')}</p>
    {error && <p role="alert">{zh?'未确认操作。请刷新目录，检查版本或画板关联后重试。':'Action unconfirmed. Refresh and check for changes or Canvas links.'}</p>}
    <footer><button type="button" disabled={busy} onClick={close}>{zh?'取消':'Cancel'}</button>
      {!linked && <button type="button" className={action==='purge'?'work-danger':'primary-button'} disabled={busy} onClick={()=>void submit()}>{name}</button>}
    </footer>
  </ModalSurface>
}
