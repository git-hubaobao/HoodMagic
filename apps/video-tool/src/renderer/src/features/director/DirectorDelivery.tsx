import { useRef, useState } from 'react'
import { Film, PanelsTopLeft } from 'lucide-react'
import type { VideoToolApi } from '../../../../shared/video'
import type { DirectorExport } from '../../../../shared/workbench/director'
import type { StoryboardDocument, StoryboardCell } from '../../../../shared/workbench/storyboardContracts'
import { directorText, type DirectorLanguage } from './directorUi'
import { FormSelect } from '../../components/FormSelect'

type Api = Pick<VideoToolApi,'listEditProjects'|'listStoryboardBooks'|'prepareDirectorCanvasAsset'|'applyEditProjectCommand'|'getStoryboardBook'|'attachStoryboardDirectorExport'>
type Destination = {id:string; label:string; revision:number}
export async function sendDirectorClip(api: Api, exportId: string, project: Destination, operationId: string) {
  const { assetId } = await api.prepareDirectorCanvasAsset(exportId)
  const { receipt } = await api.applyEditProjectCommand({type:'appendAsset',assetId,operationId,editProjectId:project.id,expectedRevision:project.revision})
  if (receipt.editProjectId !== project.id || receipt.operationId !== operationId) throw new Error('director_receipt_invalid')
}
export async function sendDirectorStill(api: Api, exportId: string, cell: StoryboardCell, commandId: string) {
  const {bookId,rowId,columnId,cellId,valueRevision} = cell
  const receipt = await api.attachStoryboardDirectorExport({commandId,exportId,target:{bookId,rowId,columnId,cellId},expectedValueRevision:valueRevision,role:'reference_image'})
  if (receipt.bookId !== bookId || receipt.commandId !== commandId) throw new Error('director_receipt_invalid')
}
export function DirectorDelivery({api,job,language}:{api:Api; job:DirectorExport; language:DirectorLanguage}) {
  const t = directorText(language), video = job.kind === 'video'
  const [targets, setTargets] = useState<Destination[]>()
  const [target,setTarget] = useState<Destination>()
  const [book,setBook] = useState<StoryboardDocument>()
  const [cell,setCell] = useState<StoryboardCell>()
  const [busy,setBusy] = useState(false), [error,setError] = useState(false), [done,setDone] = useState(false)
  const pending = useRef<string | undefined>(undefined)
  const action = async (fn:()=>Promise<void>) => {
    if (busy) return
    setBusy(true); setError(false)
    try { await fn() } catch { setError(true) } finally { setBusy(false) }
  }
  const open = () => action(async()=>{
    if (video) setTargets((await api.listEditProjects()).map(item=>({id:item.id,label:item.name,revision:item.revision})))
    else {
      const books: Destination[] = []
      for (;;) {
        const page = await api.listStoryboardBooks({offset:books.length,limit:50})
        books.push(...page.items.map(item=>({id:item.bookId,label:item.title,revision:item.revision})))
        if (!page.items.length || books.length >= page.total) break
      }
      setTargets(books)
    }
  })
  const choose = (id: string) => action(async()=>{
    setBook(undefined); setCell(undefined); setTarget(undefined)
    const selected = targets?.find(item=>item.id===id)
    if (!selected) return
    if (!video) {
      const doc = await api.getStoryboardBook(selected.id)
      if (doc.book.bookId !== selected.id) throw new Error('director_target_missing')
      setBook(doc)
    }
    setTarget(selected)
  })
  const commit = () => action(async()=>{
    if (!target || !video && !cell) return
    pending.current ??= crypto.randomUUID()
    if (video) await sendDirectorClip(api,job.id,target,pending.current)
    else await sendDirectorStill(api,job.id,cell!,pending.current)
    setDone(true)
  })
  const cells = book?.cells.filter(c=>book.columns.some(col=>col.columnId===c.columnId && col.kind==='image' && !col.deletedAt))
  const label = (c:StoryboardCell) => {
    const row = book?.rows.find(r=>r.rowId===c.rowId)
    return [row?.shotNumber,row?.title,book?.columns.find(col=>col.columnId===c.columnId)?.title].filter(Boolean).join(' · ')
  }
  const title = video?t('送入剪辑','Send to editor'):t('用作分镜参考','Use in storyboard')
  if (done) return <span role="status">{t('已添加到','Added to')} {target?.label} {cell && label(cell)}</span>
  return <>
    {!targets ? <button type="button" disabled={busy} onClick={open}>{video?<Film size={14}/>:<PanelsTopLeft size={14}/>}{title}</button> :
      <div className="director-delivery">
        {targets.length ? <FormSelect aria-label={title} disabled={busy || !!pending.current} value={target?.id ?? ''} onChange={e=>choose(e.target.value)}>
          <option disabled value="">{video?t('选择剪辑工程','Choose project'):t('选择分镜本','Choose storyboard')}</option>
          {targets.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
        </FormSelect> : <span>{video?t('请先新建剪辑工程','Create an edit project first'):t('请先新建分镜本','Create a storyboard first')}</span>}
        {cells && (cells.length ? <FormSelect aria-label={t('镜头与画面列','Shot and image column')} disabled={busy || !!pending.current} value={cell?.cellId ?? ''} onChange={e=>setCell(cells.find(c=>c.cellId===e.target.value))}>
          <option disabled value="">{t('镜头与画面列','Shot and image column')}</option>
          {cells.map(c=><option key={c.cellId} value={c.cellId}>{label(c)}</option>)}
        </FormSelect> : <span>{t('没有可用的画面列','No image cells available')}</span>)}
        {target && <button type="button" disabled={busy || !video && !cell} onClick={commit}>{pending.current?t('重试同一请求','Retry same request'):video?t('追加到时间线','Append to timeline'):t('添加参考图','Add reference')}</button>}
        <button type="button" disabled={busy} onClick={()=>{setTargets(undefined);setCell(undefined);setBook(undefined);setTarget(undefined);setError(false);pending.current=undefined}}>{t('关闭','Close')}</button>
      </div>}
    {error && <span role="alert">{t('未确认结果。请检查目标版本后再试。','Result unconfirmed. Check the target before retrying.')}</span>}
  </>
}
