import { WorkMenu, WorkConfirmation, type WorkAction } from '../toolbox/WorkMenu'
import { ArrowLeft, Trash2, Plus, RefreshCw, Scissors, Search } from 'lucide-react'
import { type FormEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { SelectMenu } from '../../components/SelectMenu'
import { ModalSurface } from '../../components/ModalSurface'
import { createDirectoryCoverCache, DirectoryProjectCover, type DirectoryCoverReader } from './DirectoryProjectCover'
import { useVideoEditingCatalog, useVideoEditingCreate } from './useVideoEditingDirectory'
import { filterDirectoryProjects, formatDirectoryDuration, projectDirectoryFacts } from './videoEditingDirectoryModel'
import './video-editing-directory.css'

type DirectoryProps = Readonly<{
  api: EditProjectIpcApi
  language: 'en' | 'zh'
  active: boolean
  currentProjectId?: string | undefined
  onReturn?: (() => void) | undefined
  onOpen: (id: string) => void
}>
type Label = (en: string, zh: string) => string
type FocusTarget = { id: string } | 'search' | 'new'

export function VideoEditingDirectory({ api, language, active, currentProjectId, onOpen, onReturn }: DirectoryProps) {
  const t: Label = (en, zh) => language === 'zh' ? zh : en
  const catalog = useVideoEditingCatalog(api, active)
  const [trash,setTrash] = useState(false)
  const [choice,choose] = useState<{project:EditProject; action:WorkAction}>()
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<string>()
  const [sort, setSort] = useState('updated')
  const projects = useMemo(() => {
    const items = filterDirectoryProjects(catalog.projects, query).filter(p=>!!p.deletedAt===trash)
    return sort === 'title' ? items.sort((a,b) => a.name.localeCompare(b.name,language,{numeric:true})) : items
  }, [catalog.projects, query, sort, language, trash])
  const coverReader = useMemo(() => createDirectoryCoverCache(api), [api])
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' }), [language])
  const titleId = useId()
  const dialogId = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const openerRef = useRef<HTMLButtonElement>(null)
  const newRef = useRef<HTMLButtonElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const scrollTop = useRef(0)
  const returnTarget = useRef<FocusTarget>('search')
  const wasActive = useRef(active)
  const pendingOpen = useRef<string>(undefined)
  const pendingFocus = useRef<string>(undefined)

  const open = (id: string) => {
    if (gridRef.current) scrollTop.current = gridRef.current.scrollTop
    returnTarget.current = { id }
    pendingOpen.current = id
    onOpen(id)
  }
  const create = useVideoEditingCreate(api, active, catalog.publish, (id, shouldOpen) => {
    setDraft(undefined)
    setTrash(false)
    if (shouldOpen) open(id)
  })

  useLayoutEffect(() => {
    if (active) return
    // An external editor entry has no card click; use its exact ID. When this
    // directory just requested navigation, do not replace it with stale props.
    if (currentProjectId && (!pendingOpen.current || currentProjectId === pendingOpen.current)) {
      returnTarget.current = { id: currentProjectId }
    }
    pendingOpen.current = undefined
    setDraft(undefined)
  }, [active, currentProjectId])

  useLayoutEffect(() => {
    const returning = active && !wasActive.current
    wasActive.current = active
    if (!returning) return
    if (gridRef.current) gridRef.current.scrollTop = scrollTop.current
    const target = returnTarget.current
    const button = typeof target === 'object' ? buttons.current.get(target.id) : target === 'new' ? newRef.current : searchRef.current
    pendingFocus.current = !button && typeof target === 'object' ? target.id : undefined
    const focusTarget = button ?? searchRef.current ?? newRef.current
    focusTarget?.focus({ preventScroll: true })
    // ModalSurface returns focus to its opener on the next frame. If an editor
    // round trip has already restored the card, keep the card as focus owner.
    const previousOpener = openerRef.current
    const frame = requestAnimationFrame(() => {
      const focused = focusTarget?.ownerDocument.activeElement
      if (focused === previousOpener || focused === focusTarget?.ownerDocument.body) focusTarget?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [active])
  useLayoutEffect(() => {
    if (!active || !pendingFocus.current) return
    const id = pendingFocus.current
    const button = projects.some(project => project.id === id) ? buttons.current.get(id) : undefined
    if (button || catalog.loaded || catalog.failed) pendingFocus.current = undefined
    // A cold external entry can return before the first directory read. Do
    // not steal focus if someone has already moved it or started searching.
    if (button && button.ownerDocument.activeElement === searchRef.current) button.focus({ preventScroll: true })
  }, [active, catalog.loaded, catalog.failed, projects])

  const showCreate = (opener: HTMLButtonElement) => {
    returnTarget.current = 'new'
    openerRef.current = opener
    setDraft(create.retryName ?? t('Untitled edit', '未命名剪辑'))
  }
  const dialogOpen = active && draft !== undefined
  useLayoutEffect(() => { if (dialogOpen) nameRef.current?.select() }, [dialogOpen])
  const validName = Boolean(draft?.trim()) && !/\p{Cc}/u.test(draft ?? '')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (draft !== undefined && validName) create.submit(draft)
  }

  return <section className="edit-directory work-catalog" aria-labelledby={titleId} hidden={!active}>
    <header className="edit-directory-header">
      <div className="workspace-page-heading">{onReturn && <button type="button" className="ghost-button" disabled={create.creating} onClick={onReturn}><ArrowLeft size={16}/>{t('Back to toolbox','返回工具箱')}</button>}<Scissors size={20} aria-hidden="true" /><h1 id={titleId}>{t('Video editing', '视频剪辑')}</h1></div>
      <button type="button" ref={newRef} className="primary-button" disabled={create.creating} onClick={event => showCreate(event.currentTarget)}>
        <span className="action-label"><Plus size={15} aria-hidden="true" />{t('New project', '新建工程')}</span>
      </button>
    </header>
    <div className="edit-directory-toolbar">
      <div className="work-tabs">
        <button type="button" aria-pressed={!trash} onClick={()=>setTrash(false)}>{t('All','全部')}</button>
        <button type="button" aria-pressed={trash} onClick={()=>setTrash(true)}><Trash2 size={14}/>{t('Trash','回收站')}</button>
      </div>
      <SelectMenu ariaLabel={t('Sort projects','工程排序')} value={sort} onChange={setSort}
        options={[{value:'updated',label:t('Recently updated','最近修改')},{value:'title',label:t('Name','名称')}]}/>
      <label className="edit-directory-search">
        <Search size={14} aria-hidden="true" />
        <input ref={searchRef} type="search" aria-label={t('Search projects', '搜索工程')} placeholder={t('Search projects', '搜索工程')}
          value={query} maxLength={500} onFocus={() => { returnTarget.current = 'search' }}
          onChange={event => { pendingFocus.current = undefined; setQuery(event.target.value); scrollTop.current = 0; if (gridRef.current) gridRef.current.scrollTop = 0 }} />
      </label>
      <button type="button" className="edit-directory-refresh" aria-label={t('Refresh projects', '刷新工程')} title={t('Refresh projects', '刷新工程')} onClick={catalog.refresh}>
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {catalog.failed && <p className="edit-directory-error" role="alert">{t('Could not read projects. Use Refresh projects to try again.', '读取工程失败，请刷新重试。')}</p>}
    {catalog.loading && <output className={projects.length ? 'edit-directory-visually-hidden' : 'edit-directory-empty'}>{t('Loading projects…', '正在读取工程…')}</output>}
    {!catalog.loading && !catalog.failed && catalog.loaded && !projects.length && <div className="edit-directory-empty">
      <Scissors size={44} aria-hidden="true" />
      <h2>{query.trim() ? t('No matching projects', '没有匹配的工程') : trash ? t('Trash is empty','回收站为空') : t('No editing projects yet', '还没有剪辑工程')}</h2>
      {query.trim() && <button type="button" className="ghost-button" onClick={()=>{setQuery('');searchRef.current?.focus()}}>{t('Clear search','清除搜索')}</button>}
    </div>}
    <div ref={gridRef} className="edit-directory-grid" hidden={!projects.length}
      onScroll={event => { if (active && projects.length) scrollTop.current = event.currentTarget.scrollTop }}>
      {projects.map(project => <ProjectCard key={project.id} {...{ project, active, t, coverReader, dateFormat, open, language, choose }}
        buttonRef={element => { if (element) buttons.current.set(project.id, element); else buttons.current.delete(project.id) }} />)}
    </div>
    {active && choice && <WorkConfirmation title={choice.project.name} language={language} action={choice.action}
      linked={!!choice.project.canvas} close={()=>{choose(undefined);catalog.refresh()}}
      execute={async operationId=>{
        if (!api.changeEditProjectState) throw new Error('unavailable')
        await api.changeEditProjectState({operationId,action:choice.action,editProjectId:choice.project.id,expectedRevision:choice.project.revision})
      }}/>}
    <ModalSurface open={dialogOpen} portal labelledBy={dialogId} openerRef={openerRef} initialFocusRef={nameRef}
      backdropClassName="edit-directory-dialog-backdrop" surfaceClassName="edit-directory-dialog"
      onClose={() => { if (!create.creating) setDraft(undefined) }}>
      <form onSubmit={submit}>
        <h2 id={dialogId}>{t('New project', '新建工程')}</h2>
        <label>{t('Project name', '工程名称')}
          <input ref={nameRef} value={draft ?? ''} maxLength={500} readOnly={create.creating} onChange={event => setDraft(event.target.value)} />
        </label>
        {create.failed && <p role="alert">{t('Creation could not be confirmed. Retry with the same name to avoid creating a duplicate.', '未能确认创建结果。请用同一工程名重试，避免重复创建。')}</p>}
        <footer>
          <button type="button" disabled={create.creating} onClick={() => setDraft(undefined)}>{t('Cancel', '取消')}</button>
          <button type="submit" className="primary-button" disabled={create.creating || !validName}>
            {create.creating ? t('Creating…', '正在创建…') : create.failed && draft?.trim() === create.retryName ? t('Retry creation', '重试创建') : t('Create project', '创建工程')}
          </button>
        </footer>
      </form>
    </ModalSurface>
  </section>
}

function ProjectCard({ project, active, t, coverReader, dateFormat, open, buttonRef, language, choose }: {
  language:'zh'|'en'; choose(value:{project:EditProject;action:WorkAction}):void
  project: EditProject; active: boolean; t: Label; coverReader: DirectoryCoverReader; dateFormat: Intl.DateTimeFormat;
  open: (id: string) => void; buttonRef: (element: HTMLButtonElement | null) => void
}) {
  const { clips, durationMs, cover } = useMemo(() => projectDirectoryFacts(project), [project])
  const factsId = useId()
  const buttonId = useId()
  const options = { active:active && !project.deletedAt, read: coverReader, label: t }
  const modified = new Date(project.updatedAt)
  return <article className="edit-directory-card" data-project-id={project.id}>
    <button type="button" ref={buttonRef} disabled={!!project.deletedAt} className="edit-directory-card-open" data-focus-surface="content"
      aria-labelledby={buttonId} aria-describedby={factsId} onClick={() => open(project.id)}>
      {cover.kind === 'picture' ? <DirectoryProjectCover key={project.revision} {...options} kind="picture" request={{
        editProjectId: project.id, expectedRevision: project.revision, clipId: cover.clipId, timeMs: cover.timeMs,
      }} /> : <DirectoryProjectCover {...options} kind={cover.kind} />}
      <span className="edit-directory-card-name" id={buttonId} title={project.name}>{project.name}</span>
      <span className="edit-directory-card-facts" id={factsId}>
        <span className="edit-directory-card-stats">
          <span><span className="edit-directory-visually-hidden">{t('Duration: ', '时长：')}</span>{formatDirectoryDuration(durationMs)}</span>
          <span>{t(`${clips} media ${clips === 1 ? 'clip' : 'clips'}`, `${clips} 个媒体片段`)}</span>
          {project.canvas && <span className="edit-directory-card-link">{t('Canvas linked', '画板关联')}</span>}
        </span>
        <span className="edit-directory-card-date"><span className="edit-directory-visually-hidden">{t('Last modified: ', '最近修改：')}</span><time dateTime={project.updatedAt}>{Number.isNaN(modified.valueOf()) ? '—' : dateFormat.format(modified)}</time></span>
      </span>
    </button>
    <footer><WorkMenu title={project.name} language={language} trashed={!!project.deletedAt} open={()=>open(project.id)} choose={action=>choose({project,action})}/></footer>
  </article>
}
