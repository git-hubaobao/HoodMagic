import { CreativeMention } from './CreativeMention'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { BookOpen, Clapperboard, ScanLine, Sparkles, Video, AtSign, Box, Check, ChevronLeft, FileText, Image, LayoutTemplate, Paperclip, Plus, Puzzle } from 'lucide-react'
import type { CreativeInputReference, CreativeRequest, CreativeResponse } from '../../../../shared/creative/contracts'
import { PopoverSurface } from '../../components/PopoverSurface'
import { creativeInputReferences } from './creativeInputReferences'
import { creativeErrorMessage } from './creativeErrorMessage'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import './creative-add-menu.css'

const workIcons:Record<string,typeof Box>={storyboard:BookOpen,storyboard_book:BookOpen,photocraft:Image,edit_project:Clapperboard,director:Video,director_scene:Video,animation:Sparkles,document:FileText}

export type CreativeAddMenuProps = Readonly<{
  projectId: string
  sessionId: string
  language: 'zh' | 'en'
  selected: readonly CreativeInputReference[]
  request: (request: CreativeRequest) => Promise<CreativeResponse>
  onChoose: (reference: CreativeInputReference) => void
  onFile: () => void
  currentObject?: Readonly<{ kind: string; id: string }>
  /** Category navigation stays inside this panel. This optional callback only observes it. */
  onBrowse?: (kind: 'library_entry' | 'object') => void
  disabled?: boolean
}>

/** One Add flow: file actions and available extensions open together. Assets and
 * native works browse within the same owned popover, never a second modal. */
