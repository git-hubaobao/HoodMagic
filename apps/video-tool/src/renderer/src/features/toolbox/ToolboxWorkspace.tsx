import {WorkMenu,WorkConfirmation} from './WorkMenu'
import { ToolboxPlugins } from './ToolboxPlugins'
import {
  BriefcaseBusiness,
  Clapperboard,
  Folder,
  ImagePlus,
  LayoutPanelTop,
  ListVideo,
  Plus,
  Puzzle,
  RefreshCw,
  Scissors,
} from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { canvasPlugins, type PluginCatalog, type PluginId } from '../../../../shared/plugins/catalog'
import { DirectorCameraIcon } from '../../components/DirectorCameraIcon'
import { SelectMenu } from '../../components/SelectMenu'
import { type ToolboxProps, useToolbox } from './useToolbox'
import './toolbox.css'

const icons = { storyboard: ListVideo, editing: Scissors, director: DirectorCameraIcon, animation: Clapperboard, photocraft: ImagePlus }
const copy = {
  zh: {
    title: '工具箱',
    plugins: '管理插件',
    project: '项目',
    newBoard: '新建画板', openBoard: '打开画板', boardName: '画板',
    board: '作品所属画板', unbound: '未关联画板', locate: '在画板中定位',
    refresh: '刷新',
    loading: '正在加载作品…',
    tools: { storyboard: '分镜本', editing: '视频剪辑', director: '3D 导演台', animation: '动画制作', photocraft: '图片编辑' },
    names: { storyboard: '新建分镜本', editing: '新建剪辑工程', director: '新建 3D 场景', animation: '新建动画', photocraft: '新建图片' },
    create: '新建',
    creating: '正在新建…',
    unavailable: '当前不可用',
    works: '全部作品', recent: '最近打开', search: '搜索作品', clear: '清除筛选', none: '没有匹配的作品', cancel: '取消', confirm: '确认添加',
    empty: '还没有作品。选择上方工具新建第一份作品。',
    inactive: '当前没有可用工具。',
    target: '目标画板',
    select: '选择画板',
    missing: '所选画板不可用，请重新选择。',
    noBoards: '暂无可用画板。新建或打开画板后，请刷新。',
    open: '打开原作',
    opening: '正在打开…',
    attach: '添加到画板',
    attaching: '正在添加…',
    cannotAttach: '暂不支持添加到画板',
    errors: {
      createBoard: '未能确认新画板，请先刷新画板列表。',
      list: '无法加载作品，请刷新重试。',
      read: '无法打开原作，请刷新后检查作品是否仍在。',
      create: '未能确认新建结果，请先刷新作品列表。',
      attach: '未能确认添加结果，请先检查目标画板。',
    },
  },
  en: {
    title: 'Toolbox',
    plugins: 'Manage plugins',
    project: 'Project',
    newBoard: 'New board', openBoard: 'Open board', boardName: 'Board',
    board: 'Board', unbound: 'Unlinked works', locate: 'Show on board',
    refresh: 'Refresh',
    loading: 'Loading works…',
    tools: { storyboard: 'Storyboard', editing: 'Video editing', director: '3D director', animation: 'Animation', photocraft: 'Image editor' },
    names: {
      storyboard: 'New storyboard',
      editing: 'New video edit',
      director: 'New 3D scene',
      animation: 'New animation',
      photocraft: 'New image',
    },
    create: 'New',
    creating: 'Creating…',
    unavailable: 'Not available',
    works: 'All works', recent: 'Recently opened', search: 'Search works', clear: 'Clear filters', none: 'No matching works', cancel: 'Cancel', confirm: 'Confirm addition',
    empty: 'No works yet. Choose a tool above to create one.',
    inactive: 'No tools are available here.',
    target: 'Target board',
    select: 'Choose a board',
    missing: 'The selected board is unavailable. Choose another board.',
    noBoards: 'No boards available. Create or open a board, then refresh.',
    open: 'Open original',
    opening: 'Opening…',
    attach: 'Add to board',
    attaching: 'Adding…',
    cannotAttach: 'Cannot be added to a board',
    errors: {
      createBoard: 'New board not confirmed. Refresh the board list first.',
      list: 'Could not load works. Refresh to try again.',
      read: 'Could not open the original. Refresh to check whether it still exists.',
      create: 'Creation not confirmed. Refresh the list before trying again.',
      attach: 'Addition not confirmed. Check the target board first.',
    },
  },
}

