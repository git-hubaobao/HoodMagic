import { useId, useRef, useState } from 'react'
import { Archive, CircleAlert, FolderOpen, LoaderCircle, MessageSquare, Plus, Search, Trash2, X } from 'lucide-react'
import type {
  CreativeProject,
  CreativeRequest,
  CreativeResponse,
  CreativeSession,
  CreativeSnapshot,
} from '../../../../shared/creative/contracts'
import { ActionMenu } from '../../components/ActionMenu'
import { ModalSurface } from '../../components/ModalSurface'
import { WorkspaceItemRow } from '../../components/workspace/WorkspaceItemRow'

type Props = Readonly<{
  snapshot: CreativeSnapshot
  projectId?: string | undefined
  sessionId?: string | undefined
  language: 'zh' | 'en'
  busy: boolean
  sessionActivity?: ReadonlyMap<string, 'running' | 'attention'>
  request: (request: CreativeRequest) => Promise<CreativeResponse>
  onSelect: (projectId: string, sessionId?: string) => void
  onNewChat?: (() => void) | undefined
  onCreate: (title: string) => Promise<void>
  onCreateSession: (project: CreativeProject) => Promise<void>
  onProjectInfo: (project: CreativeProject, kind: 'materials' | 'permissions') => void
  onOpenLifecycle: (mode: 'archived' | 'trashed', opener: HTMLButtonElement) => void
  onOpenSettings: () => void
  onImport: () => void
  projectFileWindow?: boolean | undefined
  onCreateFile?: () => void
  onHome?: () => void
  onError: (cause: unknown) => void
}>

