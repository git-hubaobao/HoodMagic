import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { ChevronRight, Folder, MessageSquare, Trash2, X } from 'lucide-react'
import type { CreativeProject, CreativeRequest, CreativeResponse, CreativeSession, CreativeSnapshot } from '../../../../shared/creative/contracts'
import { ModalSurface } from '../../components/ModalSurface'
import { readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import { creativeErrorMessage } from './creativeErrorMessage'
import { hasLifecycleDeleteReceipt, isLifecycleDeleteRefused, lifecycleDeleteError, lifecycleDeleteId, loadLifecycleDeletes, prepareLifecycleDelete, saveLifecycleDelete, type LifecycleDeleteTarget, type PendingLifecycleDelete } from './creativeLifecycleDeletion'
import './creativeLifecycle.css'

export type CreativeLifecycleMode = 'archived' | 'trashed'
const newestFirst = (a: { updatedAt: string; id: string }, b: { updatedAt: string; id: string }) =>
  b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)

export function CreativeLifecycleDialog({ mode, snapshot, language, openerRef, request, refresh, onClose, onView, onDeleted }: Readonly<{
  mode: CreativeLifecycleMode | undefined
  snapshot: CreativeSnapshot
  language: 'zh' | 'en'
  openerRef: RefObject<HTMLElement|null>
  request: (input: CreativeRequest) => Promise<CreativeResponse>
  refresh: () => Promise<CreativeSnapshot|undefined>
  onClose: () => void
  onView: (project: CreativeProject, session: CreativeSession) => Promise<void>
  onDeleted: (target: { projectId: string; sessionId?: string }) => void
}>) {
  const titleId = useId(), noteId = useId(), heading = useRef<HTMLHeadingElement>(null)
  const [error, setError] = useState(''), [loading, setLoading] = useState(false), [working, setWorking] = useState(false)
  const [deleting, setDeleting] = useState<string>(), [pending, setPending] = useState(loadLifecycleDeletes)
  const pendingAction = useRef(false), generation = useRef(0)
  const [restored, setRestored] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const zh = language === 'zh', c = (a: string, b: string) => zh ? a : b
  const dateFormat = new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' })
  const refreshList = async () => {
    const token = ++generation.current
    setError(''); setLoading(true)
    try {
      if (!await refresh()) throw c('没有收到最新列表，请重试。','No updated list was returned. Please retry.')
    } catch (cause) {
      if (generation.current === token) setError(readCreativeBridgeError(cause) || typeof cause === 'string'
        ? creativeErrorMessage(cause, language) : c('未能刷新列表，仍显示上次加载的内容。','Could not refresh the list. Previously loaded items are still shown.'))
    } finally { if (generation.current === token) setLoading(false) }
  }
  useEffect(() => {
    if (!mode) return
    void refreshList()
    return () => { generation.current++ }
  }, [mode])
  const act = async (action: () => Promise<void>) => {
    if (pendingAction.current) return
    pendingAction.current = true; setWorking(true); setError('')
    const token = generation.current
    try { await action() }
    catch (cause) { if (generation.current === token) setError(creativeErrorMessage(cause, language)) }
    finally { pendingAction.current = false; setWorking(false) }
  }
  const remember = (target: LifecycleDeleteTarget, entry?: PendingLifecycleDelete) => {
    const next = pending.filter(item => lifecycleDeleteId(item.target) !== lifecycleDeleteId(target))
    if (entry) next.push(entry)
    saveLifecycleDelete(target, next)
    setPending(next)
  }
  const remove = (target: LifecycleDeleteTarget) => void act(async () => {
    const id = lifecycleDeleteId(target)
    setDeleting(id)
    let command = pending.find(item => lifecycleDeleteId(item.target) === id)?.command
    try {
      if (!command) {
        // The explicitly labelled row action is the user's confirmation. Preflight and all writes still go through Main.
        command = await prepareLifecycleDelete(target, request, language)
        remember(target, { target, command })
      }
      const { result } = await request(command)
      if (!hasLifecycleDeleteReceipt(command, result)) throw new Error('Missing exact deletion receipt')
    } catch (cause) {
      const refused = !!command && isLifecycleDeleteRefused(cause)
      if (refused) remember(target)
      setError(lifecycleDeleteError(cause, language, !!command && !refused))
      return
    } finally { setDeleting(undefined) }
    remember(target)
    onDeleted(target)
    await refreshList()
  })
  const restore = (project: CreativeProject, session?: CreativeSession) => void act(async () => {
    const operationId = crypto.randomUUID()
    const record = session ?? project
    await request(session ? { type: 'updateSession', operationId, sessionId: session.id, expectedRevision: session.revision, lifecycle: 'active' }
      : { type: 'updateProject', operationId, projectId: project.id, expectedRevision: project.revision, lifecycle: 'active' })
    setRestored(current => new Map(current).set(record.id, record.revision))
    heading.current?.focus({ preventScroll: true })
    await refreshList()
  })
  const close = () => { if (!pendingAction.current) onClose() }
  const sessionsByProject = new Map<string, CreativeSession[]>()
  for (const session of snapshot.sessions) {
    if (!session.projectId || session.value.role !== 'primary' || restored.get(session.id) === session.revision) continue
    const sessions = sessionsByProject.get(session.projectId)
    if (sessions) sessions.push(session)
    else sessionsByProject.set(session.projectId, [session])
  }
  const archives = snapshot.projects.flatMap(project => {
    if (project.value.lifecycle === 'trashed') return []
    const archived = project.value.lifecycle === 'archived'
    const sessions = (sessionsByProject.get(project.id) ?? []).filter(session => archived || session.value.lifecycle === 'archived').sort(newestFirst)
    return sessions.length || archived && restored.get(project.id) !== project.revision ? [{ project, sessions }] : []
  })
  const trash = snapshot.projects.filter(project => project.value.lifecycle === 'trashed' && restored.get(project.id) !== project.revision).sort(newestFirst)
  const pendingIds = new Set(pending.map(item => lifecycleDeleteId(item.target)))
  // A snapshot may omit a target before its receipt arrives. Keep it reachable with its original command.
  const unresolved = pending.map(item => item.target).filter(item => mode === 'archived'
    ? !!item.sessionId && !archives.some(group => group.sessions.some(session => session.id === item.sessionId && session.projectId === item.projectId))
    : !item.sessionId && !trash.some(project => project.id === item.projectId))
  const empty = !(mode === 'archived' ? archives : trash).length && !unresolved.length
  const toggleGroup = (id: string) => setCollapsed(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const deletionButton = (target: LifecycleDeleteTarget) => {
    const id = lifecycleDeleteId(target)
    return <button className="secondary-button danger-button creative-lifecycle-delete" type="button" disabled={working || loading} onClick={() => {
      heading.current?.focus({ preventScroll: true })
      remove(target)
    }} aria-describedby={noteId}>{deleting === id ? c('正在处理…','Working…') : pendingIds.has(id) ? c('核对删除','Check deletion') : c('永久删除','Delete permanently')}</button>
  }
  const date = (value: string) => {
    const time = Date.parse(value)
    return Number.isFinite(time) ? <time dateTime={value}>{dateFormat.format(time)}</time> : null
  }

  return <ModalSurface open={!!mode} portal labelledBy={titleId} backdropClassName="creative-lifecycle-backdrop" surfaceClassName="creative-lifecycle-dialog" openerRef={openerRef} initialFocusRef={heading} onClose={close}>
    <header className="creative-lifecycle-header">
      <h3 id={titleId} ref={heading} tabIndex={-1}>{mode === 'archived' ? c('已归档','Archived') : c('回收站','Trash')}</h3>
      <button type="button" className="icon-button" disabled={working} aria-label={c('关闭','Close')} onClick={close}><X size={16} aria-hidden="true"/></button>
      <p id={noteId}>{mode === 'archived' ? c('永久删除会话不可撤销，不会删除所属项目或原生作品。','Permanent chat deletion cannot be undone. The parent project and native works are kept.') : c('永久删除项目不可撤销，原生作品与素材仍会保留。','Permanent project deletion cannot be undone. Native works and media are kept.')}</p>
    </header>
    {error ? <div className="creative-lifecycle-error"><p role="alert">{error}</p><button type="button" className="secondary-button" disabled={working || loading} onClick={() => void refreshList()}>{c('刷新列表','Refresh list')}</button></div> : null}
    <div className="creative-lifecycle-body" aria-busy={loading || working || undefined}>
      {loading ? <p className="creative-lifecycle-empty" role="status">{c('正在加载最新列表…','Loading the latest list…')}</p> : null}
      {empty && !loading && !error ? <p className="creative-lifecycle-empty">{mode === 'archived' ? c('没有归档项目或会话','No archived projects or chats') : c('回收站为空','Trash is empty')}</p> : null}
      {mode === 'archived' ? archives.map(({ project, sessions }) => {
        const childrenId = `${titleId}-${project.id}`, expanded = !collapsed.has(project.id)
        const header = <><Folder size={15} aria-hidden="true"/><span className="creative-lifecycle-title" title={project.value.title}>{project.value.title}</span></>
        return <section className="creative-lifecycle-group" key={project.id} data-project-id={project.id} aria-labelledby={`${childrenId}-heading`}>
          <div className="creative-lifecycle-row creative-lifecycle-parent">
            <h4 id={`${childrenId}-heading`}>
              {sessions.length ? <button type="button" className="ghost-button creative-lifecycle-disclosure" aria-expanded={expanded} aria-controls={childrenId} onClick={() => toggleGroup(project.id)}>
                <ChevronRight size={14} className="creative-lifecycle-chevron" aria-hidden="true"/>{header}<span className="creative-lifecycle-count">{zh ? `${sessions.length} 个会话` : `${sessions.length} ${sessions.length === 1 ? 'chat' : 'chats'}`}</span>
              </button> : <span className="creative-lifecycle-disclosure creative-lifecycle-disclosure-static">{header}</span>}
            </h4>
            {project.value.lifecycle === 'archived' && restored.get(project.id) !== project.revision ? <button className="secondary-button" type="button" disabled={working || loading} onClick={() => restore(project)}>{c('恢复项目','Restore project')}</button> : null}
          </div>
          {sessions.length ? <ul id={childrenId} className="creative-lifecycle-children" hidden={!expanded}>{sessions.map(session => {
            const item = { projectId: project.id, projectTitle: project.value.title, sessionId: session.id, title: session.value.title, revision: session.revision }
            const archived = session.value.lifecycle === 'archived', awaiting = pendingIds.has(lifecycleDeleteId(item))
            return <li className="creative-lifecycle-row creative-lifecycle-child" key={session.id} data-session-id={session.id}>
              <div className="creative-lifecycle-identity"><MessageSquare size={14} aria-hidden="true"/><div><strong className="creative-lifecycle-title" title={session.value.title}>{session.value.title}</strong>{date(session.updatedAt)}</div></div>
              <div className="creative-lifecycle-actions">
                <button type="button" className="ghost-button" disabled={working || loading || awaiting} onClick={() => void act(() => onView(project, session))}>{c('查看','View chat')}</button>
                {archived ? <><button type="button" className="secondary-button" disabled={working || loading || awaiting || project.value.lifecycle === 'archived'} title={project.value.lifecycle === 'archived' ? c('请先恢复所属项目','Restore the parent project first') : undefined} onClick={() => restore(project, session)}>{c('取消归档','Restore chat')}</button>{deletionButton(item)}</> : null}
              </div>
            </li>
          })}</ul> : null}
        </section>
      }) : <ul className="creative-lifecycle-trash-list">{trash.map(project => {
        const item = { projectId: project.id, projectTitle: project.value.title, title: project.value.title, revision: project.revision }
        return <li className="creative-lifecycle-row" data-project-id={project.id} key={project.id}>
          <div className="creative-lifecycle-identity"><Folder size={15} aria-hidden="true"/><div><strong className="creative-lifecycle-title" title={project.value.title}>{project.value.title}</strong>{date(project.updatedAt)}</div></div>
          <div className="creative-lifecycle-actions"><button type="button" className="secondary-button" disabled={working || loading || pendingIds.has(lifecycleDeleteId(item))} onClick={() => restore(project)}>{c('恢复','Restore project')}</button>{deletionButton(item)}</div>
        </li>
      })}</ul>}
      {unresolved.map(item => <div className="creative-lifecycle-row creative-lifecycle-unresolved" key={lifecycleDeleteId(item)}>
        <div className="creative-lifecycle-identity"><Trash2 size={14} aria-hidden="true"/><div><strong className="creative-lifecycle-title" title={item.title}>{item.title}</strong><small>{item.sessionId ? `${item.projectTitle} · ` : ''}{c('等待删除回执','Deletion receipt pending')}</small></div></div>
        {deletionButton(item)}
      </div>)}
    </div>
  </ModalSurface>
}