export function CreativeAddMenu(props: CreativeAddMenuProps) {
  const { projectId, sessionId, language, selected, disabled = false } = props
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const mention = useContext(CreativeMention)
  const names: Record<string, string> = {
    canvas: c('画布', 'Canvas'), chat: c('对话', 'Chat'), document: c('文档', 'Document'),
    storyboard: c('分镜本', 'Storyboard'), storyboard_book: c('分镜本', 'Storyboard'),
    director: c('导演台', 'Director'), director_scene: c('导演台', 'Director'),
    animation: c('动画', 'Animation'), photocraft: c('图片编辑', 'PhotoCraft'), edit_project: c('视频剪辑', 'Editing'),
  }
  const category = (ref: CreativeInputReference) => names[(ref.objectKind === 'task' ? ref.contentKind : ref.objectKind) ?? ''] ?? c('作品', 'Work')
  const scope = JSON.stringify([projectId, sessionId]), id = useId()
  const trigger = useRef<HTMLButtonElement>(null), position = useRef<HTMLElement | null>(null), panel = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null)
  const latest = useRef(props); latest.current = props
  const currentScope = useRef(scope); currentScope.current = scope
  const epoch = useRef(0), composing = useRef(false)
  const [menu, setMenu] = useState<{ scope: string; kind: 'all' | 'library_entry' | 'object' | 'canvas_template' | 'mention' }>()
  const [query, setQuery] = useState('')
  const [attaching, setAttaching] = useState(false)
  const [state, setState] = useState<{ scope: string; phase: 'loading' | 'ready' | 'failed'; values: readonly CreativeInputReference[]; error?: unknown }>({ scope, phase: 'loading', values: [] })
  const open = !!menu && menu.scope === scope && !disabled
  const kind = menu?.kind ?? 'all'
  const close = () => { epoch.current++; composing.current = false; setMenu(undefined) }
  const closeAndFocus = () => { close(); (kind === 'mention' ? mention?.prompt.current : trigger.current)?.focus({ preventScroll: true }) }
  position.current = trigger.current?.closest<HTMLElement>('.creative-composer') ?? trigger.current

  useEffect(() => {
    const captured = ++epoch.current
    if (!open) return
    let live = true
    setState({ scope, phase: 'loading', values: [] })
    const adopt = () => live && epoch.current === captured && currentScope.current === scope && !latest.current.disabled && !!trigger.current?.isConnected
    void latest.current.request({ type: 'inputReferences', projectId }).then(response => {
      if (response.error) throw response.error
      if (adopt()) setState({ scope, phase: 'ready', values: creativeInputReferences(response.result) })
    }).catch(error => { if (adopt()) setState({ scope, phase: 'failed', values: [], error }) })
    return () => { live = false; epoch.current++ }
  }, [open, scope, projectId])
  useEffect(() => { if (disabled || menu?.scope !== scope) { composing.current = false; setMenu(undefined) } }, [disabled, scope, menu?.scope])
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => search.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [open, kind])
  useLayoutEffect(() => {
    if (!open) return
    const composer = trigger.current?.closest<HTMLElement>('.creative-composer') ?? trigger.current
    if (!composer) return
    let frame = 0
    const resize = () => {
      // The shared surface owns viewport clamping. This only follows the real
      // composer width; no viewport-wide overlay or additional surface is added.
      const width = `${Math.min(800, Math.max(320, composer.getBoundingClientRect().width))}px`
      if (panel.current?.style.getPropertyValue('--creative-add-menu-width') !== width) panel.current?.style.setProperty('--creative-add-menu-width', width)
    }
    resize()
    const observer = new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(resize) }); observer.observe(composer)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [open])

  const available = state.scope === scope ? state.values : []
  const matchesCurrent = (reference: CreativeInputReference) => reference.kind === 'object' && reference.id === props.currentObject?.id && (reference.objectKind === props.currentObject.kind || props.currentObject.kind === 'storyboard' && reference.objectKind === 'storyboard_book' || props.currentObject.kind === 'director_scene' && reference.objectKind === 'director')
  const currentReference = available.find(matchesCurrent)
  const targetKind = kind === 'all' ? 'extension' : kind === 'canvas_template' || kind === 'mention' ? 'object' : kind
  const isCanvasTemplate = (reference: CreativeInputReference) => reference.kind === 'object' && reference.objectKind === 'canvas_template'
  const filtered = available.filter(reference => reference.kind === targetKind && isCanvasTemplate(reference) === (kind === 'canvas_template') && `${reference.label ?? ''} ${reference.id} ${reference.objectKind ?? ''} ${reference.contentKind ?? ''} ${category(reference)} ${reference.contentKind === 'canvas' ? '画板' : ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  const nameCounts = new Map<string,number>()
  if(kind==='mention') for(const item of available) if(item.kind==='object' && item.label) nameCounts.set(item.label,(nameCounts.get(item.label)??0)+1)
  const loading = state.scope !== scope || state.phase === 'loading'
  const added = (reference: CreativeInputReference) => selected.some(item => item.kind === reference.kind && item.id === reference.id)
  const choose = (reference: CreativeInputReference) => {
    if (currentScope.current !== scope || latest.current.disabled || !trigger.current?.isConnected || reference.inputSupport === 'unsupported' || latest.current.selected.some(item => item.kind === reference.kind && item.id === reference.id)) return
    latest.current.onChoose(reference); closeAndFocus()
  }
  const attachCurrent = async () => {
    if (attaching || !currentReference) return
    const captured = epoch.current, current = latest.current.currentObject
    setAttaching(true)
    try {
      // Native hosts own saving. Only the subsequent Main read fixes the exact
      // committed revision; a Renderer selection is never an authority grant.
      await workspaceLeaveBarrier.prepare('workspace')
      if (!current || captured !== epoch.current || currentScope.current !== scope) return
      const response = await latest.current.request({ type: 'resolveCurrentInput', operationId: crypto.randomUUID(), projectId, sessionId, objectKind: current.kind, objectId: current.id })
      if (captured !== epoch.current || currentScope.current !== scope || current?.id !== latest.current.currentObject?.id || current?.kind !== latest.current.currentObject?.kind) return
      const fresh = creativeInputReferences([response.result]).find(matchesCurrent)
      if (!fresh) throw new Error('creative_current_work_unavailable')
      choose(fresh)
    } catch (error) { if (captured === epoch.current && currentScope.current === scope) setState({ scope, phase: 'failed', values: available, error }) }
    finally { setAttaching(false) }
  }
  const browse = (next: 'library_entry' | 'object') => { setQuery(''); setMenu({ scope, kind: next }); latest.current.onBrowse?.(next) }
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Tab') { closeAndFocus(); return }
    if (event.target === search.current && event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation()
      panel.current?.querySelector<HTMLButtonElement>('[data-add-reference]:not(:disabled)')?.click(); return
    }
    if (event.target === search.current && ['Home', 'End'].includes(event.key)) return
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>('[data-add-row]:not(:disabled)') ?? [])]
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : current < 0 ? event.key === 'ArrowDown' ? 0 : buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus({ preventScroll: true }); buttons[next]?.scrollIntoView({ block: 'nearest' })
  }
  const mentionLabel = c('引用画布或作品', 'Mention canvas or work')
  const searchLabel = kind === 'mention' ? c('搜索画布、工具或作品名称', 'Search canvases, tools or works') : kind === 'all' ? c('搜索扩展', 'Search extensions') : kind === 'library_entry' ? c('搜索素材', 'Search assets') : kind === 'canvas_template' ? c('搜索画板模板', 'Search Canvas templates') : c('搜索作品', 'Search work')
  return <div className="creative-add-menu">
    <button type="button" ref={trigger} className="action-menu-trigger creative-add-menu__trigger" data-appearance="icon" aria-label={c('添加', 'Add')} title={c('添加', 'Add')} aria-haspopup="menu" aria-expanded={open && kind !== 'mention'} aria-controls={id} disabled={disabled} onClick={() => { if (open) close(); else { setQuery(''); setMenu({ scope, kind: 'all' }) } }}><Plus size={16} aria-hidden="true" /></button>
    {mention && <button type="button" ref={mention.trigger} className="action-menu-trigger creative-add-menu__trigger" data-appearance="icon" aria-label={mentionLabel} title={mentionLabel} aria-haspopup="menu" aria-expanded={open && kind === 'mention'} aria-controls={id} disabled={disabled} onClick={() => {
      if (open && kind === 'mention') closeAndFocus()
      else { setQuery(''); setMenu({ scope, kind: 'mention' }) }
    }}><AtSign size={16} aria-hidden="true" /></button>}
    {open ? <PopoverSurface anchor={kind === 'mention' && mention ? mention.trigger : trigger} positionAnchor={position} panelRef={panel} id={id} role="group" label={c('添加引用', 'Add references')} placement="top" maxHeight={320} returnFocusOnEscape={kind !== 'mention'} onClose={reason => reason === 'escape' && kind === 'mention' ? closeAndFocus() : close()} canDismiss={() => !composing.current} className="creative-add-menu__panel" dataAttributes={{ 'data-add-category': kind }}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Descendant menu controls share one keyboard navigation owner. */}
      <div className="creative-add-menu__content" role="presentation" onKeyDown={keyboard}>
        {kind === 'all' ? <div className="creative-add-menu__actions" role="menu" aria-label={c('添加来源', 'Add source')}>
          <button type="button" role="menuitem" data-add-row="true" data-add-action="file" className="action-menu-item" onClick={() => { closeAndFocus(); latest.current.onFile() }}><Paperclip size={16} aria-hidden="true" /><span>{c('添加本地文件', 'Add local files')}</span></button>
          <button type="button" role="menuitem" data-add-row="true" data-add-action="library_entry" className="action-menu-item" onClick={() => browse('library_entry')}><Image size={16} aria-hidden="true" /><span>{c('选择素材', 'Choose assets')}</span></button>
          <button type="button" role="menuitem" data-add-row="true" data-add-action="object" className="action-menu-item" onClick={() => browse('object')}><Box size={16} aria-hidden="true" /><span>{c('引用已有作品', 'Reference existing work')}</span></button>
          {currentReference ? <button type="button" role="menuitem" data-add-row="true" data-add-action="current" className="action-menu-item" disabled={attaching || added(currentReference)} onClick={() => { void attachCurrent() }}><Box size={16} aria-hidden="true" /><span>{attaching ? c('正在保存当前作品…', 'Saving current work…') : c('附加当前作品', 'Attach current work')}</span></button> : null}
        </div> : kind === 'mention' ? null : <button type="button" data-add-row="true" data-add-action="back" className="action-menu-item creative-add-menu__back" onClick={() => { setQuery(''); setMenu({ scope, kind: kind === 'canvas_template' ? 'object' : 'all' }) }}><ChevronLeft size={14} aria-hidden="true" /><span>{kind === 'canvas_template' ? c('引用已有作品', 'Reference existing work') : c('添加', 'Add')}</span></button>}
        <div className="select-menu-search-header"><input ref={search} type="search" className="select-menu-search" aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={event => setQuery(event.target.value)} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }} /></div>
        <div className="creative-add-menu__list" role="menu" aria-label={kind === 'all' ? c('扩展', 'Extensions') : kind === 'library_entry' ? c('素材', 'Assets') : kind === 'canvas_template' ? c('画板模板', 'Canvas templates') : c('作品', 'Work')} aria-busy={loading}>
          {kind === 'object' ? <button type="button" role="menuitem" data-add-row="true" data-add-action="canvas_template" className="action-menu-item" onClick={() => { setQuery(''); setMenu({ scope, kind: 'canvas_template' }) }}><LayoutTemplate size={16} aria-hidden="true" /><span>{c('画板模板', 'Canvas templates')}</span></button> : null}
          {filtered.map((reference, index) => {
            const isAdded = added(reference), unsupported = reference.inputSupport === 'unsupported'
            const status = unsupported ? (language === 'zh' ? reference.reasonZh : reference.reasonEn) ?? c('此类型暂不能作为输入。', 'This type cannot be used as input yet.') : isAdded ? c('已添加', 'Added') : reference.inputSupport === 'tool_reference' ? c('工具引用', 'Tool reference') : undefined
            const description = kind === 'mention' ? [category(reference), (nameCounts.get(reference.label ?? '')??0)>1 ? '#' + reference.id.slice(-8) : '', status].filter(Boolean).join(' · ') : status
            const Icon = isCanvasTemplate(reference) ? LayoutTemplate : reference.kind === 'extension' ? Puzzle : reference.kind === 'object' ? (reference.contentKind==='canvas'?ScanLine:workIcons[reference.objectKind??'']??Box) : reference.contentKind?.startsWith('image') ? Image : FileText
            return <button type="button" role="menuitem" data-add-row="true" data-add-reference="true" data-reference-id={reference.id} data-reference-version={isCanvasTemplate(reference) ? reference.revision : undefined} key={JSON.stringify([reference.kind, reference.id, reference.revision, reference.version, reference.placementId, index])} className="action-menu-item creative-add-menu__item" disabled={unsupported || isAdded} title={[reference.label ?? reference.id, reference.id, reference.version ?? (reference.revision ? `r${reference.revision}` : ''), description].filter(Boolean).join(' · ')} aria-describedby={description ? `${id}-${index}` : undefined} onClick={() => choose(reference)}><Icon size={16} aria-hidden="true" /><span className="creative-add-menu__text"><span className="creative-add-menu__name">{reference.label ?? reference.id}</span>{description ? <small id={`${id}-${index}`}>{description}</small> : null}</span>{isAdded ? <Check size={14} aria-hidden="true" /> : null}</button>
          })}
          {loading ? <p className="select-menu-empty" role="status">{c('正在读取…', 'Loading…')}</p> : state.phase === 'failed' ? <p className="creative-add-menu__error" role="alert">{creativeErrorMessage(state.error, language)}</p> : !filtered.length ? <p className="select-menu-empty" role="status">{query ? c('没有匹配的内容', 'No matching references') : kind === 'all' ? c('暂无可用扩展', 'No available extensions') : c('暂无可用内容', 'No available references')}</p> : null}
        </div>
      </div>
    </PopoverSurface> : null}
  </div>
}
