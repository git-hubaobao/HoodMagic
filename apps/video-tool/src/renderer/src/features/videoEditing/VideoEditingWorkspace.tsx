import { ToolAgentButton } from '../creative/ToolAgent'
import './video-editing.css'
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { DEFAULT_EDIT_SETTINGS, type AssetItem, type EditSequencePatch, type EditTimelineIntent } from '@hoodmagic/video-core'
import type { EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { ArrowLeft, PanelLeft, PanelRight } from 'lucide-react'
import { EditorPanelSeparator } from './EditorPanelSeparator'
import { WorkspaceSubtitleDialog } from './WorkspaceSubtitleDialog'
import { ConnectedEditProjectSources, type EditProjectCanvasReader } from './ConnectedEditProjectSources'
import { VideoEditingDirectory } from './VideoEditingProjectList'
import { useEditProjectPlayback } from './EditProjectMediaControls'
import { useEditProjectMutations } from './useEditProjectMutations'
import { useEditProjectSnapshot } from './useEditProjectSnapshot'
import { SequenceMonitor, type SequenceMonitorHandle, type SequenceMonitorSource } from './SequenceMonitor'
import { WorkspaceAssetBin, type WorkspaceAsset } from './WorkspaceAssetBin'
import { WorkspaceTimeline, trackItems, type PlaceMode, type TimelineItem, type TimelineRange } from './WorkspaceTimeline'
import { WorkspaceInspector, WorkspaceSettings } from './WorkspaceProperties'
import { WorkspaceExport } from './WorkspaceExport'
import { useEditingThumbnailQueue } from './EditingThumbnail'
import { useWorkspaceAssets } from './useWorkspaceAssets'
import { runTimelineAction, timelineActionForKey } from './workspaceTimelineActions'
import { editBoundaryAtCursor, msPerFrame, sequenceEnd } from './workspaceTimelineModel'

type Language = 'en' | 'zh'
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
function localizedError(error: unknown, language: Language) {
  const raw = message(error)
  const reasons: Record<string, [string, string]> = {
    edit_project_timeline_collision_or_invalid_range: ['The edit overlaps another item or exceeds the allowed range.', '操作会造成同轨重叠，或超出可用区间。'],
    edit_project_track_locked: ['This edit affects a locked track.', '操作涉及已锁定的轨道。'],
    edit_project_track_kind_mismatch: ['This media type cannot be placed on that track.', '该轨道不接受此类素材。'],
    edit_project_asset_in_use: ['This original is used by the timeline. Remove its clips before removing the reference.', '时间线正在使用此素材。请先移除相关片段，再移除引用。'],
    edit_project_asset_identity_mismatch: ['The selected file is not the original used by this project.', '选定文件不是此工程使用的原件。'],
  }
  const match = Object.keys(reasons).find(reason => raw.endsWith(reason))
  return (match ? reasons[match]?.[language === 'zh' ? 1 : 0] : undefined) ?? raw
}

type EditorNavigation = Readonly<{ onBack(): void; backToCanvas?: boolean | undefined; onOpenDirectory?: (() => void | Promise<void>) | undefined }>
type EditorProps = EditorNavigation & Readonly<{ api: EditProjectIpcApi; id: string; language: Language; assets: readonly AssetItem[]; canvasReader?: EditProjectCanvasReader | undefined }>
function ProjectEditor({ api, id, language, assets, canvasReader, onBack, backToCanvas, onOpenDirectory }: EditorProps) {
  const { project, error, accept, refresh } = useEditProjectSnapshot(api, id)
  const mutations = useEditProjectMutations(api, id, language, accept)
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const back = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { if (error) back.current?.focus({ preventScroll: true }) }, [error])
  if (!project) return <section className="video-editing-projects">
    <div className="ve-open-recovery-actions">
      <button type="button" ref={back} onClick={onBack}>{backToCanvas ? t('Back to canvas', '返回画板') : t('Back to source', '返回来源')}</button>
      {backToCanvas && onOpenDirectory && <button type="button" onClick={() => { void onOpenDirectory() }}>{t('Project list', '工程列表')}</button>}
    </div>
    {error ? <><p role="alert">{error}</p><button type="button" onClick={refresh}>{t('Retry reading', '重试读取')}</button></> : <output>{t('Opening editing project…', '正在打开剪辑工程…')}</output>}
  </section>
  return <EditingSurface {...{ api, project, language, assets, canvasReader, onBack, backToCanvas, onOpenDirectory, mutations }} />
}