type View = { query: string; top: number; focus?: string; offset?: number; recent: string[]; boardId?: string; tool?: PluginId }
const views = new WeakMap<ToolboxProps['api'], Map<string, View>>()
function getView(api: ToolboxProps['api'], catalog: PluginCatalog): View {
  const scopes = views.get(api) ?? new Map<string, View>()
  views.set(api, scopes)
  const scope = catalog.project ? 'project:' + catalog.project.id : 'standalone'
  let view = scopes.get(scope)
  if (!view) {
    view = { query: '', top: 0, recent: [] }
    scopes.set(scope, view)
  }
  return view
}
const workKey = (doc: { pluginId: PluginId; id: string }) => JSON.stringify([doc.pluginId, doc.id])
const returnControl = (host: HTMLElement, key: string) =>
  Array.from(host.querySelectorAll<HTMLElement>('[data-return]')).find(item => item.dataset.return === key)

export function ToolboxWorkspace(props: ToolboxProps) {
  const { language } = props
  const page = useRef<HTMLElement>(null)
  const [addingPlugin, setAddingPlugin] = useState(false)
  const state = useToolbox({ ...props, onOpen: doc => {
    if (state.catalog) {
      const view = getView(props.api, state.catalog)
      const key = workKey(doc)
      view.recent = [key, ...view.recent.filter(id => id !== key)].slice(0, 12)
    }
    props.onOpen(doc)
  } })
  const { catalog, pending, failure, refresh } = state
  const t = copy[language]
  const message = language === 'zh' ? failure?.error?.messageZh : failure?.error?.messageEn
  const error = failure && (
    <p className="toolbox-error" role="alert">
      {message || t.errors[failure.request.action]}
    </p>
  )
  const failedWork = failure && 'id' in failure.request ? failure.request : undefined
  return (
    <section ref={page} className="toolbox" aria-label={t.title} lang={language}>
      <div className="toolbox-content">
        <header className="toolbox-bar">
          <div className="workspace-page-heading">
            <BriefcaseBusiness aria-hidden size={20} />
            <h1>{t.title}</h1>
          </div>
          <div className="toolbox-actions">
            {props.onManagePlugins && (
              <button type="button" className="ghost-button toolbox-action" disabled={addingPlugin} onClick={props.onManagePlugins}>
                <Puzzle aria-hidden size={16} />
                {t.plugins}
              </button>
            )}
            <button type="button" className="ghost-button toolbox-action" disabled={!!pending} onClick={refresh}>
              <RefreshCw aria-hidden size={16} />
              {t.refresh}
            </button>
          </div>
        </header>
        {pending?.action === 'list' && <output>{t.loading}</output>}
        {!failedWork && error}
        {catalog && (
          <ToolboxGroup
            key={catalog.project ? `project:${catalog.project.id}` : 'standalone'}
            api={props.api} refresh={state.refresh}
            page={page}
            view={getView(props.api, catalog)}
            onDirectory={props.onDirectory}
            onBoard={props.onBoard}
            onOpenBoard={props.onOpenBoard}
            createBoard={state.createBoard}
            catalog={catalog}
            language={language}
            pending={pending}
            failedWork={failedWork}
            error={error}
            open={state.open}
            attach={state.attach}
          >
            {props.onManagePlugins && <ToolboxPlugins {...props} boards={catalog.boards} busy={addingPlugin} setBusy={setAddingPlugin} />}
          </ToolboxGroup>
        )}
      </div>
    </section>
  )
}

type GroupProps = Pick<ReturnType<typeof useToolbox>, 'pending' | 'open' | 'attach' | 'createBoard'> & {
  onOpenBoard: ToolboxProps['onOpenBoard']
  api: ToolboxProps['api']
  refresh():void
  children: React.ReactNode
  page: React.RefObject<HTMLElement | null>
  view: View
  onDirectory: ToolboxProps['onDirectory']
  onBoard: ToolboxProps['onBoard']
  catalog: PluginCatalog
  failedWork: { pluginId: PluginId; id: string } | undefined
  error: React.ReactNode
  language: ToolboxProps['language']
}

