import { packSceneProject } from '../../../../shared/animation/remotionProject'
import { withRemotionScene } from '../../../../shared/animation/model'
import type { AnimationImport } from '../../../../shared/animation/contracts'
import '../toolbox/work-catalog.css'
import { ANIMATION_MAX_DIMENSION, ANIMATION_MAX_PIXELS, ANIMATION_MAX_SECONDS } from '../../../../shared/animation/limits'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { FolderOpen, Film, Plus, Search, Trash2, X } from 'lucide-react'
import type { AnimationApi, AnimationBlockerTarget, AnimationCatalogItem, AnimationCatalogPage, AnimationCreate, AnimationDocument } from '../../../../shared/animation/contracts'
import { parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'
import { ActionMenu } from '../../components/ActionMenu'
import { ModalSurface } from '../../components/ModalSurface'
import { SelectMenu } from '../../components/SelectMenu'
import { clearAnimationCatalogPending, loadAnimationCatalogPending, saveAnimationCatalogPending, type AnimationCatalogDialog as Dialog, type AnimationCatalogPending } from './AnimationCatalogPending'
import { AnimationDeletionBlockers } from './AnimationDeletionBlockers'
import { AnimationRetainedMedia } from './AnimationRetainedMedia'

export type AnimationProjectChoice = Readonly<{ id: string; title: string; lifecycle?: 'active' | 'archived' | 'trashed' }>
const failureText = (failure: unknown, zh: boolean): string => {
  const raw = failure instanceof Error ? failure.message : String(failure)
  if (/animation_(?:manual_lease_active|deletion_blocked|render_unreviewed)|active render|manual edit|unreviewed/i.test(raw)) return zh ? '动画仍在编辑、渲染或等待核对。请先保存并关闭编辑器，取消渲染后等待结束，或处理会话中的核对事项。' : 'The animation has an active editor, render or unreviewed write. Save and close the editor, wait for cancelled renders to settle, or reconcile the conversation first.'
  if (/revision|impact_changed/i.test(raw)) return zh ? '动画或引用已变化。关闭此窗口并重新检查后再操作。' : 'The animation or its references changed. Close this dialog and review the current state.'
  if (/project_unavailable/i.test(raw)) return zh ? '项目已不可用。动画工程已保留，可在目录中重新管理关联。' : 'The project is no longer available. The animation is retained; manage its associations from the catalog.'
  return zh ? `操作未确认完成，输入已保留。${raw}` : `The operation was not confirmed. Your input is retained. ${raw}`
}

function AnimationCatalogPreview({ url, title, emptyLabel }: Readonly<{ url: string | undefined; title: string; emptyLabel: string }>) {
  if (!url) return <><Film size={28} /><span>{emptyLabel}</span></>
  if (parseManagedContentLocator(url)?.id.endsWith('.mp4')) return <video src={url} aria-label={title} muted playsInline preload="metadata" />
  return <img src={url} alt={title} />
}

export function AnimationCatalog({ api, language, projects = [], onReturn, onOpen, onCreated, onResolveBlocker }: Readonly<{ api: AnimationApi; language: 'zh' | 'en'; projects?: readonly AnimationProjectChoice[]; onReturn?: (() => void) | undefined; onOpen(id: string): Promise<void>; onCreated?(document: AnimationDocument): Promise<void>; onResolveBlocker?(target: AnimationBlockerTarget): Promise<void> }>) {
  const zh = language === 'zh', t = (cn: string, en: string) => zh ? cn : en
  const [page, setPage] = useState<AnimationCatalogPage>({ items: [], total: 0 }), [search, setSearch] = useState(''), [trash, setTrash] = useState(false), [projectId, setProjectId] = useState('all'), [sort, setSort] = useState<'updated' | 'title'>('updated')
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [dialog, setDialog] = useState<Dialog>()
  const [name, setName] = useState(''), [template, setTemplate] = useState<AnimationCreate['template']>('blank'), [width, setWidth] = useState(1280), [height, setHeight] = useState(720), [seconds, setSeconds] = useState(3), [selectedProjects, setSelectedProjects] = useState<readonly string[]>([])
  const [submitted, setSubmitted] = useState(false), [created, setCreated] = useState<AnimationDocument>()
  const [pending, setPending] = useState<AnimationCatalogPending | undefined>(loadAnimationCatalogPending)
  const titleId = useId(), sequence = useRef(0), live = useRef(true), mutation = useRef(false), pendingRequest = useRef<AnimationCreate | undefined>(undefined)
  const query = { search, trash, projectId, sort, limit: 36 }
  const refresh = async (more = false) => {
    const current = ++sequence.current; setLoading(true)
    try {
      const result = await api.listCatalog({ ...query, ...(more && page.nextCursor ? { cursor: page.nextCursor } : {}) })
      if (live.current && current === sequence.current) setPage(previous => ({ ...result, items: more ? [...previous.items, ...result.items.filter(item => !previous.items.some(old => old.id === item.id))] : result.items }))
    } catch (failure) { if (live.current && current === sequence.current) setError(failureText(failure, zh)) }
    finally { if (live.current && current === sequence.current) setLoading(false) }
  }
  useEffect(() => { live.current = true; return () => { live.current = false; sequence.current++ } }, [])
  useEffect(() => { const timer = setTimeout(() => { void refresh() }, 100); return () => clearTimeout(timer) }, [api, search, trash, projectId, sort])
  const openDialog = async (kind: Dialog['kind'], item?: AnimationCatalogItem) => {
    if (pending) return
    if (kind === 'create') setTemplate('blank')
    setError(undefined); setName(item ? kind === 'duplicate' ? `${item.title} ${t('副本', 'copy')}` : item.title : t('新动画', 'New animation')); setSelectedProjects(item?.projectIds ?? []); setSubmitted(false); setCreated(undefined); pendingRequest.current = undefined
    let next: Dialog = { kind, operationId: crypto.randomUUID(), ...(item ? { item } : {}) }
    if ((kind === 'trash' || kind === 'purge') && item) {
      try { next = { ...next, impact: await api.deletionImpact(item.id) } } catch (failure) { setError(failureText(failure, zh)); return }
    }
    if (live.current) setDialog(next)
  }
  const remember = (current: Dialog) => {
    const value: AnimationCatalogPending = { dialog: current, name, template, width, height, seconds, projectIds: selectedProjects }
    saveAnimationCatalogPending(value); setPending(value)
  }
  const confirmed = () => { clearAnimationCatalogPending(); setPending(undefined) }
  const resume = () => {
    if (!pending) return
    setDialog(pending.dialog); setName(pending.name); setTemplate(pending.template); setWidth(pending.width); setHeight(pending.height); setSeconds(pending.seconds); setSelectedProjects(pending.projectIds); setSubmitted(true); setCreated(undefined); setError(undefined); pendingRequest.current = undefined
  }
  const close = () => { if (!mutation.current) { setDialog(undefined); setError(undefined) } }
  const refreshImpact = async () => {
    const current = dialog
    if (!current?.item) return
    const impact = await api.deletionImpact(current.item.id)
    if (live.current) setDialog(previous => previous?.operationId === current.operationId ? { ...previous, impact, item: { ...current.item!, revision: impact.revision, title: impact.title } } : previous)
  }
  const execute = async () => {
    if (!dialog || mutation.current) return
    mutation.current = true; setBusy(true); setSubmitted(true); setError(undefined)
    const item = dialog.item, revisionRequest = item ? { operationId: dialog.operationId, animationId: item.id, expectedRevision: item.revision } : undefined
    try {
      remember(dialog)
      if (dialog.kind === 'create') {
        pendingRequest.current ??= { operationId: dialog.operationId, title: name.trim(), template, width, height, frameCount: Math.round(seconds * 30) }
        const document = created ?? await api.create(pendingRequest.current)
        setCreated(document)
        let linked = document
        if (selectedProjects.length) linked = await api.setProjects({ operationId: `${dialog.operationId}-associate`, animationId: document.id, expectedRevision: document.revision, projectIds: selectedProjects })
        await onCreated?.(linked); await refresh(); confirmed(); setDialog(undefined); await onOpen(linked.id)
      } else if (revisionRequest && item) {
        if (dialog.kind === 'rename') await api.rename({ ...revisionRequest, title: name.trim() })
        if (dialog.kind === 'duplicate') await api.duplicate({ ...revisionRequest, title: name.trim() })
        if (dialog.kind === 'projects') await api.setProjects({ ...revisionRequest, projectIds: selectedProjects })
        if (dialog.kind === 'trash') await api.trash(revisionRequest)
        if (dialog.kind === 'restore') await api.restoreTrashed(revisionRequest)
        if (dialog.kind === 'purge' && dialog.impact) await api.purge({ ...revisionRequest, impactFingerprint: dialog.impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' })
        await refresh(); confirmed(); setDialog(undefined)
      }
    } catch (failure) { if (live.current) setError(failureText(failure, zh)); await refresh() }
    finally { mutation.current = false; if (live.current) setBusy(false) }
  }
  const restore = async (item: AnimationCatalogItem) => {
    if (mutation.current || pending) return
    mutation.current = true; setBusy(true); setError(undefined)
    try { const current: Dialog = { kind: 'restore', operationId: crypto.randomUUID(), item }; remember(current); await api.restoreTrashed({ operationId: current.operationId, animationId: item.id, expectedRevision: item.revision }); await refresh(); confirmed() }
    catch (failure) { setError(failureText(failure, zh)) } finally { mutation.current = false; setBusy(false) }
  }
  const title = dialog?.kind === 'create' ? t('新建动画', 'New animation') : dialog?.kind === 'rename' ? t('重命名动画', 'Rename animation') : dialog?.kind === 'duplicate' ? t('复制动画', 'Duplicate animation') : dialog?.kind === 'projects' ? t('管理项目关联', 'Manage project associations') : dialog?.kind === 'trash' ? t('移入回收站', 'Move to trash') : dialog?.kind === 'restore' ? t('恢复', 'Restore') : t('彻底删除动画', 'Permanently delete animation')
  const needsName = dialog && ['create', 'rename', 'duplicate'].includes(dialog.kind)
  const blocked = dialog?.kind === 'trash' && !dialog.impact?.canTrash || dialog?.kind === 'purge' && !dialog.impact?.canPurge
  const invalidDimensions = dialog?.kind === 'create' && (![width, height].every(value => Number.isSafeInteger(value) && value >= 16 && value <= ANIMATION_MAX_DIMENSION && value % 2 === 0) || width * height > ANIMATION_MAX_PIXELS || !Number.isFinite(seconds) || seconds < 1 || seconds > ANIMATION_MAX_SECONDS)
  const [importing, setImporting] = useState<AnimationImport>()
  const importScene = async (choice?: AnimationImport['options'][number]) => {
    if (mutation.current || pending) return
    mutation.current = true
    setBusy(true)
    setError(undefined)
    try {
      const scene = importing ?? await api.pickSceneDirectory?.()
      if (!scene || !live.current) return
      if (scene.options.length > 1 && !choice) { setImporting(scene); return }
      const option = choice ?? scene.options[0]
      const source = packSceneProject({...scene.project, ...(option ? {composition:option.id} : {})})
      const request = {operationId:crypto.randomUUID(), title: option?.id ?? scene.title, template:'blank' as const,
        ...(option ? {width:option.width,height:option.height,fps:option.fps,frameCount:option.frameCount} : {})}
      const blank = await api.create(request)
      const saved = await api.save({operationId:crypto.randomUUID(),animationId:blank.id,expectedRevision:blank.revision,
        content:withRemotionScene(blank.content,source)})
      const association = projects.find(p=>p.id===projectId && (!p.lifecycle || p.lifecycle==='active'))
      const doc = association ? await api.setProjects({operationId:crypto.randomUUID(),animationId:saved.id,
        expectedRevision:saved.revision,projectIds:[association.id]}) : saved
      setImporting(undefined)
      await onCreated?.(doc)
      await refresh()
      if (live.current) await onOpen(doc.id)
    } catch (error) {
      setImporting(undefined)
      setError(error instanceof Error ? error.message.replace(/^Error invoking remote method .+?: Error: /,'') : failureText(error,zh))
    } finally {
      mutation.current = false
      if (live.current) setBusy(false)
    }
  }
  const priorOwner = dialog?.item?.projectIds[0], ownerProject = priorOwner && selectedProjects.includes(priorOwner) ? priorOwner : selectedProjects[0]
  return <section className="animation-workspace work-catalog" data-testid="animation-workspace">
    <header className="animation-catalog-header"><div className="workspace-page-heading">{onReturn && <button type="button" disabled={busy || !!pending} onClick={onReturn}><ArrowLeft size={16}/>{t('返回工具箱','Back to toolbox')}</button>}<Film size={20} /><h1>{t('动画制作', 'Animation')}</h1></div><div className="animation-actions">
      {api.pickSceneDirectory && <button type="button" className="ghost-button" disabled={busy || !!pending} onClick={()=>void importScene()}><FolderOpen size={16}/>{t('导入工程','Import project')}</button>}
      <button type="button" className="primary-button" disabled={busy || !!pending} onClick={() => { void openDialog('create') }}><Plus size={16} />{t('新建动画', 'New animation')}</button></div></header>
    {importing && <ModalSurface open labelledBy={titleId+'-import'} portal backdropClassName="animation-modal-backdrop" surfaceClassName="animation-catalog-dialog" onClose={()=>{if(!busy)setImporting(undefined)}}>
      <header><h2 id={titleId+'-import'}>{t('选择合成','Choose a composition')}</h2><button type="button" disabled={busy} onClick={()=>setImporting(undefined)} aria-label={t('取消','Cancel')}><X size={16}/></button></header>
      <div className="animation-catalog-dialog-body">{importing.options.map(item=><button type="button" key={item.id} disabled={busy} onClick={()=>void importScene(item)}>{item.id} · {item.width} × {item.height} · {(item.frameCount/item.fps).toFixed(1)}s</button>)}</div>
    </ModalSurface>}
    {pending && !dialog ? <div className="animation-pending-operation" role="status"><p>{t('上次操作尚未确认。工程与结果已保留。', 'The last operation is unconfirmed. Existing projects and results are retained.')}</p><div className="animation-actions"><button type="button" disabled={busy} onClick={resume}>{t('继续核对上次操作', 'Review last operation')}</button><button type="button" disabled={busy} onClick={confirmed}>{t('保留结果并结束核对', 'Keep results and end review')}</button></div></div> : null}
    <div className="animation-catalog-toolbar">
      <div className="animation-catalog-tabs" role="group" aria-label={t('动画目录', 'Animation catalog')}><button type="button" aria-pressed={!trash} onClick={() => setTrash(false)}>{t('全部', 'All')}</button><button type="button" aria-pressed={trash} onClick={() => setTrash(true)}><Trash2 size={14} />{t('回收站', 'Trash')}</button></div>
      <label className="animation-catalog-search"><Search size={16} /><input aria-label={t('搜索动画', 'Search animations')} value={search} onChange={event => setSearch(event.target.value)} placeholder={t('搜索动画', 'Search animations')} /></label>
      <SelectMenu value={projectId} onChange={setProjectId} ariaLabel={t('所属项目筛选', 'Filter by project')} options={[{ value: 'all', label: t('全部项目', 'All projects') }, { value: 'independent', label: t('未关联项目', 'Unassociated') }, ...projects.map(project => ({ value: project.id, label: project.title }))]} />
      <SelectMenu value={sort} onChange={value => setSort(value as typeof sort)} ariaLabel={t('动画排序', 'Sort animations')} options={[{ value: 'updated', label: t('最近更新', 'Recently updated') }, { value: 'title', label: t('名称', 'Name') }]} />
    </div>
    {error && !dialog ? <p role="alert" className="animation-error">{error}</p> : null}
    <div className="animation-catalog-status" role="status">{loading ? t('正在读取…', 'Loading…') : t(`${page.total} 个动画`, `${page.total} animations`)}</div>
    {!loading && !page.items.length ? <div className="animation-empty"><Film size={40} /><h2>{trash ? t('回收站为空', 'Trash is empty') : search || projectId !== 'all' ? t('没有匹配的动画', 'No matching animations') : t('暂无动画', 'No animations yet')}</h2></div> : <div className="animation-catalog">{page.items.map(item => <article key={item.id} className="animation-project" data-animation-id={item.id}>
      <button type="button" className="animation-project-open" disabled={!!item.deletedAt || busy} aria-label={`${t('打开动画', 'Open animation')} ${item.title}`} onClick={() => { void onOpen(item.id).catch(failure => setError(failureText(failure, zh))) }}><div className="animation-project-preview"><AnimationCatalogPreview url={item.previewUrl} title={item.title} emptyLabel={t('尚无预览', 'No preview yet')} /></div><h2 title={item.title}>{item.title}</h2><span>{item.width} × {item.height} · {(item.frameCount / item.fps).toFixed(1)}s · {item.fps}fps</span><small>{new Date(item.updatedAt).toLocaleString(zh ? 'zh-CN' : 'en-US')}</small></button>
      <div className="animation-project-menu"><ActionMenu iconOnly label={`${t('动画操作', 'Animation actions')} ${item.title}`} disabled={busy || !!pending} items={item.deletedAt ? [{ id: 'restore', label: t('恢复', 'Restore'), onSelect: () => { void restore(item) } }, { id: 'projects', label: t('管理项目关联', 'Manage project associations'), onSelect: () => { void openDialog('projects', item) } }, { id: 'purge', label: t('彻底删除', 'Delete permanently'), danger: true, onSelect: () => { void openDialog('purge', item) } }] : [{ id: 'open', label: t('打开', 'Open'), onSelect: () => { void onOpen(item.id).catch(failure => setError(failureText(failure, zh))) } }, { id: 'rename', label: t('重命名', 'Rename'), onSelect: () => { void openDialog('rename', item) } }, { id: 'duplicate', label: t('复制', 'Duplicate'), onSelect: () => { void openDialog('duplicate', item) } }, { id: 'projects', label: t('管理项目关联', 'Manage project associations'), onSelect: () => { void openDialog('projects', item) } }, { id: 'trash', label: t('移入回收站', 'Move to trash'), onSelect: () => { void openDialog('trash', item) } }]} /></div>
    </article>)}</div>}
    {page.nextCursor ? <div className="animation-catalog-more"><button type="button" disabled={loading} onClick={() => { void refresh(true) }}>{t('加载更多', 'Load more')}</button></div> : null}
    <ModalSurface open={!!dialog} labelledBy={titleId} portal backdropClassName="animation-modal-backdrop" surfaceClassName="animation-catalog-dialog" onClose={close}>
      <header><h2 id={titleId}>{title}</h2><button type="button" aria-label={t('关闭', 'Close')} disabled={busy} onClick={close}><X size={16} /></button></header>
      <div className="animation-catalog-dialog-body">
        {needsName ? <label>{t('动画名称', 'Animation name')}<input autoFocus maxLength={180} value={name} disabled={submitted} onChange={event => setName(event.target.value)} /></label> : null}
        {dialog?.kind === 'create' ? <><label>{t('创作起点', 'Starting template')}<SelectMenu value={template} disabled={submitted} ariaLabel={t('创作起点', 'Starting template')} onChange={value => setTemplate(value as typeof template)} options={[{ value: 'blank', label: t('空白动画','Blank animation') }, { value: 'title', label: t('文字片头', 'Title sequence') }, { value: 'remotion-title', label: t('Remotion 片头（文字和形状）', 'Remotion title (text and shapes)') }, { value: 'product', label: t('产品图展示', 'Product presentation') }, { value: 'information', label: t('字幕与信息', 'Information motion') }]} /></label><div className="animation-create-dimensions"><label>{t('宽度', 'Width')}<input type="number" min={16} max={ANIMATION_MAX_DIMENSION} step={2} value={width} disabled={submitted} onChange={event => setWidth(Number(event.target.value))} /></label><label>{t('高度', 'Height')}<input type="number" min={16} max={ANIMATION_MAX_DIMENSION} step={2} value={height} disabled={submitted} onChange={event => setHeight(Number(event.target.value))} /></label><label>{t('时长（秒）', 'Duration (seconds)')}<input type="number" min={1} max={ANIMATION_MAX_SECONDS} value={seconds} disabled={submitted} onChange={event => setSeconds(Number(event.target.value))} /></label></div></> : null}
        {invalidDimensions ? <p role="alert">{t('宽高须为 16–3840 之间的偶数，总像素不超过 3840 × 2160，时长为 1–600 秒。', 'Use even dimensions from 16 to 3840, at most 3840 × 2160 total pixels, and a duration from 1 to 600 seconds.')}</p> : null}
        {dialog && ['create', 'projects'].includes(dialog.kind) ? <fieldset disabled={submitted}><legend>{t('关联项目', 'Project associations')}</legend>{!projects.length ? <p>{t('暂无可关联的项目，工程将保持独立。', 'No projects are available; the animation remains independent.')}</p> : projects.map(project => <label className="animation-project-choice" key={project.id}><input type="checkbox" checked={selectedProjects.includes(project.id)} disabled={project.lifecycle !== undefined && project.lifecycle !== 'active' && !selectedProjects.includes(project.id)} onChange={event => setSelectedProjects(values => event.target.checked ? [...values, project.id] : values.filter(id => id !== project.id))} />{project.title}{selectedProjects.includes(project.id) ? <small>{project.id === ownerProject ? t('归属 · 可编辑', 'Owner · editable') : t('引用 · 只读', 'Reference · read-only')}</small> : null}</label>)}</fieldset> : null}
        {dialog?.impact ? <><p>{dialog.kind === 'purge' ? t('永久删除可编辑源码和版本历史，无法恢复。已采用、导出和素材库媒体，以及共享原件均保留。', 'Permanently delete editable source and version history. This cannot be undone. Adopted, exported and library media and shared originals remain available.') : t('工程将从正常目录隐藏，内容与版本历史保留，可从回收站恢复。', 'Hide the project from the catalog, preserving its content and version history for restoration.')}</p><AnimationRetainedMedia impact={dialog.impact} language={language} /><AnimationDeletionBlockers api={api} impact={dialog.impact} projects={projects} language={language} onRefresh={refreshImpact} onManageProjects={() => { void openDialog('projects', dialog.item) }} onOpen={async id => { await onOpen(id); close() }} {...(onResolveBlocker ? { onNavigate: async (target: AnimationBlockerTarget) => { await onResolveBlocker(target); close() } } : {})} onError={failure => setError(failureText(failure, zh))} /></> : null}
        {created ? <p role="status">{t('动画工程已经创建。重试将使用此工程完成关联，不会重复创建。', 'The animation has been created. Retrying finishes its association using this same project.')}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
      </div>
      <footer><button type="button" disabled={busy} onClick={close}>{submitted ? t('稍后核对', 'Review later') : t('取消', 'Cancel')}</button><button type="button" className={dialog?.kind==='purge'?'work-danger':'primary-button'} disabled={busy || !!blocked || invalidDimensions || !!needsName && !name.trim()} onClick={() => { void execute() }}>{busy ? t('处理中…', 'Working…') : submitted ? t('重试同一操作', 'Retry this operation') : title}</button></footer>
    </ModalSurface>
  </section>
}
