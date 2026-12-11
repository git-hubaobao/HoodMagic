import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Film, Plus, Search, Trash2, MoreHorizontal, X } from 'lucide-react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/providerConfigurationV5Contracts'
import type { StoryboardBookPage, StoryboardBookSummary } from '../../../../shared/workbench/storyboardContracts'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { flushStoryboardBookHosts } from './storyboardHostSessions'
import { navigateWorkspace } from '../../app/workspaceNavigation'
import { PopoverSurface } from '../../components/PopoverSurface'
import { StoryboardCanvasTargetDialog } from './StoryboardCanvasTargetDialog'
import { ModalSurface } from '../../components/ModalSurface'
import { StoryboardSheet } from './StoryboardSheet'
import { storyboardError, storyboardText, type StoryboardLanguage } from './storyboardUi'
import { generationSourceFocus } from '../usage/GenerationSourceFocus'
import type { StoryboardCanvasTarget } from './StoryboardCanvasTargetDialog'
import { StoryboardPackageControls } from './StoryboardPackageControls'
import './storyboard.css'
export type StoryboardWorkspaceProps = Readonly<{
  api: VideoToolApi
  language: StoryboardLanguage
  catalog: ProviderRuntimeCatalogPublicDto
  targets?: readonly StoryboardCanvasTarget[] | undefined
  onOpenCanvas?: ((id: string) => Promise<void>) | undefined
  location?: Readonly<{ bookId: string; rowId?: string; sequence: number }> | undefined
  onActiveChange?: ((bookId: string | undefined) => void) | undefined
}>
export function StoryboardWorkspace({
  api,
  language,
  catalog,
  targets = [],
  onOpenCanvas,
  location,
  onActiveChange,
}: StoryboardWorkspaceProps) {
  const [bookId, setBookId] = useState<string>(),
    [focus, setFocus] = useState<Readonly<{ rowId: string; cellId?: string; sequence: number }>>()
  useEffect(() => { onActiveChange?.(bookId) }, [bookId, onActiveChange])
  useEffect(() => {
    if (location) {
      setBookId(location.bookId)
      setFocus(location.rowId ? { rowId: location.rowId, sequence: location.sequence } : undefined)
    }
  }, [location])
  useEffect(() => {
    const receive = () => {
      const request = generationSourceFocus.snapshot()
      if (request?.owner.kind === 'storyboard' && generationSourceFocus.matchesStoryboard(request.owner.bookId)) {
        setBookId(request.owner.bookId)
        setFocus({ rowId: request.owner.rowId, cellId: request.owner.cellId, sequence: request.sequence })
        generationSourceFocus.consume(request.sequence)
      }
    }
    receive()
    return generationSourceFocus.subscribe(receive)
  }, [])
  const select = async (id: string | undefined) => navigateWorkspace(() => setBookId(id))
  return bookId ? (
    <StoryboardSheet
      key={bookId}
      api={api}
      bookId={bookId}
      language={language}
      catalog={catalog}
      targets={targets}
      onOpenCanvas={onOpenCanvas}
      focus={focus}
      onBack={() => select(undefined)}
    />
  ) : (
    <StoryboardCatalog api={api} language={language} onOpen={select} targets={targets} onOpenCanvas={onOpenCanvas} />
  )
}
type CatalogAction =
  | {kind:'create';request:Parameters<VideoToolApi['createStoryboardBook']>[0];createdId?:string;submitted?:boolean}
  | {kind:'duplicate';request:Parameters<VideoToolApi['duplicateStoryboardBook']>[0];createdId?:string;prepared?:boolean;submitted?:boolean}
  | {kind:'trash';request:Parameters<VideoToolApi['trashStoryboardBook']>[0];completed?:boolean;prepared?:boolean;submitted?:boolean}
  | {kind:'purge';request:Parameters<VideoToolApi['purgeStoryboardBook']>[0];completed?:boolean;prepared?:boolean;submitted?:boolean}