function EditingSurface({ api, project, language, assets, canvasReader, onBack, backToCanvas, onOpenDirectory, mutations }: Omit<EditorProps, 'id'> & {
  project: EditProject; mutations: ReturnType<typeof useEditProjectMutations>
}) {
  const { apply, asset, check, pending, unknown } = mutations
  const { getEditProjectWaveform, importEditProjectAssets, referenceEditProjectAsset, removeEditProjectAsset, relinkEditProjectAsset } = api
  const readThumbnail = useEditingThumbnailQueue(api, project.id, project.revision)
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [notice, setNotice] = useState('')
  const [checkMessage, setCheckMessage] = useState('')
  const [cursor, setCursor] = useState(0)
  const [selection, setSelection] = useState<readonly string[]>([])
  const [trackId, setTrackId] = useState<string>()
  const [range, setRange] = useState<TimelineRange>()
  const [dragAsset, setDragAsset] = useState<WorkspaceAsset>()
  const [mode, setMode] = useState<PlaceMode>('move')
  const [gesture, setGesture] = useState(false)
  const [source, setSource] = useState<(SequenceMonitorSource & { id: string })>()
  const previewRequest = useRef(0)
  const [importing, setImporting] = useState(false)
  const [binOpen, setBinOpen] = useState(true)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [binDrawerOpen, setBinDrawerOpen] = useState(false)
  const [inspectorDrawerOpen, setInspectorDrawerOpen] = useState(false)
  const [bounds, setBounds] = useState({ width: 1224, height: 750 })
  const [timelineHeight, setTimelineHeight] = useState(308)
  const [binWidth, setBinWidth] = useState(278)
  const [inspectorWidth, setInspectorWidth] = useState(254)
  const compact = bounds.width < 850
  const timelineMax = Math.max(184, bounds.height - 312)
  const actualTimelineHeight = Math.min(timelineHeight, timelineMax)
  const panelMax = Math.max(218, Math.min(380, Math.floor((bounds.width - 324) / 2)))
  const mediaOpen = compact ? binDrawerOpen : binOpen
  const propertiesOpen = compact ? inspectorDrawerOpen : inspectorOpen
  const toggleMedia = compact ? setBinDrawerOpen : setBinOpen
  const toggleProperties = compact ? setInspectorDrawerOpen : setInspectorOpen
  const monitor = useRef<SequenceMonitorHandle>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const root = useRef<HTMLElement>(null)
  const clipboard = useRef<readonly string[]>([])
  const composing = useRef(false)
  const propertiesButton = useRef<HTMLButtonElement>(null)
  const mediaButton = useRef<HTMLButtonElement>(null)
  const subtitleOpener = useRef<HTMLElement>(null)
  const [addCue, setAddCue] = useState<{ trackId: string; at: number }>()
  const playback = useEditProjectPlayback(api, project)
  const waveform = useCallback((clipId: string) => {
    if (!getEditProjectWaveform) return Promise.reject(new Error('edit_project_waveform_unavailable'))
    return getEditProjectWaveform({ editProjectId: project.id, expectedRevision: project.revision, clipId })
  }, [getEditProjectWaveform, project.id, project.revision])
  const bin = useWorkspaceAssets(api, project, assets)
  const seq = project.sequence
  const duration = sequenceEnd(seq)
  const frame = msPerFrame((seq.settings ?? DEFAULT_EDIT_SETTINGS).frameRate)
  const editCursor = editBoundaryAtCursor(cursor, duration, frame)
  const active = seq.tracks.flatMap(trackItems).filter(item => selection.includes(item.id))
  const disabled = pending || Boolean(unknown)
  const selected = active[0]
  const oneItem = active.length === 1 ? selected : undefined
  const pictureClip = oneItem?.clip
  const pictureTrack = pictureClip ? seq.tracks.find(track => track.id === oneItem?.trackId) : undefined
  const selectedOriginal = project.assets?.find(asset => asset.id === oneItem?.clip?.source.assetId)
  const selectedAsset = bin.items.find(asset => asset.id === oneItem?.clip?.source.assetId)
  const hasSound = pictureTrack?.kind === 'audio' || (selectedOriginal?.hasAudio !== false && selectedAsset?.kind !== 'image')
  const selectedTrack = seq.tracks.find(track => track.id === trackId)
  const revisions = useRef(project.revision); revisions.current = project.revision
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
    const surface = root.current
    if (!surface) return
    // Use the actual container before the first paint so the first Media click
    // in a narrow editor toggles the drawer, not the desktop column.
    setBounds({ width: surface.clientWidth, height: surface.clientHeight })
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBounds({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(surface)
    return () => observer.disconnect()
  }, [])
  const run = (work: () => Promise<void>) => {
    setNotice(''); return work().catch(error => { setNotice(localizedError(error, language)) })
  }
  const edit = (revision: number, edit: EditTimelineIntent) => { if (!disabled) void run(() => apply(revision, { type: 'timeline', edit })) }
  const patch = (revision: number, edits: readonly EditSequencePatch[]) => { if (!disabled) void run(() => apply(revision, { type: 'patch', edits, upgradeSequence: true })) }
  const name = (item: TimelineItem) => item.cue?.text ?? bin.items.find(asset => asset.id === item.clip?.source.assetId)?.name
    ?? assets.find(asset => asset.id === item.clip?.source.assetId)?.name ?? item.clip?.source.nodeId ?? item.id
  const projectMode = () => { ++previewRequest.current; bin.cancelPreview(); setSource(undefined) }
  const seek = (ms: number) => { projectMode(); monitor.current?.seek(ms); setCursor(ms) }
  const select = (ids: readonly string[], track?: string) => { projectMode(); monitor.current?.pause(); setSelection(ids); setTrackId(track) }
  const localPreview = (item: WorkspaceAsset) => {
    const request = ++previewRequest.current
    const revision = project.revision
    const itemInfo = { id: item.id, kind: item.kind, name: item.name }
    monitor.current?.pause(); setNotice(''); setSource({ ...itemInfo, status: 'loading' })
    void bin.preview(item).then(({ token, url }) => {
      if (previewRequest.current !== request || !bin.isCurrent(token)) return
      setSource(url && revisions.current === revision ? { ...itemInfo, url } : { ...itemInfo, status: 'unavailable' })
    }).catch(() => { if (previewRequest.current === request) setSource({ ...itemInfo, status: 'unavailable' }) })
  }
  const importMedia = (files?: readonly File[]) => {
    if (!importEditProjectAssets || importing || disabled) return
    setImporting(true)
    void run(() => asset(project.revision, request => importEditProjectAssets(request, files))).finally(() => setImporting(false))
  }
  const place = (item: WorkspaceAsset, at = editCursor, exactTrack?: string) => {
    if (disabled || item.missing) return
    if (!api.referenceEditProjectAsset && !exactTrack && bin.library.some(asset => asset.id === item.id)) {
      void run(() => apply(project.revision, { type: 'appendAsset', assetId: item.id })); return
    }
    const kind = item.kind === 'audio' ? 'audio' : 'video'
    const target = (exactTrack ? seq.tracks.find(track => track.id === exactTrack) : undefined) ??
      (selectedTrack?.kind === kind && !selectedTrack.locked ? selectedTrack : seq.tracks.find(track => track.kind === kind && !track.locked))
    if (!target || target.kind !== kind || target.locked) {
      setNotice(kind === 'audio' ? t('Open Add track → Add audio track, then add this asset.', '打开「添加轨道 → 添加音轨」，再放置此素材。') : t('Choose or add an unlocked video track.', '请选择或新建未锁定的画面轨。')); return
    }
    edit(project.revision, { kind: 'place', assetId: item.id, trackId: target.id, startMs: at, mode }); projectMode(); setTrackId(target.id)
  }
  const splitItems = active.filter(item => item.clip && editCursor > item.start && editCursor < item.end)
  const split = () => { if (splitItems.length) patch(project.revision, splitItems.map(item => ({ clipId: item.id, splitAtMs: editCursor, newClipId: crypto.randomUUID() }))) }
  const erase = (ripple: boolean) => {
    if (range) edit(project.revision, { kind: 'rangeDelete', startMs: range.startMs, endMs: range.endMs, trackIds: [range.trackId], ripple })
    else if (active.length) {
      if (active.length === 1 && selected?.cue && !ripple) edit(project.revision, { kind: 'cue', trackId: selected.trackId, cueId: selected.id, cue: null })
      else if (active.some(item => item.cue)) setNotice(t('Use a track range to delete selected subtitle time.', '请选择轨道区间来删除这段字幕时间。'))
      else edit(project.revision, { kind: 'delete', ids: active.map(item => item.id), ripple })
    }
  }
  const [copied, setCopied] = useState(false)
  const copy = () => { clipboard.current = active.filter(item => item.clip).map(item => item.id); setCopied(Boolean(clipboard.current.length)) }
  const canPaste = copied && clipboard.current.every(id => seq.tracks.some(track => track.clips.some(clip => clip.id === id)))
  const paste = () => { if (canPaste) edit(project.revision, { kind: 'duplicate', ids: [...clipboard.current], startMs: editCursor }) }
  const history = (type: 'undo' | 'redo') => { if (!disabled) void run(() => apply(project.revision, { type })) }
  const hasSelection = active.length > 0
  const canCopy = active.some(item => item.clip)
  return <section className="ve-editor" ref={root} aria-label={t('Video editor', '视频剪辑工作区')}
    style={{ '--ve-timeline-height': `${actualTimelineHeight}px`, '--ve-bin-width': `${Math.min(binWidth, panelMax)}px`, '--ve-inspector-width': `${Math.min(inspectorWidth, panelMax)}px` } as CSSProperties}
    onCompositionStartCapture={() => { composing.current = true }} onCompositionEndCapture={() => { composing.current = false }}
    onKeyDown={event => {
      const target = event.target instanceof HTMLElement ? event.target : undefined
      if (event.defaultPrevented || composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || target?.closest('input, textarea, select, [contenteditable], video, audio')) return
      const control = event.ctrlKey || event.metaKey
      if (control && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey ? project.canRedo : project.canUndo) history(event.shiftKey ? 'redo' : 'undo') }
      else if (control && event.key.toLowerCase() === 'y') { event.preventDefault(); if (project.canRedo) history('redo') }

      else if (!control && event.key === ' ' && !target?.closest('button, summary')) { event.preventDefault(); monitor.current?.toggle() }
      else if (!control && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); monitor.current?.step(event.key === 'ArrowLeft' ? -1 : 1) }
      else if (event.key === 'Escape') {
        if (gesture || addCue) return
        const popup = root.current?.querySelector<HTMLButtonElement>('.ve-topbar [aria-expanded="true"]')
        const settings = root.current?.querySelector<HTMLDetailsElement>('.ve-settings[open]')
        if (popup) { popup.click(); popup.focus() }
        else if (settings) { settings.open = false; settings.querySelector('summary')?.focus() }
        else if (compact && inspectorDrawerOpen && hasSelection) { setInspectorDrawerOpen(false); propertiesButton.current?.focus() }
        else if (compact && binDrawerOpen) { setBinDrawerOpen(false); mediaButton.current?.focus() }
        else if (source) projectMode()
        else if (hasSelection || range) { setSelection([]); setRange(undefined) }
        else return
        event.preventDefault()
      } else {
        const action = timelineActionForKey(event.nativeEvent)
        if (action && !(action === 'copy' && window.getSelection()?.toString()) && runTimelineAction(action, {
          disabled: disabled || gesture, canSplit: splitItems.length > 0, canDelete: hasSelection || !!range, canCopy, canPaste,
          onSplit: split, onDelete: erase, onCopy: copy, onPaste: paste,
        })) event.preventDefault()
      }
    }}>
    <header className="ve-topbar">
      <button className="ve-back" type="button" disabled={pending} onClick={onBack}>
        <ArrowLeft size={16} aria-hidden="true" />{backToCanvas ? t('Back to canvas', '返回画板') : t('Back to source', '返回来源')}
      </button>
      {backToCanvas && onOpenDirectory && <button type="button" disabled={pending} onClick={() => { void onOpenDirectory() }}>{t('Project list', '工程列表')}</button>}
      <h2 tabIndex={-1} ref={heading} title={project.name}>{project.name}</h2>
      <ToolAgentButton work={{kind:'edit_project',id:project.id}} revision={()=>revisions.current} disabled={disabled}/>
      <output className="ve-save">{unknown ? t('Check required', '待核对') : pending ? t('Saving…', '正在保存…') : t('Saved', '已保存')}</output>
      <span className="ve-spacer" />
      <button type="button" disabled={disabled || !project.canUndo} onClick={() => history('undo')}>{t('Undo', '撤销')}</button>
      <button type="button" disabled={disabled || !project.canRedo} onClick={() => history('redo')}>{t('Redo', '重做')}</button>
      <WorkspaceSettings sequence={seq} language={language} disabled={disabled} apply={async settings => {
        let saved = false
        await run(async () => { await apply(project.revision, { type: 'timeline', edit: { kind: 'settings', settings } }); saved = true })
        return saved
      }} />
      <WorkspaceExport {...{ api, project, language, disabled }} onClassicChange={async ({ revision, change }) => {
        if (disabled || revision !== revisions.current) throw Error('edit_project_revision_conflict')
        if (change.kind === 'mute') await apply(revision, { type: 'timeline', edit: { kind: 'track', trackId: change.trackId, muted: change.muted } })
        else await apply(revision, { type: 'patch', edits: [{ clipId: change.clipId, outMs: change.outMs }] })
      }} />
    </header>
    <div className="ve-feedback">
      {unknown && <div className="video-editing-recovery"><output>{t('The edit outcome is unknown. New edits are paused.', '保存结果未知，已暂停新的修改。')}</output>
        <button type="button" disabled={pending} onClick={() => { setCheckMessage(''); void check().then(confirmed => { if (!confirmed) setCheckMessage(t('No confirmed result for the original operation yet.', '尚未读到原操作的确证。')) }).catch(error => setCheckMessage(message(error))) }}>{t('Check original operation', '核对原操作')}</button>
        {checkMessage && <output>{checkMessage}</output>}
      </div>}
      {(notice || playback?.error) && <div className="video-editing-recovery" role="alert">{notice || playback?.error}{notice && <button type="button" aria-label={t('Dismiss message', '关闭提示')} onClick={() => setNotice('')}>×</button>}</div>}
    </div>
    <div className="ve-upper" data-compact={compact} data-bin={mediaOpen} data-inspector={hasSelection && propertiesOpen}>
      <div className="ve-editor-panels">
        <button className="ve-panel-toggle" type="button" ref={mediaButton} aria-expanded={mediaOpen} onClick={() => {
          toggleMedia(value => !value); if (compact) setInspectorDrawerOpen(false)
        }}><PanelLeft size={15} aria-hidden="true" />{t('Media', '素材')}</button>
        {hasSelection && <button className="ve-panel-toggle" type="button" ref={propertiesButton} aria-expanded={propertiesOpen} onClick={() => {
          toggleProperties(value => !value); if (compact) setBinDrawerOpen(false)
        }}><PanelRight size={15} aria-hidden="true" />{t('Properties', '属性')}</button>}
      </div>
      <div className="ve-bin-column" hidden={!mediaOpen}>
        <WorkspaceAssetBin onDragAsset={setDragAsset} language={language} items={bin.items} library={bin.library} readThumbnail={readThumbnail} disabled={disabled} importing={importing}
          {...(source ? { activeId: source.id } : {})} onImport={importMedia} onPreview={localPreview}
          onPlace={item => place(item)}
          onLibraryOpen={() => { void run(() => bin.loadLibrary()) }}
          {...(bin.libraryHasMore ? { onMoreLibrary: () => { void run(() => bin.loadLibrary(true)) } } : {})}
          {...(referenceEditProjectAsset ? { onReference: (item: WorkspaceAsset) => { void run(() => asset(project.revision, request => referenceEditProjectAsset({ ...request, ...(item.selection ? { selection: item.selection } : { assetId: item.id }) }))) } } : {})}
          {...(removeEditProjectAsset ? { onRemove: (id: string) => { void run(() => asset(project.revision, request => removeEditProjectAsset({ ...request, assetId: id }))) } } : {})}
          {...(relinkEditProjectAsset ? { onRelink: (id: string) => { void run(() => asset(project.revision, request => relinkEditProjectAsset({ ...request, assetId: id }))) } } : {})}
          canvas={project.canvas && canvasReader ? <ConnectedEditProjectSources canvas={project.canvas} projectId={project.id} reader={canvasReader} language={language}
            disabled={disabled} append={source => apply(project.revision, { type: 'appendCanvasSource', ...source })} /> : undefined} />
      </div>
      {!compact && mediaOpen && <EditorPanelSeparator className="ve-bin-separator" label={t('Resize media panel', '调整素材宽度')}
        orientation="vertical" direction={1} value={Math.min(binWidth, panelMax)} min={214} max={panelMax} onChange={setBinWidth} />}
      <div className="ve-monitor-column">
        <SequenceMonitor ref={monitor} sequence={seq} sources={playback?.sources} language={language} projectLabel={project.name} originalStatus={playback === undefined ? 'reading' : playback.error ? 'unavailable' : undefined} editInProgress={gesture} onPositionChange={setCursor} source={source} onReturnToProject={projectMode}
          pictureEdit={!disabled && pictureTrack?.kind === 'video' && !pictureTrack.locked && !pictureTrack.hidden && pictureClip
            ? { clip: pictureClip, commit: transform => edit(project.revision, { kind: 'clip', clipId: pictureClip.id, transform }) } : undefined} />
      </div>
      {!compact && hasSelection && propertiesOpen && <EditorPanelSeparator className="ve-properties-separator" label={t('Resize properties panel', '调整属性宽度')}
        orientation="vertical" direction={-1} value={Math.min(inspectorWidth, panelMax)} min={214} max={panelMax} onChange={setInspectorWidth} />}
      {hasSelection && <div className="ve-property-column" hidden={!propertiesOpen}>
        {oneItem ? <WorkspaceInspector key={`${oneItem.id}:${project.revision}`} item={oneItem} title={name(oneItem)} sequence={seq} language={language} disabled={disabled} hasSound={hasSound} onEdit={value => edit(project.revision, value)} />
          : <section className="ve-inspector" aria-label={t('Selection properties', '选区属性')}>
            <h3>{t(`${active.length} items selected`, `已选 ${active.length} 项`)}</h3>
            {canCopy && <button type="button" disabled={disabled} onClick={copy}>{t('Copy clips', '复制片段')}</button>}
            {!active.some(item => item.cue) && <button type="button" disabled={disabled} onClick={() => erase(false)}>{t('Delete and leave gap', '删除并留空')}</button>}
          </section>}
      </div>}
    </div>
    <EditorPanelSeparator className="ve-timeline-separator" label={t('Resize timeline', '调整时间线高度')}
      orientation="horizontal" direction={-1} value={actualTimelineHeight} min={184} max={timelineMax} onChange={setTimelineHeight} />
    <WorkspaceTimeline dragAsset={dragAsset} readThumbnail={readThumbnail} sequence={seq} {...{ language, cursor, frame, selection, disabled, mode, name }} revision={project.revision} readWaveform={getEditProjectWaveform ? waveform : undefined}
      {...(trackId ? { selectedTrack: trackId } : {})} {...(range ? { range } : {})} onSeek={seek} onSelection={select} onMode={setMode}
      onGesture={setGesture} onRange={setRange} onEdit={edit} onPatch={patch}
      onDropAsset={(id, track, at) => { const item = [...bin.items, ...bin.library].find(item => item.id === id); if (item) place(item, at, track) }}
      onAddSubtitle={(id, trigger) => { subtitleOpener.current = trigger; setAddCue({ trackId: id, at: editCursor }) }}
      onSplit={split} canSplit={splitItems.length > 0} onDelete={erase} onCopy={copy} canCopy={active.some(item => item.clip)} onPaste={paste} canPaste={canPaste} />
    {addCue && <WorkspaceSubtitleDialog language={language} at={addCue.at} disabled={disabled} opener={subtitleOpener} close={() => setAddCue(undefined)} save={async cue => {
      const cueId = crypto.randomUUID()
      try { await apply(project.revision, { type: 'timeline', edit: { kind: 'cue', trackId: addCue.trackId, cueId, cue } }) }
      catch (reason) { throw new Error(localizedError(reason, language)) }
      select([cueId], addCue.trackId); setAddCue(undefined); toggleProperties(true)
    }} />}
  </section>
}
export function VideoEditingWorkspace({ api, language, assets, canvasReader, projectId, onOpen, onReturn, onBack, backToCanvas, onOpenDirectory }: EditorNavigation & Readonly<{
  api: EditProjectIpcApi
  language: Language
  assets: readonly AssetItem[]
  canvasReader?: EditProjectCanvasReader | undefined
  onReturn?: (() => void) | undefined
  projectId: string | undefined
  onOpen: (id: string) => void
}>) {
  return <div className="video-editing-workspace">
    <VideoEditingDirectory {...{ api, language, onOpen, onReturn }} active={!projectId} currentProjectId={projectId} />
    {projectId && <ProjectEditor key={projectId} {...{ api, id: projectId, language, assets, canvasReader, onBack, backToCanvas, onOpenDirectory }} />}
  </div>
}
