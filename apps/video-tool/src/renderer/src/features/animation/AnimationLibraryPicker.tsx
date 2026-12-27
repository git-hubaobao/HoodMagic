import { useEffect, useId, useState } from 'react'
import { Film, ImagePlus, Music, RefreshCw, X } from 'lucide-react'
import type { LibraryOriginalSelection, LibraryPage, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { ModalSurface } from '../../components/ModalSurface'
import './animation-library-picker.css'

export type AnimationLibrary = Pick<WorkbenchLibraryApi,'listWorkbenchLibrary'>

export function AnimationLibraryPicker({ library, language, audioOnly, imageOnly = false, onChoose, onClose }: {
  library: AnimationLibrary
  language: 'zh'|'en'
  audioOnly: boolean
  imageOnly?: boolean
  onChoose: (selection:LibraryOriginalSelection)=>Promise<void>
  onClose: ()=>void
}) {
  const t=(zh:string,en:string)=>language==='zh'?zh:en
  const label=useId()
  const [search,setSearch]=useState('')
  const [pages,setPages]=useState<string[]>([])
  const [page,setPage]=useState<LibraryPage>()
  const [failure,setFailure]=useState<'load'|'save'>()
  const [saving,setSaving]=useState(false)
  useEffect(()=>{
    let active=true
    setPage(undefined)
    setFailure(undefined)
    const cursor=pages.at(-1)
    const timer=setTimeout(()=>{
      void library.listWorkbenchLibrary({scope:{kind:'local'},recursive:true,search:search.trim(),limit:50,
        ...(audioOnly?{category:'audio'}:imageOnly?{category:'image'}:{}),...(cursor?{cursor}:{})})
        .then(result=>{if(active)setPage(result)},()=>{if(active)setFailure('load')})
    },150)
    return ()=>{active=false;clearTimeout(timer)}
  },[search,pages,library,audioOnly,imageOnly])
  const rows=page?.items.filter(({entry,placement})=>placement.scope.kind==='local' && !placement.deletedAt &&
    entry.availability==='available' && entry.source.kind==='managed_file' && (!audioOnly || entry.contentKind==='audio') && (!imageOnly || entry.contentKind==='image') &&
    /^(image\/(png|jpeg|webp)|video\/mp4|audio\/(mpeg|wav|x-wav|mp4|ogg))$/u.test(entry.mimeType??'') &&
    (entry.sizeBytes??0)<=256*1024**2)
  const choose=async ({entry,placement}:LibraryPage['items'][number])=>{
    setSaving(true)
    try {
      await onChoose({entryId:entry.id,placementId:placement.id,expectedEntryRevision:entry.revision,expectedPlacementRevision:placement.revision})
      onClose()
    } catch {setSaving(false);setFailure('save')}
  }
  const close=t('关闭','Close')
  const reload=t('刷新','Refresh')
  return <ModalSurface portal open labelledBy={label} backdropClassName="" surfaceClassName="animation-library-picker" onClose={()=>{if(!saving)onClose()}}>
    <header><h2 id={label}>{imageOnly?t('选图作为新版本','Import image as a new revision'):audioOnly?t('选择本地音频','Choose local audio'):t('选择本地素材','Choose local media')}</h2>
      <button type="button" title={close} aria-label={close} disabled={saving} onClick={onClose}><X size={16}/></button></header>
    <div><input type="search" autoFocus placeholder={t('搜索素材库','Search assets')} aria-label={t('搜索素材库','Search assets')}
      disabled={saving} value={search} onChange={e=>{setSearch(e.target.value);setPages([])}}/>
      <button type="button" title={reload} aria-label={reload} disabled={saving} onClick={()=>setPages([])}><RefreshCw size={15}/></button></div>
    <section aria-busy={saving || (!page && !failure)}>
      {failure && <p role="alert">{failure==='load'?t('素材库读取失败','Cannot load assets'):t('未能确认导入，请刷新素材和工程版本。','Import unconfirmed. Refresh the media and project revision.')}</p>}
      {!page && !failure && <p role="status">{t('正在读取…','Loading…')}</p>}
      {rows?.length===0 && <div>
        <p>{search.trim() ? t('没有匹配的可用素材','No matching media') : page?.items.length
          ? t('本页没有支持的本地原件，单个文件需在 256 MB 以内。','No supported local originals on this page. File limit 256 MB.')
          : audioOnly ? t('本地音频库为空','No local audio') : t('本地素材库为空','No local media')}</p>
        {search.trim() ? <button type="button" onClick={()=>{setSearch('');setPages([])}}>{t('清除搜索','Clear search')}</button> :
          <button type="button" onClick={onClose}>{t('返回图层与素材','Back to layers and assets')}</button>}
      </div>}
      {rows?.map(row=>{
        const Icon=row.entry.contentKind==='audio'?Music:row.entry.contentKind==='video'?Film:ImagePlus
        return <button type="button" disabled={saving || !!failure} key={row.placement.id} onClick={()=>void choose(row)}>
          <Icon size={16}/><span>{row.entry.title}</span><small>{row.entry.mimeType}</small>
        </button>
      })}
    </section>
    {(!!pages.length || page?.nextCursor) && <footer>
      <button type="button" disabled={saving || !pages.length} onClick={()=>setPages(pages.slice(0,-1))}>{t('上一页','Previous')}</button>
      <span>{pages.length+1}</span>
      <button type="button" disabled={saving || !page?.nextCursor} onClick={()=>{if(page?.nextCursor)setPages([...pages,page.nextCursor])}}>{t('下一页','Next')}</button>
    </footer>}
  </ModalSurface>
}