export function CreativeProjectSidebar(props: Props) {
  const c = (zh: string, en: string) => (props.language === 'zh' ? zh : en)
  const [unbound,setUnbound] = useState<CreativeProject>()
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [rename, setRename] = useState<CreativeProject | CreativeSession>(),
    [renameText, setRenameText] = useState(''),
    [renameBusy, setRenameBusy] = useState(false)
  const [dragging, setDragging] = useState<string>(),
    [drop, setDrop] = useState<{ id: string; after: boolean }>(),
    [ordering, setOrdering] = useState(false)
  const orderingRef = useRef(false),
    dragSource = useRef<string | undefined>(undefined)
  const composing = useRef(false),
    dialogId = useId(),
    [limit, setLimit] = useState(100)
  const query = search.trim().toLocaleLowerCase()
  const titleMatches = (title: string) => title.toLocaleLowerCase().includes(query)
  const showSession = (project: CreativeProject, session: CreativeSession) =>
    session.projectId === project.id && session.value.role === 'primary' &&
    session.value.lifecycle !== 'archived' &&
    (titleMatches(project.value.title) || titleMatches(session.value.title))
  const projects = props.snapshot.projects.filter(project => project.value.lifecycle === 'active' && (
    titleMatches(project.value.title) || props.snapshot.sessions.some(session => showSession(project, session))
  ))
  const run = (action: () => Promise<unknown>) => {
    void action().catch(props.onError)
  }
  const update = (
    project: CreativeProject,
    patch: { lifecycle?: 'active' | 'archived' | 'trashed'; sortOrder?: number },
  ) =>
    props.request({
      type: 'updateProject',
      operationId: crypto.randomUUID(),
      projectId: project.id,
      expectedRevision: project.revision,
      ...patch,
    })
  const activeOrder = props.snapshot.projects.filter((item) => item.value.lifecycle === 'active')
  const canOrder = !props.projectFileWindow && !search.trim() && !props.busy && !ordering
  const reorder = async (values: readonly CreativeProject[]) => {
    if (!canOrder || orderingRef.current || values.every((item, index) => item.id === activeOrder[index]?.id)) return
    orderingRef.current = true
    setOrdering(true)
    try {
      await props.request({
        type: 'reorderProjects',
        operationId: crypto.randomUUID(),
        scope: 'active',
        projects: values.map((item) => ({ projectId: item.id, expectedRevision: item.revision })),
      })
    } finally {
      orderingRef.current = false
      setOrdering(false)
      setDragging(undefined)
      setDrop(undefined)
      dragSource.current = undefined
    }
  }
  const move = async (project: CreativeProject, direction: -1 | 1) => {
    const values = [...activeOrder],
      index = values.findIndex((item) => item.id === project.id),
      other = values[index + direction]
    if (!other || !canOrder) return
    values[index] = other
    values[index + direction] = project
    await reorder(values)
  }
  const editName = (record: CreativeProject | CreativeSession) => {
    setRename(record)
    setRenameText(record.value.title)
  }
  const sessionMenu = (session: CreativeSession) => [
    { id: 'rename', label: c('重命名会话', 'Rename chat'), onSelect: () => editName(session) },
    {
      id: 'archive',
      label: c('归档会话', 'Archive chat'),
      onSelect: () =>
        run(() =>
          props.request({
            type: 'updateSession',
            operationId: crypto.randomUUID(),
            sessionId: session.id,
            expectedRevision: session.revision,
            lifecycle: 'archived',
          }),
        ),
    },
  ]
  return (
    <aside className="creative-tree" aria-label={c('项目与会话', 'Projects and chats')}>
      <div className="creative-row creative-sidebar-heading">
        <strong>{c('项目', 'Projects')}</strong>
        <ActionMenu
          iconOnly
          disabled={props.busy}
          label={c('项目栏菜单', 'Projects menu')}
          items={[
            ...(!props.projectFileWindow && props.projectId && props.onHome ? [{ id: 'home', label: c('返回首页', 'Back to home'), onSelect: props.onHome }] : []),
            ...(props.onCreateFile ? [{ id: 'create-file', label: props.projectFileWindow ? c('新建旧版工程…', 'New legacy project…') : c('新建项目…', 'New project…'), onSelect: props.onCreateFile }] : []),
            props.projectFileWindow
              ? { id: 'open-file', label: c('打开旧版工程…', 'Open legacy project…'), onSelect: () => run(() => props.request({ type: 'openProjectFile', operationId: crypto.randomUUID() })) }
              : { id: 'open-folder', label: c('打开项目文件夹…', 'Open project folder…'), onSelect: () => run(async () => {
                  const { result } = await props.request({ type: 'openProjectFolder', operationId: crypto.randomUUID() })
                  if ((result as { projectId?: string })?.projectId) setSearch('')
                }) },
            ...(!props.projectFileWindow ? [{ id: 'import', label: c('迁移旧版作品…', 'Migrate older work…'), onSelect: props.onImport }] : []),
          ]}
        />
      </div>
      <button
        type="button"
        title={c('新会话', 'New chat')}
        className="creative-new-project new-task-button primary-button"
        disabled={props.busy}
        onClick={() => {
          props.onNewChat?.()
        }}
      >
        <Plus size={16} />
        {c('新会话', 'New chat')}
      </button>
      <label className="creative-search">
        <Search size={15} aria-hidden="true" />
        <input
          ref={searchRef}
          aria-label={c('搜索项目与会话', 'Search projects and chats')}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
            setLimit(100)
          }}
        />
      </label>
      <div className="creative-tree-list" data-project-view="active">
        {projects.slice(0, limit).map((project) => {
          const selected = props.projectId === project.id
          const sessions = props.snapshot.sessions.filter(session => showSession(project, session))
          const menu = [
      {
        id: 'session',
        label: c('新建会话', 'New chat'),
        onSelect: () => run(() => props.onCreateSession(project)),
      },
      { id: 'rename', label: c('重命名项目', 'Rename project'), onSelect: () => editName(project) },
      ...(!props.projectFileWindow ? [{
        id: 'reveal-folder',
        label: c('在资源管理器中显示', 'Show in File Explorer'),
        onSelect: () => run(async () => {
          const { result, error } = await props.request({ type: 'revealProjectFolder', projectId: project.id })
          if (error) throw { assistantError: error }
          if ((result as { unbound?: boolean })?.unbound) setUnbound(project)
        }),
      }, {
        id: 'up',
        label: c('上移项目', 'Move project up'),
        disabled: !canOrder || activeOrder[0]?.id === project.id,
        disabledReason: search.trim()
          ? c('清除搜索后可调整项目顺序', 'Clear search to reorder projects')
          : c('已是第一个项目或正在保存', 'First project or saving'),
        onSelect: () => run(() => move(project, -1)),
      },
      {
        id: 'down',
        label: c('下移项目', 'Move project down'),
        disabled: !canOrder || activeOrder.at(-1)?.id === project.id,
        disabledReason: search.trim()
          ? c('清除搜索后可调整项目顺序', 'Clear search to reorder projects')
          : c('已是最后一个项目或正在保存', 'Last project or saving'),
        onSelect: () => run(() => move(project, 1)),
      }] : []),
      {
        id: 'materials',
        label: c('项目资料', 'Project materials'),
        onSelect: () => props.onProjectInfo(project, 'materials'),
      },
      {
        id: 'permissions',
        label: c('权限与扩展', 'Permissions & extensions'),
        onSelect: () => props.onProjectInfo(project, 'permissions'),
      },
      ...(props.projectFileWindow ? [{
        id: 'save-file', label: c('保存工程文件', 'Save project file'),
        onSelect: () => run(() => props.request({ type: 'saveProjectFile', operationId: crypto.randomUUID(), projectId: project.id })),
      }, {
        id: 'copy-file', label: c('另存工程副本…', 'Save a project copy…'),
        onSelect: () => run(() => props.request({ type: 'copyProjectFile', operationId: crypto.randomUUID(), projectId: project.id })),
      }] : [{
        id: 'export',
        label: c('导出项目', 'Export project'),
        onSelect: () =>
          run(() =>
            props.request({
              type: 'exportProject',
              operationId: crypto.randomUUID(),
              projectId: project.id,
            }),
          ),
      }]),
      {
        id: 'pause',
        label: c('暂停项目全部工作', 'Pause all project work'),
        onSelect: () =>
          run(() =>
            props.request({
              type: 'control',
              operationId: crypto.randomUUID(),
              scope: 'project',
              projectId: project.id,
              action: 'pause',
            }),
          ),
      },
      ...(!props.projectFileWindow ? [{
        id: 'archive',
        label: c('归档项目', 'Archive project'),
        onSelect: () =>
          run(() => update(project, { lifecycle: 'archived' })),
      },
      {
        id: 'trash',
        label: c('移入回收站', 'Move to trash'),
        danger: true,
        onSelect: () => run(() => update(project, { lifecycle: 'trashed' })),
      }] : []),
    ]
          return (
            <section key={project.id}>
              <WorkspaceItemRow
                title={project.value.title}
                description={c('项目', 'Project')}
                icon={<FolderOpen size={14} aria-hidden="true" />}
                onSelect={() => props.onSelect(project.id)}
                menu={{
                  label: `${project.value.title} · ${c('项目菜单', 'Project menu')}`,
                  items: menu,
                  disabled: props.busy || ordering,
                }}
                buttonProps={{
                  'data-testid': 'creative-project-row',
                  'data-project-id': project.id,
                  'aria-expanded': selected,
                }}
                rowProps={{
                  draggable: canOrder,
                  'data-project-drag-id': project.id,
                  'data-dragging': dragging === project.id ? 'true' : 'false',
                  'data-drop-position': drop?.id === project.id ? (drop.after ? 'after' : 'before') : undefined,
                  onDragStart: (event) => {
                    if (!canOrder) {
                      event.preventDefault()
                      return
                    }
                    dragSource.current = project.id
                    setDragging(project.id)
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('application/x-hoodmagic-creative-project', project.id)
                  },
                  onDragEnd: () => {
                    dragSource.current = undefined
                    setDragging(undefined)
                    setDrop(undefined)
                  },
                  onDragOver: (event) => {
                    if (
                      !canOrder ||
                      !dragSource.current ||
                      dragSource.current === project.id ||
                      !event.dataTransfer.types.includes('application/x-hoodmagic-creative-project')
                    )
                      return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                    const rect = event.currentTarget.getBoundingClientRect()
                    setDrop({ id: project.id, after: event.clientY > rect.top + rect.height / 2 })
                  },
                  onDragLeave: (event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(undefined)
                  },
                  onDrop: (event) => {
                    event.preventDefault()
                    const source = event.dataTransfer.getData('application/x-hoodmagic-creative-project')
                    if (!canOrder || source !== dragSource.current || source === project.id) return
                    const values = activeOrder.filter((item) => item.id !== source),
                      moving = activeOrder.find((item) => item.id === source)
                    if (!moving) return
                    const rect = event.currentTarget.getBoundingClientRect(),
                      after = event.clientY > rect.top + rect.height / 2,
                      index = values.findIndex((item) => item.id === project.id)
                    if (index < 0) return
                    values.splice(index + (after ? 1 : 0), 0, moving)
                    run(() => reorder(values))
                  },
                }}
              />
              {(selected || query) ? (
                <div className="creative-children">
                  {sessions.map((session) => {
                    const activity = props.sessionActivity?.get(session.id)
                    return (
                      <div
                        className="creative-session-branch"
                        data-testid="creative-session-branch"
                        data-session-id={session.id}
                        key={session.id}
                      >
                        <WorkspaceItemRow
                          title={session.value.title}
                          description={
                            activity === 'attention' ? c('需要处理', 'Needs attention')
                                : activity === 'running' ? c('正在执行', 'Running') : c('会话', 'Chat')
                          }
                          icon={
                            activity === 'attention' ? (
                              <CircleAlert size={14} aria-hidden="true" />
                            ) : activity === 'running' ? (
                              <LoaderCircle size={14} aria-hidden="true" />
                            ) : (
                              <MessageSquare size={14} aria-hidden="true" />
                            )
                          }
                          selected={props.sessionId === session.id}
                          onSelect={() => props.onSelect(project.id, session.id)}
                          buttonProps={{ 'data-testid': 'creative-session-row', 'data-session-id': session.id }}
                          menu={{
                            label: `${session.value.title} · ${c('会话菜单', 'Chat menu')}`,
                            items: sessionMenu(session),
                            disabled: props.busy,
                          }}
                        />
                      </div>
                    )})}
                </div>
              ) : null}
            </section>
          )
        })}
        {!projects.length && search.trim() ? (
          <div className="creative-sidebar-empty">
            <span role="status">{c('没有匹配项目', 'No matching projects')}</span>
            <button type="button" className="ghost-button" onClick={() => {
              setSearch('')
              setLimit(100)
              searchRef.current?.focus()
            }}>{c('清空搜索', 'Clear search')}</button>
          </div>
        ) : null}
        {projects.length > limit ? (
          <button type="button" onClick={() => setLimit((value) => value + 100)}>
            {c('加载更多项目', 'Load more projects')}
          </button>
        ) : null}
      </div>
      <nav className="creative-sidebar-views" aria-label={c('项目列表', 'Project lists')}>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={event => props.onOpenLifecycle('archived', event.currentTarget)}
        >
          <Archive size={15} />
          {props.projectFileWindow ? c('已归档会话', 'Archived chats') : c('已归档', 'Archived')}
        </button>
        {!props.projectFileWindow && (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={event => props.onOpenLifecycle('trashed', event.currentTarget)}
          >
            <Trash2 size={15} />
            {c('回收站', 'Trash')}
          </button>
        )}
      </nav>
      <ModalSurface open={!!unbound} labelledBy={dialogId+'-folder'} backdropClassName="creative-dialog-backdrop" surfaceClassName="creative-dialog" onClose={() => setUnbound(undefined)}>
        {unbound && <>
          <h2 id={dialogId+'-folder'}>{c('为此项目创建文件夹', 'Create a folder for this project')}</h2>
          <p>{c('「'+unbound.value.title+'」目前只保存在本机。选择位置后，将为它新建项目文件夹。', '“'+unbound.value.title+'” is stored locally. Choose a location for its new project folder.')}</p>
          <div className="creative-row">
            <button type="button" onClick={() => setUnbound(undefined)}>{c('取消', 'Cancel')}</button>
            <button type="button" className="primary" disabled={props.busy} onClick={() => {
              setUnbound(undefined)
              run(() => props.request({ type: 'bindProjectFolder', projectId: unbound.id, operationId: crypto.randomUUID() }))
            }}>{c('选择位置…', 'Choose location…')}</button>
          </div>
        </>}
      </ModalSurface>
      <ModalSurface
        open={!!rename}
        labelledBy={dialogId}
        backdropClassName="creative-dialog-backdrop"
        surfaceClassName="creative-dialog"
        onClose={() => {
          if (!renameBusy && !composing.current) setRename(undefined)
        }}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!rename || !renameText.trim() || composing.current || renameBusy) return
            setRenameBusy(true)
            run(async () => {
              try {
                await props.request(
                  rename.kind === 'project'
                    ? {
                        type: 'updateProject',
                        operationId: crypto.randomUUID(),
                        projectId: rename.id,
                        expectedRevision: rename.revision,
                        title: renameText.trim(),
                      }
                    : {
                        type: 'updateSession',
                        operationId: crypto.randomUUID(),
                        sessionId: rename.id,
                        expectedRevision: rename.revision,
                        title: renameText.trim(),
                      },
                )
                setRename(undefined)
              } finally {
                setRenameBusy(false)
              }
            })
          }}
        >
          <div className="creative-row">
            <h2 id={dialogId}>{c('重命名', 'Rename')}</h2>
            <button
              type="button"
              disabled={renameBusy}
              aria-label={c('关闭', 'Close')}
              onClick={() => setRename(undefined)}
            >
              <X size={16} />
            </button>
          </div>
          <input
            autoFocus
            aria-label={c('名称', 'Name')}
            value={renameText}
            onChange={(event) => setRenameText(event.target.value)}
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={() => {
              composing.current = false
            }}
          />
          <div className="creative-row">
            <button type="submit" className="primary" disabled={renameBusy || !renameText.trim()}>
              {c('保存', 'Save')}
            </button>
            <button type="button" disabled={renameBusy} onClick={() => setRename(undefined)}>
              {c('取消', 'Cancel')}
            </button>
          </div>
        </form>
      </ModalSurface>
    </aside>
  )
}
