import { ArrowLeft, ImagePlus, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PhotoSummary } from '../../../../shared/photo-editor'
import type { VideoToolApi } from '../../../../shared/video'
import { ActionMenu } from '../../components/ActionMenu'
import { TextInputDialog } from '../../components/TextInputDialog'
import { useToolbox } from '../toolbox/useToolbox'
import { WorkConfirmation, WorkMenu } from '../toolbox/WorkMenu'
import './photo-directory.css'

export type PhotoDirectoryPosition = { query: string; top: number; focus?: string }
type Props = {
  api: VideoToolApi
  language: 'zh' | 'en'
  boardId: string | undefined
  position: PhotoDirectoryPosition
  onBack(): void
  onOpen(id: string): void
}

export function PhotoDirectory({api, language, boardId, position, onBack, onOpen}: Props) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [query, setQuery] = useState(position.query)
  const [trashed, setTrashed] = useState(false)
  const [items, setItems] = useState<PhotoSummary[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [rename, setRename] = useState<PhotoSummary>()
  const [move, setMove] = useState<PhotoSummary>()
  const grid = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const {catalog, pending, failure, refresh, open} = useToolbox({
    api, language, onBoard: () => {},
    onOpen: doc => {
      position.focus = doc.id
      position.query = items?.some(item => item.id === doc.id) ? query : ''
      position.top = grid.current?.scrollTop ?? 0
      onOpen(doc.id)
    },
  })
  const board = catalog?.project ? catalog.boards.find(b => b.id === (boardId ?? catalog.activeBoardId ?? catalog.boards[0]?.id)) : undefined
  const unavailable = failure || failed || (catalog && !catalog.available.includes('photocraft'))
  const busy = !!pending || !items || !catalog
  const needsBoard = !!catalog?.project && !board
  const docs = catalog?.documents.filter(doc => doc.pluginId === 'photocraft') ?? []
  const scope = new Set(docs.filter(doc => doc.boardId === board?.id).map(doc => doc.id))
  const visible = items?.filter(doc => (trashed || scope.has(doc.id))
    && doc.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  useEffect(() => {
    let current = true
    setFailed(false)
    setItems(undefined)
    void api.photoEditor.catalog({trashed}).then(value => {
      if (current) setItems(value)
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [api, attempt, trashed])

  useLayoutEffect(() => {
    const host = grid.current
    if (!position.focus || busy || unavailable) return
    if (host) host.scrollTop = position.top
    const button = host && Array.from(host.querySelectorAll<HTMLButtonElement>('[data-photo]')).find(el => el.dataset.photo === position.focus)
    const target = button ?? search.current
    target?.focus({preventScroll:true})
    button?.scrollIntoView({block:'nearest'})
    delete position.focus
  }, [busy, unavailable, position])

  function reload() {
    setAttempt(n => n + 1)
    void refresh()
  }
  function create() {
    if (busy || unavailable || needsBoard) return
    const titles = new Set(docs.map(doc => doc.title))
    const base = t('新建图片', 'New image')
    let title = base
    for (let n = 2; titles.has(title); n++) title = base + ' ' + n
    open({type:'canvasPlugin', action:'create', pluginId:'photocraft', operationId:crypto.randomUUID(), title,
      ...(board ? {boardId:board.id, expectedGraphRevision:board.revision} : {})})
  }
  const searchLabel = t('搜索图片', 'Search images')
  const refreshLabel = t('刷新图片', 'Refresh images')
  const resetTab = (trash: boolean) => {
    if (trash === trashed) return
    setQuery('')
    setItems(undefined)
    setTrashed(trash)
  }

  return <section className="photo-directory work-catalog">
    <header>
      <div className="workspace-page-heading">
        <button type="button" disabled={!!pending} onClick={onBack}><ArrowLeft size={16}/>{t('返回工具箱', 'Back to toolbox')}</button>
        <ImagePlus aria-hidden size={20}/><h1>{t('图片编辑', 'Image editor')}</h1>
      </div>
      {!trashed && <button type="button" className="primary-button photo-directory-create" disabled={busy || !!unavailable || needsBoard} onClick={create}>
        <span className="action-label"><Plus size={15}/>{t('新建图片', 'New image')}</span>
      </button>}
    </header>
    <div className="photo-directory-toolbar">
      <div className="work-tabs">
        <button type="button" aria-pressed={!trashed} disabled={!!pending} onClick={() => resetTab(false)}>{t('全部','All')}</button>
        <button type="button" aria-pressed={trashed} disabled={!!pending} onClick={() => resetTab(true)}><Trash2 size={14}/>{t('回收站','Trash')}</button>
      </div>
      <button className="icon-button" type="button" title={refreshLabel} aria-label={refreshLabel} disabled={!!pending} onClick={reload}><RefreshCw size={15}/></button>
      {catalog?.project && <span>{trashed ? t('当前工程','Current project') : board?.title ?? t('未关联画板','Unlinked works')}</span>}
      <label className="photo-directory-search"><Search size={15}/><input ref={search} type="search" value={query} maxLength={500} aria-label={searchLabel} placeholder={searchLabel} onChange={e=>setQuery(e.target.value)}/></label>
    </div>
    {needsBoard && !trashed && <p>{t('请在工具箱中选择画板后新建图片。','Choose a board in the toolbox to create images.')}</p>}
    {unavailable ? <p role="alert">{t('无法确认图片状态，请刷新后重试。','Could not confirm image status. Refresh and try again.')}</p>
      : !catalog || !visible ? <p role="status">{t('正在载入图片…','Loading images…')}</p>
      : !visible.length ? <p role="status">{query.trim() ? t('没有匹配的图片','No matching images') : trashed ? t('回收站为空','Trash is empty') : t('还没有图片','No images yet')}</p>
      : <div ref={grid} className="photo-directory-grid">
        {visible.map(doc => {
          const show = () => open({type:'canvasPlugin',action:'read',pluginId:'photocraft',id:doc.id})
          return <article className="photo-directory-card" key={doc.id}>
            <button className="photo-directory-open" type="button" data-photo={doc.id} onClick={show} disabled={busy || trashed} title={doc.title} aria-label={doc.title}>
              <span className="photo-directory-preview">{doc.preview ? <img src={doc.preview} alt="" loading="lazy"/> : <ImagePlus size={24}/>}</span>
              <h2>{doc.title}</h2>
              <small>{doc.width} × {doc.height} · {doc.layerCount} {t('个图层',doc.layerCount === 1 ? 'layer' : 'layers')}</small>
              <small>{new Date(doc.updatedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')}</small>
            </button>
            {trashed ? <ActionMenu iconOnly label={doc.title + t(' · 更多',' · More')} disabled={busy}
              items={[{id:'restore',label:t('恢复','Restore'),onSelect:()=>setMove(doc)}]}/>
              : <WorkMenu language={language} title={doc.title} disabled={busy} open={show}
                extras={[{id:'rename',label:t('重命名','Rename'),onSelect:()=>setRename(doc)}]} choose={()=>setMove(doc)}/>}
          </article>
        })}
      </div>}
    {rename && <TextInputDialog open title={t('重命名图片','Rename image')} label={t('图片名称','Image name')}
      initialValue={rename.title} submitLabel={t('保存','Save')} cancelLabel={t('取消','Cancel')}
      errorMessage={t('重命名失败，请检查名称或刷新后重试。','Could not rename. Check the name or refresh and try again.')}
      onClose={()=>setRename(undefined)} onSubmit={async title=>{
        await api.photoEditor.rename({id:rename.id,expectedRevision:rename.revision,operationId:crypto.randomUUID(),title})
        reload()
      }}/>}
    {move && <WorkConfirmation language={language} title={move.title} action={trashed?'restore':'trash'} close={()=>setMove(undefined)}
      execute={async operationId=>{
        await api.photoEditor.trash({id:move.id,expectedRevision:move.revision,operationId,restore:trashed})
        reload()
      }}/>}
  </section>
}