function ToolboxGroup({ children, api, refresh, view, page, onDirectory, onBoard, onOpenBoard, createBoard, catalog, language, pending, open, attach, failedWork, error }: GroupProps) {
  const t = copy[language]
  const { project, available, boards } = catalog
  const [scope, setScope] = useState((view.focus ? view.boardId : undefined) ?? catalog.activeBoardId ?? boards[0]?.id ?? '')
  const [tool, setTool] = useState(view.tool)
  const currentBoard = project ? boards.find(item => item.id === scope) : undefined
  const unbound = catalog.documents.filter(doc => !doc.boardId)
  const documents = !project ? catalog.documents : currentBoard
    ? catalog.documents.filter(doc => doc.boardId === currentBoard.id) : scope ? [] : unbound
  function selectTool(id?: PluginId) {
    if (!id) delete view.tool
    else view.tool = id
    setTool(view.tool)
    setTarget(undefined)
    setQuery(view.query = '')
  }
  function directory(id: PluginId) {
    if (!project) return onDirectory?.(id)
    if (currentBoard && !documents.some(doc => doc.pluginId === id)) {
      remember('dir:' + id)
      create(id, true)
      return
    }
    selectTool(tool === id ? undefined : id)
  }
  const [query, setQuery] = useState(view.query)
  const [selected,select] = useState<PluginCatalog['documents'][number]>()
  const [target, setTarget] = useState<string>()
  const [boardId, setBoardId] = useState('')
  const board = boards.find(item => item.id === boardId)
  function switchBoard(id: string) {
    view.boardId = id
    setScope(id)
    setBoardId('')
    selectTool()
  }
  function addBoard() {
    const titles = new Set(boards.map(item => item.title))
    let index = boards.length + 1
    while (titles.has(t.boardName + ' ' + index)) index++
    createBoard(t.boardName + ' ' + index, switchBoard)
  }
  const search = useRef<HTMLInputElement>(null)
  const visible = documents.filter(doc => (!tool || doc.pluginId === tool) && (doc.title + ' ' + t.tools[doc.pluginId]).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const recent = query.trim() ? [] : view.recent.flatMap(key => visible.filter(doc => workKey(doc) === key))
  const others = visible
  const remember = (focus: string) => {
    const host = page.current
    if (project) view.boardId = scope
    view.focus = focus
    view.top = host?.scrollTop ?? 0
    delete view.offset
    if (!host || !view.top) return
    const control = returnControl(host, focus)
    if (control) view.offset = control.getBoundingClientRect().top - host.getBoundingClientRect().top
  }
  useLayoutEffect(() => {
    const host = page.current
    if (!host || !view.focus) return
    const previous = returnControl(host, view.focus)
    host.scrollTop = view.top
    // A newly opened work can add a row above the original list.
    if (previous && view.offset !== undefined) {
      host.scrollTop += previous.getBoundingClientRect().top - host.getBoundingClientRect().top - view.offset
    }
    const element = previous?.matches(':disabled') ? search.current : previous ?? search.current ?? host.querySelector('button')
    element?.focus({ preventScroll: true })
    if (element) {
      const bounds = element.getBoundingClientRect(), viewport = host.getBoundingClientRect()
      if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) element.scrollIntoView({ block: 'nearest' })
    }
    delete view.focus
    delete view.offset
  }, [view, page])

  function create(pluginId: PluginId, firstWork = false) {
    if (project && !currentBoard) return
    const base = t.names[pluginId]
    const titles = new Set(documents.filter((doc) => doc.pluginId === pluginId).map((doc) => doc.title))
    let title = base
    for (let n = 2; titles.has(title); n++) title = `${base} ${n}`
    if (project) selectTool(firstWork ? undefined : pluginId)
    open({ type: 'canvasPlugin', action: 'create', pluginId, title, operationId: crypto.randomUUID(),
      ...(currentBoard ? {boardId:currentBoard.id, expectedGraphRevision:currentBoard.revision} : {}) })
  }

  return (
    <>
      {project && <div className="toolbox-bar">
        <h2 className="toolbox-scope">
          <Folder aria-hidden size={16} />
          {t.project} · {project.title}
        </h2>
        <div className="toolbox-board">
          <LayoutPanelTop aria-hidden size={16} />
          <SelectMenu value={scope} ariaLabel={t.board} searchLabel={t.select} disabled={!!pending}
            displayValue={currentBoard?.title ?? (scope ? t.select : t.unbound)}
            options={[...boards.map(b => ({value:b.id,label:b.title})), ...(!api.projectFileWindow && !unbound.length ? [] : [{value:'',label:t.unbound + ' · ' + unbound.length}])]}
            onChange={switchBoard} />
          <button type="button" className="ghost-button toolbox-action toolbox-add-board" title={t.newBoard}
            aria-label={t.newBoard} disabled={!!pending} onClick={addBoard}><Plus aria-hidden size={16} />{t.newBoard}</button>
          {onOpenBoard && currentBoard && <button type="button" className="ghost-button toolbox-action"
            disabled={!!pending} onClick={() => onOpenBoard(currentBoard.id)}>{t.openBoard}</button>}
        </div>
      </div>}
      {project && !boards.length && <p>{t.noBoards}</p>}
      {project && scope && !currentBoard && <p role="alert">{t.missing}</p>}
      <div className="toolbox-tools">
        {canvasPlugins.map(({ pluginId }) => {
          const Icon = icons[pluginId]
          const inlineDirectory = !!project
          const enabled = available.includes(pluginId)
          const creating = pending?.action === 'create' && pending.pluginId === pluginId
          return (
            <div className="toolbox-tool" key={pluginId}>
              <button type="button" className="toolbox-directory" data-return={'dir:' + pluginId}
                aria-label={enabled ? t.tools[pluginId] : `${t.tools[pluginId]}: ${t.unavailable}`}
                aria-pressed={inlineDirectory ? tool === pluginId : undefined}
                disabled={!enabled || (!inlineDirectory && !onDirectory) || !!pending}
                onClick={() => { if (!inlineDirectory) remember('dir:' + pluginId); directory(pluginId) }}>
                <Icon aria-hidden size={20} />
                <span>{t.tools[pluginId]}{!enabled && <span className="toolbox-meta">{t.unavailable}</span>}</span>
              </button>
              <button className="toolbox-create" type="button" title={t.names[pluginId]} data-return={'new:' + pluginId}
                aria-label={creating ? t.creating : t.names[pluginId]} disabled={!enabled || !!pending || (!!project && !currentBoard)}
                onClick={() => { remember('new:' + pluginId); create(pluginId) }}>
                <Plus aria-hidden size={16} />
              </button>
            </div>
          )
        })}
      </div>
      {children}
      {!!documents.length && <div className="toolbox-bar toolbox-works">
        <h2>{recent.length ? t.recent : tool ? t.tools[tool] : t.works} · {recent.length || visible.length}</h2>
        <input ref={search} type="search" aria-label={t.search} placeholder={t.search} value={query}
          disabled={!!pending} onChange={event => { setQuery(view.query = event.target.value); setTarget(undefined) }} />
      </div>}
      {!documents.length && <p>{!available.length ? t.inactive : project && !currentBoard ? t.none : t.empty}</p>}
      {!!documents.length && !visible.length && <p>{t.none} <button type="button" className="ghost-button"
        onClick={() => { selectTool(); search.current?.focus() }}>{t.clear}</button></p>}
      {selected && <WorkConfirmation action="trash" title={selected.title} language={language} linked={selected.pluginId==='editing' && !selected.attachable}
        close={()=>{select(undefined);refresh()}} execute={async operationId=>{
          const {pluginId,id,revision:expectedRevision}=selected
          if(pluginId==='director' && api.trashDirectorScene) await api.trashDirectorScene({operationId,sceneId:id,expectedRevision,restore:false})
          else if(pluginId==='storyboard' && api.trashStoryboardBook) await api.trashStoryboardBook({commandId:operationId,bookId:id,expectedRevision,restore:false})
          else if(pluginId==='editing' && api.changeEditProjectState) await api.changeEditProjectState({operationId,editProjectId:id,expectedRevision,action:'trash'})
          else if(pluginId==='animation' && api.animation) {
            const impact=await api.animation.deletionImpact(id)
            if(!impact.canTrash) throw new Error('in use')
            await api.animation.trash({operationId,animationId:id,expectedRevision})
          } else throw new Error('unavailable')
        }}/>}
      {[recent, others].map((group, index) => !!group.length && <div key={index}>
        {!!recent.length && index === 1 && <h2 className="toolbox-works">{t.works} · {others.length}</h2>}
        <ul className={index === 0 ? 'toolbox-list toolbox-recent' : 'toolbox-list'}>
          {group.map(doc => {
            const { pluginId, id, title } = doc
            const key = (index === 0 ? 'recent:' : '') + workKey(doc)
            const Icon = icons[pluginId]
            const enabled = available.includes(pluginId)
            const active = pending && 'id' in pending && pending.id === id && pending.pluginId === pluginId ? pending.action : null
            const expanded = target === key
            return <li key={key}>
              <button type="button" className="toolbox-original" data-return={key} disabled={!enabled || !!pending}
                aria-label={index === 0 ? t.recent + ' · ' + title : `${t.open}: ${title}`} title={title}
                onClick={() => { remember(key); open({ type: 'canvasPlugin', action: 'read', pluginId, id }) }}>
                <Icon aria-hidden size={16} />
                <span>{title}<span className="toolbox-meta">{active === 'read' ? t.opening : t.tools[pluginId]}</span></span>
              </button>
              {index === 0 ? null : doc.boardId && doc.nodeId ? <button type="button" className="ghost-button toolbox-action"
                disabled={!!pending} onClick={() => { delete view.focus; onBoard(doc.boardId!,doc.nodeId!) }}>
                <LayoutPanelTop aria-hidden size={16} />{t.locate}
              </button> : !enabled || !doc.attachable || !!doc.boardId ? <span className="toolbox-meta">{enabled ? t.cannotAttach : t.unavailable}</span> :
                <button type="button" className="ghost-button toolbox-action" disabled={!!pending}
                  aria-expanded={expanded} data-return={'attach:' + key} aria-label={`${t.attach}: ${title}`}
                  onClick={() => { setTarget(expanded ? undefined : key); setBoardId(boards.length === 1 ? boards[0]!.id : '') }}>
                  <LayoutPanelTop aria-hidden size={16} />{t.attach}
                </button>}
              {pluginId !== 'photocraft' && <WorkMenu title={title} language={language} disabled={!enabled || !!pending}
                open={()=>{remember(key);open({type:'canvasPlugin',action:'read',pluginId,id})}}
                extras={onDirectory && !project?[{id:'directory',label:t.tools[pluginId],onSelect:()=>onDirectory(pluginId)}]:[]}
                choose={()=>select(doc)}/>}
              {expanded && enabled && doc.attachable && <div className="toolbox-target" onKeyDown={event => {
                if (event.key === 'Escape' && !event.defaultPrevented && !pending) {
                  event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[aria-expanded]')?.focus()
                  setTarget(undefined)
                }
              }}>
                {!boards.length ? <span>{t.noBoards}</span> : <>
                  <span>{t.target}</span>
                  {boards.length === 1 && board ? <strong>{board.title}</strong> :
                    <SelectMenu value={boardId} disabled={!!pending} onChange={setBoardId} searchLabel={t.select}
                      ariaLabel={t.target} displayValue={board?.title ?? t.select}
                      options={boards.map(item => ({ value: item.id, label: item.title }))} />}
                  {!!boardId && !board && <span className="toolbox-error" role="alert">{t.missing}</span>}
                  <button type="button" className="primary-button" disabled={!board || !!pending}
                    onClick={() => { if (project) delete view.focus; else remember('attach:' + key); attach(doc, board) }}>{active === 'attach' ? t.attaching : t.confirm}</button>
                </>}
                <button type="button" className="ghost-button" disabled={!!pending} onClick={event => {
                  event.currentTarget.closest('li')?.querySelector<HTMLButtonElement>('[aria-expanded]')?.focus()
                  setTarget(undefined)
                }}>{t.cancel}</button>
              </div>}
              {index === 1 && failedWork?.pluginId === pluginId && failedWork.id === id && error}
            </li>
          })}
        </ul>
      </div>)}
    </>
  )
}