type CatalogSession = {pending:{current:CatalogAction|undefined};gate:{current:boolean};error?:string|undefined;listeners:Set<()=>void>;releases:Set<()=>void>}
const catalogSessions=new WeakMap<VideoToolApi,CatalogSession>()
function catalogSession(api:VideoToolApi):CatalogSession {
  let session=catalogSessions.get(api)
  if(!session){session={pending:{current:undefined},gate:{current:false},listeners:new Set(),releases:new Set()};catalogSessions.set(api,session)}
  return session
}
function catalogAccepted(action:CatalogAction|undefined):boolean {return Boolean(action&&('completed' in action?action.completed:'createdId' in action&&action.createdId))}
function catalogUnconfirmed(action:CatalogAction|undefined):boolean {return Boolean(action?.submitted&&!catalogAccepted(action))}
function catalogBlocksLeaving(session:CatalogSession):boolean {
  // Preflight may be waiting on another host before Main receives the action.
  // An accepted action may navigate to its result while its own view is still busy.
  return session.gate.current&&!catalogAccepted(session.pending.current)||catalogUnconfirmed(session.pending.current)
}
function StoryboardCatalog({
  api,
  language,
  onOpen,
  targets=[],
  onOpenCanvas,
}: Readonly<{ api: VideoToolApi; language: StoryboardLanguage; onOpen(id: string): Promise<void>;targets?:readonly StoryboardCanvasTarget[];onOpenCanvas?:((id:string)=>Promise<void>)|undefined }>) {
  const session=useMemo(()=>catalogSession(api),[api])
  const t = storyboardText(language),
    [search, setSearch] = useState(''),
    [trash, setTrash] = useState(false)
  const [page, setPage] = useState<StoryboardBookPage>(),
    [error, setError] = useState<string|undefined>(session.error),
    [busy, setBusy] = useState(session.gate.current)
  const [confirm, setConfirm] = useState<StoryboardBookSummary>()
  const [confirmPurge, setConfirmPurge] = useState(false)
  const [canvasBook,setCanvasBook]=useState<string>()
  const epoch = useRef(0),
    live = useRef(true),
    gate = session.gate
  const pending = session.pending
  const confirmTitleId = useId()
  const newBookButton = useRef<HTMLButtonElement>(null)
  const load = async () => {
    const token = ++epoch.current
    try {
      const next = await api.listStoryboardBooks({ search, trash, limit: 100, offset: 0 })
      if (live.current && token === epoch.current) setPage(next)
    } catch (failure) {
      if (live.current && token === epoch.current) {session.error=storyboardError(failure, language);setError(session.error)}
    }
  }
  const loadRef = useRef(load)
  loadRef.current = load
  // biome-ignore lint/correctness/useExhaustiveDependencies: Search and trash are query keys for the latest ref-owned loader.
  useEffect(() => {
    live.current = true
    void loadRef.current()
    const stop = api.onStoryboardChanged(() => {
      void loadRef.current()
    })
    return () => {
      live.current = false
      epoch.current++
      stop()
    }
  }, [api, search, trash])
  useEffect(()=>{
    const refresh=()=>{setBusy(session.gate.current);setError(session.error)}
    session.listeners.add(refresh)
    const prepare=async()=>{if(catalogBlocksLeaving(session))throw new Error('storyboard_catalog_operation_unconfirmed')}
    const unregister=workspaceLeaveBarrier.register({id:'storyboard-catalog:'+crypto.randomUUID(),prepare})
    return()=>{session.listeners.delete(refresh);if(catalogBlocksLeaving(session))session.releases.add(unregister);else unregister()}
  },[session])
  const announce=()=>{for(const listener of session.listeners)listener()}
  const mutate = async (operation: CatalogAction) => {
    if (gate.current) return
    gate.current = true
    session.error=undefined
    pending.current ??= operation
    announce()
    try {
      const current=pending.current
      if(current.kind==='create'){
        if(!current.createdId){current.submitted=true;current.createdId=(await api.createStoryboardBook(current.request)).book.bookId}
        await onOpen(current.createdId)
      }else if(current.kind==='duplicate'){
        if(!current.prepared){await flushStoryboardBookHosts(current.request.bookId);current.prepared=true}
        if(!current.createdId){current.submitted=true;current.createdId=(await api.duplicateStoryboardBook(current.request)).book.bookId}
        await onOpen(current.createdId)
      }else{
        if(!current.prepared){
          await flushStoryboardBookHosts(current.request.bookId)
          // Recycle uses the post-save revision. Purge retains its trash-list summary revision:
          // ordinary document reads reject trashed books, and Main guards purge against later changes.
          if(current.kind==='trash'&&!current.request.restore){const book=await api.getStoryboardBook(current.request.bookId);current.request={...current.request,expectedRevision:book.book.revision}}
          current.prepared=true
        }
        if(!current.completed){current.submitted=true;if(current.kind==='purge')await api.purgeStoryboardBook(current.request);else await api.trashStoryboardBook(current.request);current.completed=true}
      }
      pending.current = undefined
      if(live.current)setConfirm(undefined)
      await loadRef.current()
    } catch (failure) {
      const code=typeof failure==='object'&&failure&&'code' in failure?failure.code:undefined
      if(!catalogAccepted(pending.current)&&['storyboard_input_invalid','storyboard_revision_conflict','storyboard_owner_invalid','storyboard_book_unavailable','storyboard_book_in_use','storyboard_generation_pending','storyboard_purge_requires_trash','storyboard_purge_generation_active','storyboard_purge_canvas_referenced','storyboard_purge_canvas_unverified','storyboard_purged'].includes(String(code)))pending.current=undefined
      session.error=storyboardError(failure, language)
    } finally {
      gate.current = false
      announce()
      if(!catalogUnconfirmed(pending.current)){for(const release of session.releases)release();session.releases.clear()}
      if (live.current && !pending.current && confirm) requestAnimationFrame(() => newBookButton.current?.focus({ preventScroll: true }))
    }
  }
  const create = () => {
    void mutate({kind:'create',request:{commandId:crypto.randomUUID(),title:t('新分镜本','New storyboard')}})
  }
  const copy = (book: StoryboardBookSummary) => {
    void mutate({kind:'duplicate',request:{commandId:crypto.randomUUID(),bookId:book.bookId,title:book.title+t(' 副本',' copy')}})
  }
  const trashBook = (book: StoryboardBookSummary) => {
    if(confirmPurge)void mutate({kind:'purge',request:{commandId:crypto.randomUUID(),bookId:book.bookId,expectedRevision:book.revision}})
    else void mutate({kind:'trash',request:{commandId:crypto.randomUUID(),bookId:book.bookId,expectedRevision:book.revision,restore:trash}})
  }
  return (
    <section className="storyboard-workspace">
      <header className="storyboard-header">
        <div className="workspace-page-heading">
          <Film size={20} />
          <h1>{t('分镜本', 'Storyboards')}</h1>
        </div>
        <div className="storyboard-actions">
          <StoryboardPackageControls
            api={api}
            language={language}
            onImported={async (ids) => {
              if (ids[0]) await onOpen(ids[0])
              else await load()
            }}
          />
          <button type="button" ref={newBookButton} className="primary-button" disabled={busy || Boolean(pending.current)} onClick={create}>
            <Plus size={16} />
            {t('新建分镜本', 'New storyboard')}
          </button>
        </div>
      </header>
      <div className="storyboard-toolbar">
        <button type="button" aria-pressed={!trash} disabled={Boolean(pending.current)} onClick={() => setTrash(false)}>
          {t('全部分镜本', 'All storyboards')}
        </button>
        <button type="button" aria-pressed={trash} disabled={Boolean(pending.current)} onClick={() => setTrash(true)}>
          <Trash2 size={14} />
          {t('回收站', 'Recycle bin')}
        </button>
        <label className="storyboard-search">
          <Search size={15} />
          <input
            aria-label={t('搜索分镜本', 'Search storyboards')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>
      {error && !confirm ? (
        <div role="alert" className="storyboard-error">
          {error}
          {pending.current ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void mutate(pending.current!)
              }}
            >
              {t('核对并恢复原操作', 'Recover original action')}
            </button>
          ) : null}
        </div>
      ) : null}
      {!page ? (
        <output>{t('正在读取…', 'Loading…')}</output>
      ) : !page.items.length ? (
        <div className="storyboard-empty">
          <Film size={42} />
          <h2>
            {trash ? t('回收站为空', 'Recycle bin is empty') : t('把故事变成可执行的镜头', 'Turn a story into shots')}
          </h2>
          <p>
            {t(
              '无需先配置模型，即可创建、编辑和组织分镜。',
              'Create and organize a storyboard before configuring any model.',
            )}
          </p>
        </div>
      ) : (
        <div className="storyboard-books">
          {page.items.map((book) => (
            <article key={book.bookId} className="storyboard-book">
              <button
                type="button"
                className="storyboard-book-open"
                disabled={trash || busy || Boolean(pending.current)}
                onClick={() => {
                  void onOpen(book.bookId).catch((f) => setError(storyboardError(f, language)))
                }}
              >
                <div className="storyboard-book-cover">
                  {book.cover?.previewUrl ? book.cover.mediaKind==='video'?<video src={book.cover.previewUrl} muted preload="metadata" aria-label={book.title+t('预览',' preview')}/>:<img src={book.cover.previewUrl} alt="" /> : <span>{t('添加分镜画面后显示预览','Add a storyboard image to show a preview')}</span>}
                </div>
                <div className="storyboard-book-info"><h2>{book.title}</h2><div className="storyboard-book-facts"><span>{book.rowCount} {t('个镜头', 'shots')}</span></div></div>
              </button>
              <footer>
                <small>{new Date(book.updatedAt).toLocaleString(language)}</small>
                <StoryboardBookActions label={book.title} language={language} disabled={busy||Boolean(pending.current)}>
                  {!trash?<button type="button" onClick={()=>copy(book)}>{t('复制','Duplicate')}</button>:null}
                  {!trash&&onOpenCanvas?<button type="button" onClick={()=>setCanvasBook(book.bookId)}>{t('添加到画板','Add to Canvas')}</button>:null}
                  <button type="button" onClick={()=>{setConfirmPurge(false);setConfirm(book)}}>{trash?t('恢复','Restore'):t('移入回收站','Recycle')}</button>
                  {trash?<button type="button" className="storyboard-danger" onClick={()=>{setConfirmPurge(true);setConfirm(book)}}>{t('彻底删除','Delete permanently')}</button>:null}
                </StoryboardBookActions>
              </footer>
            </article>
          ))}
        </div>
      )}
      {page && page.total > page.items.length ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const token = ++epoch.current
            void api
              .listStoryboardBooks({ search, trash, offset: page.items.length, limit: 100 })
              .then((next) => {
                if (live.current && token === epoch.current)
                  setPage({ total: next.total, items: [...page.items, ...next.items] })
              })
              .catch((f) => setError(storyboardError(f, language)))
          }}
        >
          {t('载入更多', 'Load more')} ({page.items.length}/{page.total})
        </button>
      ) : null}
      {canvasBook&&onOpenCanvas?<StoryboardCanvasTargetDialog api={api} bookId={canvasBook} rowIds={[]} targets={targets} language={language} flush={()=>flushStoryboardBookHosts(canvasBook)} onClose={()=>setCanvasBook(undefined)} onOpenCanvas={onOpenCanvas}/>:null}
      {confirm ? (
        <ModalSurface
          open
          portal
          role="alertdialog"
          labelledBy={confirmTitleId}
          backdropClassName="modal-backdrop"
          surfaceClassName="storyboard-confirm"
          onClose={() => { if (!gate.current && !pending.current) setConfirm(undefined) }}
        >
          <header>
            <h2 id={confirmTitleId}>{confirmPurge?t('彻底删除分镜本','Delete storyboard permanently'):trash ? t('恢复分镜本', 'Restore storyboard') : t('移入回收站', 'Move to recycle bin')}</h2>
            <button type="button" className="icon-button" aria-label={t('关闭', 'Close')} disabled={busy || Boolean(pending.current)} onClick={() => setConfirm(undefined)}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="storyboard-confirm-body">
            <strong>{confirm.title}</strong>
            <p>
              {confirmPurge?t(
                '将永久删除此分镜本及其草稿，无法恢复。已生成的内容和媒体原件会保留。',
                'This storyboard and its drafts will be permanently deleted. Generated content and media originals will be kept.',
              ):trash?t(
                '恢复后，可在全部分镜本中继续编辑。',
                'Restore this storyboard to continue editing it in All storyboards.',
              ):t(
                '移入回收站后可随时恢复，已生成的内容和媒体原件会保留。',
                'You can restore this storyboard from the recycle bin. Generated content and media originals will be kept.',
              )}
            </p>
            {error ? <p role="alert">{error}</p> : null}
          </div>
          <footer>
            <button type="button" className="secondary-button" disabled={busy || Boolean(pending.current)} onClick={() => setConfirm(undefined)}>
              {t('取消', 'Cancel')}
            </button>
            <button type="button" className={confirmPurge ? 'storyboard-confirm-danger' : 'primary-button'} disabled={busy} onClick={() => trashBook(confirm)}>
              {pending.current ? t('核对并恢复原操作', 'Recover original action') : confirmPurge?t('彻底删除','Delete permanently'):trash ? t('恢复', 'Restore') : t('移入回收站', 'Recycle')}
            </button>
          </footer>
        </ModalSurface>
      ) : null}
    </section>
  )
}


function StoryboardBookActions({label,language,disabled,children}:Readonly<{label:string;language:StoryboardLanguage;disabled:boolean;children:import('react').ReactNode}>){
  const [open,setOpen]=useState(false),anchor=useRef<HTMLButtonElement>(null),t=storyboardText(language)
  return <><button type="button" ref={anchor} disabled={disabled} aria-label={label+' · '+t('更多','More')} aria-expanded={open} onClick={()=>setOpen(!open)}><MoreHorizontal size={16}/></button>{open?<PopoverSurface anchor={anchor} className="storyboard-menu" label={label} onClose={()=>setOpen(false)}><div onClick={()=>{anchor.current?.focus({preventScroll:true});setOpen(false)}}>{children}</div></PopoverSurface>:null}</>
}
