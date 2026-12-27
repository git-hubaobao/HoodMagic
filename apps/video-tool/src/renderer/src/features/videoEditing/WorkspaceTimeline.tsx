import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { EditSequence, EditSequenceClip, EditSequencePatch, EditSequenceTrack, EditTimelineIntent } from '@hoodmagic/video-core'
import { Captions, CaptionsOff, ChevronDown, Eye, EyeOff, Film, Lock, Magnet, Maximize, MousePointer2, Music, Plus, ScanLine, Scissors, Trash2, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import { ActionMenu } from '../../components/ActionMenu'
import { SelectMenu, type SelectMenuProps } from '../../components/SelectMenu'
import { runTimelineAction, timelineActions, type TimelineActionContext, type TimelineActionId } from './workspaceTimelineActions'
import { TimelineWaveform, useTimelineWaveforms, type ReadWaveform } from './TimelineWaveform'
import { EditingThumbnail, type ReadThumbnail } from './EditingThumbnail'
import { assetDragType, clipEnd, editBoundaryAtCursor, formatTime, frameAt, framePresentationTime, frameTime, sequenceEnd, snapTime } from './workspaceTimelineModel'
import './workspace-timeline.css'

export type TimelineItem = { id: string; trackId: string; start: number; end: number; clip?: EditSequenceClip; cue?: NonNullable<EditSequenceTrack['cues']>[number] }
export type TimelineRange = { trackId: string; startMs: number; endMs: number }
export type PlaceMode = 'move' | 'insert' | 'overwrite'
export const trackItems = (track: EditSequenceTrack): TimelineItem[] => [
  ...track.clips.map(clip => ({ id: clip.id, trackId: track.id, start: clip.startMs, end: clipEnd(clip), clip })),
  ...(track.cues ?? []).map(cue => ({ id: cue.id, trackId: track.id, start: cue.startMs, end: cue.endMs, cue })),
]

type Props = Readonly<{
  readThumbnail?: ReadThumbnail | undefined; sequence: EditSequence; language: 'en' | 'zh'; cursor: number; frame: number; revision: number; disabled: boolean; selection: readonly string[];
  dragAsset?: import('./WorkspaceAssetBin').WorkspaceAsset | undefined
  selectedTrack?: string; range?: TimelineRange; mode: PlaceMode; onSeek(ms: number): void; onSelection(ids: readonly string[], trackId?: string): void;
  onRange(range: TimelineRange | undefined): void; onMode(mode: PlaceMode): void; onGesture(active: boolean): void; onPatch(revision: number, edits: readonly EditSequencePatch[]): void;
  onEdit(revision: number, edit: EditTimelineIntent): void; onDropAsset(id: string, trackId: string, ms: number): void;
  onAddSubtitle?: (trackId: string, trigger: HTMLElement) => void;
  readWaveform?: ReadWaveform | undefined; name(item: TimelineItem): string; onSplit(): void; onDelete(ripple: boolean): void; onCopy(): void; onPaste(): void; canSplit: boolean; canCopy: boolean; canPaste: boolean
}>
type Side = 'move' | 'in' | 'out' | 'scrub' | 'range'
type Gesture = { pointer: number; side: Side; item?: TimelineItem; trackId?: string; ids: string[]; x: number; origin: number; offset: number; value: number; revision: number; moved: boolean; targetTrack?: string }
const trackRowHeight = 54
const rulerHeight = 34
const trackKinds = ['video', 'audio', 'subtitle'] as const
const placementModes = ['move', 'insert', 'overwrite'] as const
const rulerIntervals = [100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000]
function TimelineButton({ label, title = label, icon, pressed, disabled, onClick }: {
  label: string; title?: string; icon: ReactNode; pressed?: boolean | undefined; disabled?: boolean | undefined; onClick(event: ReactMouseEvent<HTMLButtonElement>): void
}) {
  return <button type="button" className="ghost-button ve-compact-action ve-time-button" aria-label={label} title={title} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
    <span className="selection-label ve-time-button-icon" aria-hidden="true">{icon}</span>
  </button>
}

function TimelineSelect(props: Pick<SelectMenuProps, 'ariaLabel' | 'value' | 'options' | 'leadingIcon' | 'onChange'>) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  return <div ref={anchor}>
    <SelectMenu {...props} className="ve-time-select" appearance="text" menuSize="compact" open={open} onOpenChange={setOpen}
      onChange={value => {
        setOpen(false)
        anchor.current?.querySelector('button')?.focus({ preventScroll: true })
        props.onChange(value)
      }} />
  </div>
}

export function WorkspaceTimeline(props: Props) {
  const { sequence, language, cursor, frame, revision, disabled, selection, selectedTrack, range, mode } = props
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [zoom, setZoom] = useState(1)
  const [snap, setSnap] = useState(true)
  const [rangeTool, setRangeTool] = useState(false)
  const [width, setWidth] = useState(600)
  const [draft, setDraft] = useState<Gesture>()
  const [dropping, setDropping] = useState<{ trackId: string; at: number; blocked?: string }>()
  const current = useRef<Gesture>(undefined)
  const scroll = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLDivElement>(null)
  const scrollAnchor = useRef<{ time: number; offset: number }>(undefined)
  const callbacks = useRef(props); callbacks.current = props
  const total = sequenceEnd(sequence)
  const editCursor = editBoundaryAtCursor(cursor, total, frame)
  const span = Math.max(10000, total + 1500)
  const fit = width / span
  const scale = fit * zoom
  const maxZoom = Math.max(1, 18 / (frame * fit))
  const canvasWidth = Math.max(width, Math.ceil(span * scale))
  // The kernel composites picture tracks lowest first. Show those layers top first
  // without changing persisted order; audio and subtitle tracks keep their order.
  const pictures = sequence.tracks.filter(track => track.kind === 'video')
  const rows = [...pictures].reverse().concat(sequence.tracks.filter(track => track.kind !== 'video'))
  const primaryPicture = pictures[0]
  const items = sequence.tracks.flatMap(trackItems)
  const actionContext: TimelineActionContext = { ...props, disabled: disabled || Boolean(draft && draft.side !== 'scrub'),
    canDelete: Boolean(range || items.some(item => selection.includes(item.id))) }
  const actionItems = (ids: readonly TimelineActionId[]) => ids.map(id => {
    const action = timelineActions[id]
    const description = id === 'rippleDelete' ? t('close the gap', '后段前移') : undefined
    return { id, label: `${action.label[language]}${description ? ` (${description})` : ''} · ${action.shortcut.label}`,
      disabled: !action.enabled(actionContext), onSelect: () => runTimelineAction(id, actionContext) }
  })
  const actionButton = (id: TimelineActionId, icon: ReactNode) => {
    const action = timelineActions[id]
    return <TimelineButton label={action.label[language]} title={`${action.label[language]} · ${action.shortcut.label}`}
      disabled={!action.enabled(actionContext)} icon={icon} onClick={() => runTimelineAction(id, actionContext)} />
  }
  const interval = 64 / scale < frame * 2 ? frame : rulerIntervals.find(value => value * scale >= 64) ?? 3600000
  const count = Math.floor(canvasWidth / (scale * interval)) + 1
  const [visible, setVisible] = useState(0)
  const [vertical, setVertical] = useState({ top: 0, height: 240 })
  const visibleTracks = new Set(rows.slice(Math.max(0, Math.floor((vertical.top - rulerHeight) / trackRowHeight)), Math.ceil((vertical.top + vertical.height) / trackRowHeight) + 1).map(track => track.id))
  const waveform = useTimelineWaveforms(revision, props.readWaveform ? items.filter(item => item.clip && visibleTracks.has(item.trackId) && item.end * scale >= visible && item.start * scale <= visible + width).map(item => item.id) : [], props.readWaveform)
  const firstTick = Math.max(0, Math.floor(visible / (scale * interval)) - 1)
  const ticks = Array.from({ length: Math.min(count - firstTick, Math.ceil(width / (scale * interval)) + 4) > 0 ? Math.min(count - firstTick, Math.ceil(width / (scale * interval)) + 4) : 0 }, (_, index) => (index + firstTick) * interval)
  const target = (x: number) => Math.max(0, (x - (ruler.current?.getBoundingClientRect().left ?? 0)) / scale)
  const quantize = (value: number, ids: readonly string[], alt = false, traceTrack?: string) => snapTime(Math.max(0, value),
    snap && !alt ? [editCursor, ...items.filter(item => !ids.includes(item.id) && (!traceTrack || item.trackId === traceTrack)).flatMap(item => [item.start, item.end])] : [], 8 / scale, frame)
  const cancel = () => {
    const active = current.current
    if (!active) return
    current.current = undefined; setDraft(undefined)
    if (active.side !== 'scrub') callbacks.current.onGesture(false)
    if (grid.current?.hasPointerCapture?.(active.pointer)) grid.current.releasePointerCapture(active.pointer)
  }
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      const left = element.querySelector('.ve-time-ruler-head')?.getBoundingClientRect().width ?? 148
      setWidth(Math.max(100, element.clientWidth - left)); setVertical({ top: element.scrollTop, height: element.clientHeight })
    })
    observer.observe(element)
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && current.current) { event.preventDefault(); event.stopPropagation(); cancel() } }
    const endDrop = () => setDropping(undefined)
    window.addEventListener('keydown', key, true); window.addEventListener('blur', cancel); window.addEventListener('dragend', endDrop)
    return () => {
      observer.disconnect(); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', cancel)
      window.removeEventListener('dragend', endDrop)
    }
  }, [])
  useEffect(() => { cancel(); setDropping(undefined) }, [revision, disabled])
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current
    if (anchor && scroll.current) { scroll.current.scrollLeft = anchor.time * scale - anchor.offset; setVisible(scroll.current.scrollLeft) }
    scrollAnchor.current = undefined
  }, [scale])
  const zoomTo = (value: number, point?: number) => {
    const zoomValue = Math.max(1, Math.min(maxZoom, value))
    if (zoomValue === zoom || !scroll.current || !ruler.current) return
    const offset = Math.max(0, Math.min(width, (point === undefined ? cursor * scale : point - ruler.current.getBoundingClientRect().left) - scroll.current.scrollLeft))
    scrollAnchor.current = { time: point === undefined ? cursor : (offset + scroll.current.scrollLeft) / scale, offset }; setZoom(zoomValue)
  }
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault(); zoomTo(zoom * Math.exp(-event.deltaY / 460), event.clientX)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  })
  const seek = (raw: number) => props.onSeek(Math.min(total, framePresentationTime(frameAt(raw, frame), frame)))
  const start = (event: ReactPointerEvent, side: Side, item?: TimelineItem, track?: EditSequenceTrack) => {
    if (event.button !== 0 || current.current || (side !== 'scrub' && disabled)) return
    const multi = event.ctrlKey || event.metaKey
    let ids: string[] = []
    if (item) {
      const has = selection.includes(item.id)
      ids = multi ? has ? selection.filter(id => id !== item.id) : [...selection, item.id] : has ? [...selection] : [item.id]
      props.onSelection(ids, item.trackId); props.onRange(undefined)
      if (!ids.includes(item.id) || track?.locked) return
    } else if (track) { props.onSelection([], track.id); props.onRange(undefined) }
    if (side === 'scrub' || side === 'range') seek(target(event.clientX))
    if (side === 'range' && track?.locked) return
    const raw = target(event.clientX)
    const origin = item ? side === 'out' ? item.end : item.start : quantize(raw, [], event.altKey, track?.id)
    const gesture: Gesture = { pointer: event.pointerId, x: event.clientX, origin, value: origin, side, ids, revision, moved: false, offset: raw - origin,
      ...(item ? { item } : {}), ...(track ? { trackId: track.id } : {}) }
    current.current = gesture; setDraft(gesture); grid.current?.setPointerCapture?.(event.pointerId)
    if (side !== 'scrub') props.onGesture(true)
    event.preventDefault()
  }
  const update = (event: ReactPointerEvent) => {
    const gesture = current.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    if (gesture.side === 'scrub') { seek(target(event.clientX)); return }
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-lane]')?.dataset.lane
    const trackId = gesture.side === 'move' ? hit ?? gesture.trackId : gesture.trackId
    let value = quantize(target(event.clientX) - (gesture.side === 'range' ? 0 : gesture.offset), gesture.ids, event.altKey, trackId)
    if (gesture.side === 'move' && !event.altKey && snap && gesture.item) {
      const length = gesture.item.end - gesture.item.start
      const raw = target(event.clientX) - gesture.offset
      const edges = [editCursor, ...items.filter(item => !gesture.ids.includes(item.id) && item.trackId === trackId).flatMap(item => [item.start, item.end])]
      const end = edges.sort((a, b) => Math.abs(a - raw - length) - Math.abs(b - raw - length))[0]
      if (end !== undefined && Math.abs(end - raw - length) <= 8 / scale && Math.abs(value - raw) > Math.abs(end - raw - length)) value = Math.max(0, end - length)
    }
    const next = { ...gesture, value, moved: gesture.moved || Math.abs(event.clientX - gesture.x) >= 3 || trackId !== gesture.trackId,
      ...(trackId ? { targetTrack: trackId } : {}) }
    current.current = next; setDraft(next)
  }
  const complete = (event: ReactPointerEvent) => {
    const gesture = current.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    cancel()
    if (!gesture.moved || gesture.revision !== revision || disabled) return
    const { item, side, value, origin, targetTrack, ids } = gesture
    if (side === 'range' && gesture.trackId && value !== origin) {
      props.onRange({ trackId: gesture.trackId, startMs: Math.min(value, origin), endMs: Math.max(value, origin) }); return
    }
    if (!item) return
    if (side === 'move') {
      if (item.cue) {
        if (ids.length !== 1 || (targetTrack && targetTrack !== item.trackId)) return
        const { id, ...cue } = item.cue
        if (value !== origin) props.onEdit(revision, { kind: 'cue', trackId: item.trackId, cueId: id, cue: { ...cue, startMs: value, endMs: value + item.end - item.start } })
        return
      }
      if (value !== origin || (targetTrack && targetTrack !== item.trackId)) props.onEdit(revision, { kind: 'move', ids, deltaMs: value - origin,
        ...(targetTrack && targetTrack !== item.trackId ? { trackId: targetTrack } : {}) })
    } else if (value !== origin) trim(item, side as 'in' | 'out', value)
  }
  const trim = (item: TimelineItem, side: 'in' | 'out', value: number) => {
    if (item.clip) {
      const clip = item.clip
      if (side === 'in') {
        // Moving the left edge preserves the timeline position of the untouched right edge.
        const startMs = Math.min(item.end - 1, Math.max(0, item.start - clip.inMs, value))
        if (startMs !== item.start) props.onPatch(revision, [{ clipId: clip.id, startMs, inMs: clip.inMs + startMs - item.start }])
      } else {
        const outMs = Math.min(clip.source.durationMs, Math.max(clip.inMs + 1, clip.outMs + value - item.end))
        if (outMs !== clip.outMs) props.onPatch(revision, [{ clipId: clip.id, outMs }])
      }
    } else if (item.cue) {
      const { id, ...cue } = item.cue
      props.onEdit(revision, { kind: 'cue', trackId: item.trackId, cueId: id, cue: { ...cue, ...(side === 'in' ? { startMs: Math.min(cue.endMs - 1, value) } : { endMs: Math.max(cue.startMs + 1, value) }) } })
    }
  }
  const trackLabel = (track: EditSequenceTrack) => `${track.kind === 'video' ? t('Video', '画面') : track.kind === 'audio' ? t('Audio', '音频') : t('Subtitles', '字幕')} ${sequence.tracks.filter(other => other.kind === track.kind).indexOf(track) + 1}`
  const projectTrack = (track: EditSequenceTrack, edit: { locked?: boolean; hidden?: boolean; muted?: boolean; index?: number }) => props.onEdit(revision, { kind: 'track', trackId: track.id, ...edit })
  const createTrack = (trackKind: EditSequenceTrack['kind']) => props.onEdit(revision, { kind: 'track', trackId: crypto.randomUUID(), trackKind })
  const moveDestination = draft?.moved && draft.side === 'move' && draft.targetTrack !== draft.trackId
    ? sequence.tracks.find(track => track.id === draft.targetTrack) : undefined
  const moveSource = moveDestination && sequence.tracks.find(track => track.id === draft?.trackId)
  const moveBlocked = moveDestination?.locked ? t('Target track is locked', '目标轨道已锁定')
    : moveDestination && (moveDestination.kind !== moveSource?.kind || moveDestination.kind === 'subtitle')
      ? t('Cannot move this selection to that track', '无法将选区移动到该轨道') : undefined
  const media = props.dragAsset
  const length = media?.kind === 'image' ? Math.min(media.durationMs ?? 3000, 3000) : media?.durationMs
  const affected = (track: EditSequenceTrack, at: number) => {
    if (mode === 'insert') return sequence.tracks.flatMap(row => trackItems(row).filter(item => item.end > at))
    return trackItems(track).filter(item => item.end > at && item.start < at + (length ?? 0))
  }
  const dropBlock = (track: EditSequenceTrack, at: number) => disabled ? t('An edit is pending', '正在处理剪辑')
    : track.locked ? t('Target track is locked', '目标轨道已锁定')
    : track.kind === 'subtitle' ? t('Drop media on a picture or audio track', '请将素材拖放到画面轨或音轨')
    : media && track.kind !== (media.kind === 'audio' ? 'audio' : 'video') ? t('Incompatible track', '素材与轨道类型不匹配')
    : mode === 'move' && affected(track, at).length ? t('Gap too short', '空隙不足')
    : mode === 'insert' && sequence.tracks.some(row => row.locked && trackItems(row).some(item => item.end > at)) ? t('Insert would move locked material', '插入会移动锁定轨道的内容')
    : undefined
  const dropTrack = sequence.tracks.find(track => track.id === dropping?.trackId)
  const affectedCount = dropTrack && dropping ? affected(dropTrack, dropping.at).length : 0
  const impact = mode === 'insert' ? t('Shift or split', '后移或拆分') + ' ' + affectedCount
    : mode === 'overwrite' && length ? t('Replace within', '覆盖范围内') + ' ' + affectedCount + t(' clips', ' 段')
    : t('No ripple', '其他片段不移动')
  const projectedGeometry = (item: TimelineItem) => {
    let { start, end } = item
    if (!draft?.moved || !draft.ids.includes(item.id)) return { start, end }
    if (draft.side === 'move' && !moveDestination) { start += draft.value - draft.origin; end += draft.value - draft.origin }
    if (draft.side === 'in' && item.id === draft.item?.id) start = Math.max(0, item.clip ? item.start - item.clip.inMs : 0, Math.min(draft.value, end - 1))
    if (draft.side === 'out' && item.id === draft.item?.id) end = Math.max(start + 1, Math.min(draft.value, item.clip ? item.end + item.clip.source.durationMs - item.clip.outMs : Infinity))
    return { start, end }
  }
  const modes = { move: t('In gap', '放入空隙'), insert: t('Insert', '插入'), overwrite: t('Overwrite', '覆盖') }
  const kinds = { video: t('Add video track', '添加画面轨'), audio: t('Add audio track', '添加音轨'), subtitle: t('Add subtitle track', '添加字幕轨') }
  return <section className="ve-timeline ve-timeline-surface" data-range-tool={rangeTool} aria-label={t('Timeline', '时间线')} style={{ '--ve-time-row-height': `${trackRowHeight}px`, '--ve-time-ruler-height': `${rulerHeight}px` } as CSSProperties}>
    <div className="ve-time-tools">
      <div className="ve-time-group" role="group" aria-label={t('Timeline tools', '时间线工具')}>
        <TimelineSelect ariaLabel={t('Timeline tool', '时间线工具')}
          value={rangeTool ? 'range' : 'select'} leadingIcon={rangeTool ? <ScanLine /> : <MousePointer2 />}
          options={[{ value: 'select', label: t('Select', '选择') }, { value: 'range', label: t('Range tool', '区间选择') }]}
          onChange={value => { cancel(); setRangeTool(value === 'range') }} />
      </div>
      <div className="ve-time-group" role="group" aria-label={t('Edit selection', '编辑选区')}>
        {actionButton('split', <Scissors />)}
        <div className="ve-time-split-button">
          {actionButton('delete', <Trash2 />)}
          <ActionMenu iconOnly className="ve-time-delete-menu" icon={<ChevronDown />} label={t('Delete options', '删除选项')}
            disabled={!timelineActions.delete.enabled(actionContext)} items={actionItems(['delete', 'rippleDelete'])} />
        </div>
        <ActionMenu iconOnly label={t('More editing actions', '更多编辑操作')} items={actionItems(['copy', 'paste'])} />
      </div>
      <div className="ve-time-group" role="group" aria-label={t('Placement and snapping', '放置与吸附')}>
        <TimelineSelect ariaLabel={t('Placement mode', '放置模式')}
          value={mode} options={placementModes.map(value => ({ value, label: modes[value] }))} onChange={value => props.onMode(value as PlaceMode)} />
        <TimelineButton label={t('Snap', '吸附')} pressed={snap} icon={<Magnet />} title={t('Snap (hold Alt to temporarily disable)', '吸附（按住 Alt 临时关闭）')}
          onClick={() => setSnap(value => !value)} />
      </div>
      <div className="ve-time-group ve-time-view" role="group" aria-label={t('Timeline view', '时间线视图')}>
        <TimelineButton label={t('Zoom out', '缩小时间线')} icon={<ZoomOut />} disabled={zoom <= 1} onClick={() => zoomTo(zoom / 1.6)} />
        <TimelineButton label={t('Fit timeline', '适配全片')} icon={<Maximize />} onClick={() => {
          scrollAnchor.current = undefined; setZoom(1)
          if (scroll.current) scroll.current.scrollLeft = 0
          setVisible(0)
        }} />
        <TimelineButton label={t('Zoom in', '放大时间线')} icon={<ZoomIn />} disabled={zoom >= maxZoom} onClick={() => zoomTo(zoom * 1.6)} />
      </div>
    </div>
    <div className="ve-time-scroll" ref={scroll} onScroll={event => { const element = event.currentTarget; setVisible(element.scrollLeft); setVertical({ top: element.scrollTop, height: element.clientHeight }) }}>
      <div className="ve-time-grid" ref={grid} style={{ width: `calc(var(--ve-track-head) + ${canvasWidth}px)` }} onPointerMove={update} onPointerUp={complete}
        onPointerCancel={cancel} onLostPointerCapture={cancel}>
        <div className="ve-ruler-row"><div className="ve-track-head ve-time-ruler-head">
          <ActionMenu iconOnly icon={<Plus />} label={t('Add track', '添加轨道')} disabled={disabled}
            items={trackKinds.map(kind => ({ id: kind, label: kinds[kind], onSelect: () => createTrack(kind) }))} />
          <output aria-label={t('Timeline position', '时间线位置')}>{formatTime(cursor)}</output>
        </div>
          <div className="ve-ruler" ref={ruler} tabIndex={0} role="slider" aria-label={t('Timeline playhead', '播放头')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={cursor} aria-valuetext={formatTime(cursor)}
            style={{ '--ve-ruler-cursor': `${cursor * scale}px` } as CSSProperties}
            onPointerDown={event => { if (event.button === 0) event.currentTarget.focus({ preventScroll: true }); start(event, 'scrub') }}
            onKeyDown={event => { if (!event.nativeEvent.isComposing && event.keyCode !== 229 && (event.key === 'Home' || event.key === 'End')) { event.preventDefault(); seek(event.key === 'Home' ? 0 : total) } }}>
            {ticks.map(tick => <span key={tick} style={{ left: tick * scale }}>{formatTime(tick)}</span>)}
          </div>
        </div>
        <div className="ve-track-body">
          {rows.map(track => {
            const label = trackLabel(track)
            const Icon = track.kind === 'video' ? Film : track.kind === 'audio' ? Music : Captions
            const peers = rows.filter(other => other.kind === track.kind)
            const peerIndex = peers.indexOf(track)
            const orderActions = ([-1, 1] as const).flatMap(direction => {
              const neighbor = peers[peerIndex + direction]
              if (!neighbor) return []
              return [{ id: String(direction), label: direction < 0 ? t('Move track up', '上移轨道') : t('Move track down', '下移轨道'),
                onSelect: () => projectTrack(track, { index: sequence.tracks.indexOf(neighbor) }) }]
            })
            return <div key={track.id} className="ve-track-row" data-kind={track.kind}>
              <div className="ve-track-head ve-time-lane-head" data-active={selectedTrack === track.id}>
                <button type="button" className="ve-time-track-select" aria-pressed={selectedTrack === track.id}
                  onClick={() => { props.onSelection([], track.id); props.onRange(undefined) }}><Icon /><span>{label}</span></button>
                <div className="ve-time-track-actions">
                  <TimelineButton label={`${t('Lock', '锁定')} ${label}`} pressed={Boolean(track.locked)} disabled={disabled}
                    icon={track.locked ? <Lock /> : <Unlock />} onClick={() => projectTrack(track, { locked: !track.locked })} />
                  {track.kind !== 'audio' && <TimelineButton label={`${t('Hide', '隐藏')} ${label}`} pressed={Boolean(track.hidden)} disabled={disabled || track.locked}
                    icon={track.hidden ? track.kind === 'subtitle' ? <CaptionsOff /> : <EyeOff /> : <Eye />}
                    onClick={() => projectTrack(track, { hidden: !track.hidden })} />}
                  {track.kind !== 'subtitle' && <TimelineButton label={`${t('Mute', '静音')} ${label}`} pressed={Boolean(track.muted)} disabled={disabled || track.locked}
                    icon={track.muted ? <VolumeX /> : <Volume2 />} onClick={() => projectTrack(track, { muted: !track.muted })} />}
                  {track.kind === 'subtitle' && props.onAddSubtitle && !track.locked && <TimelineButton label={t('Add subtitle', '添加字幕')} disabled={disabled}
                    icon={<Plus />} onClick={event => props.onAddSubtitle?.(track.id, event.currentTarget)} />}
                  {orderActions.length > 0 && <ActionMenu iconOnly label={`${label} ${t('track actions', '轨道操作')}`} disabled={disabled || Boolean(track.locked)} items={orderActions} />}
                </div>
              </div>
              <div className="ve-lane" data-lane={track.id} data-locked={Boolean(track.locked)}
                data-invalid-target={Boolean((moveDestination?.id === track.id && moveBlocked) || (dropping?.trackId === track.id && dropping.blocked))} onPointerDown={event => start(event, rangeTool || event.shiftKey ? 'range' : 'scrub', undefined, track)}
                onDragOver={event => {
                  if (!event.dataTransfer.types.includes(assetDragType)) return
                  event.preventDefault()
                  const at = quantize(target(event.clientX), [], event.altKey, track.id)
                  const blocked = dropBlock(track, at)
                  event.dataTransfer.dropEffect = blocked ? 'none' : 'copy'
                  setDropping({ trackId: track.id, at, ...(blocked ? { blocked } : {}) })
                }}
                onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(undefined) }}
                onDrop={event => { const id = event.dataTransfer.getData(assetDragType); if (!id) return; event.preventDefault(); setDropping(undefined); const at = quantize(target(event.clientX), [], event.altKey, track.id); if (!dropBlock(track, at)) props.onDropAsset(id, track.id, at) }}>
                {track === primaryPicture && !track.locked && !track.clips.length && !rangeTool && dropping?.trackId !== track.id &&
                  <span className="ve-time-empty-picture" style={{ left: visible + 12 }}>{t('Drag media here to start editing', '把素材拖到这里开始剪辑')}</span>}
                {trackItems(track).map(item => {
                  const geometry = projectedGeometry(item)
                  const peaks = item.clip ? waveform(item.id) : undefined
                  const visibleStart = Math.max(item.start, visible / scale), visibleEnd = Math.min(item.end, (visible + width) / scale)
                  const thumbCount = Math.max(1, Math.min(4, Math.floor((visibleEnd - visibleStart) * scale / 68)))
                  const thumbs = props.readThumbnail && track.kind === 'video' && item.clip && visibleTracks.has(track.id) && visibleEnd > visibleStart
                    ? Array.from({ length: thumbCount }, (_, i) => Math.min(item.clip!.outMs - 1, Math.max(item.clip!.inMs,
                      Math.floor((item.clip!.inMs + visibleStart - item.start + (visibleEnd - visibleStart) * (i + .5) / thumbCount) / 250) * 250))) : undefined
                  return <div key={item.id} className="ve-clip" data-clip-id={item.id} data-active={selection.includes(item.id)} data-gesture={draft?.moved && draft.ids.includes(item.id)}
                    style={{ left: geometry.start * scale, width: Math.max(3, (geometry.end - geometry.start) * scale) }}>
                    {thumbs && <span className="ve-filmstrip-window" aria-hidden="true" style={{ left: (visibleStart - item.start) * scale, width: (visibleEnd - visibleStart) * scale }}>
                      <EditingThumbnail className="ve-filmstrip" read={props.readThumbnail} clipId={item.id} timesMs={thumbs} />
                    </span>}
                    {peaks && item.clip && <TimelineWaveform peaks={peaks} clip={item.clip} pixels={(geometry.end - geometry.start) * scale} />}
                    <button type="button" className="ve-clip-body" aria-pressed={selection.includes(item.id)} title={props.name(item)}
                      onPointerDown={event => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); rangeTool || event.shiftKey ? start(event, 'range', undefined, track) : start(event, 'move', item, track) }}
                      onClick={event => { if (!event.detail) props.onSelection(event.ctrlKey || event.metaKey ? selection.includes(item.id) ? selection.filter(id => id !== item.id) : [...selection, item.id] : [item.id], track.id) }}>{props.name(item)}</button>
                    {(['in', 'out'] as const).map(side => <div key={side} className="ve-trim" data-trim={side} role="slider" tabIndex={disabled || track.locked || rangeTool ? -1 : 0}
                      aria-label={`${props.name(item)}: ${side === 'in' ? t('Trim start', '修剪起点') : t('Trim end', '修剪终点')}`} aria-valuemin={0}
                      aria-valuemax={Math.max(span, item.end)} aria-valuenow={side === 'in' ? item.clip?.inMs ?? item.start : item.clip?.outMs ?? item.end}
                      onPointerDown={event => { event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); event.shiftKey ? start(event, 'range', undefined, track) : start(event, side, item, track) }}
                      onKeyDown={event => { if (disabled || track.locked || rangeTool || event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return; event.preventDefault(); event.stopPropagation(); trim(item, side, frameTime(frameAt(side === 'in' ? item.start : item.end, frame) + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 3 : 1), frame)) }} />)}
                  </div>
                })}
                {draft?.moved && draft.side === 'move' && draft.targetTrack === track.id && draft.item?.trackId !== track.id && draft.item && <span className="ve-drop-preview" style={{ left: draft.value * scale, width: (draft.item.end - draft.item.start) * scale }} />}
                {dropping?.trackId === track.id && <span className="ve-drop-preview" style={{ left: dropping.at * scale, width: Math.max(3, (length ?? 0) * scale) }} />}
                {(range?.trackId === track.id || (draft?.trackId === track.id && draft.side === 'range')) && (() => {
                  const a = draft?.trackId === track.id && draft.side === 'range' ? draft.origin : range!.startMs
                  const b = draft?.trackId === track.id && draft.side === 'range' ? draft.value : range!.endMs
                  return <span className="ve-range" style={{ left: Math.min(a, b) * scale, width: Math.abs(a - b) * scale }} />
                })()}
              </div>
            </div>
          })}
          <span className="ve-playhead" style={{ left: `calc(var(--ve-track-head) + ${cursor * scale}px)` }} />
        </div>
      </div>
    </div>
    <footer className="ve-timeline-status">{dropping ? dropping.blocked ?? `${t('Place', '放置')} · ${modes[mode]} · ${formatTime(dropping.at)}${length ? " – " + formatTime(dropping.at + length) : ""} · ${impact}`
      : moveDestination && draft ? `${trackLabel(moveDestination)} · ${moveBlocked ?? formatTime(draft.value)}` : range ? `${formatTime(range.startMs)} – ${formatTime(range.endMs)}` : t('Shift + drag on a track to mark a range; Alt temporarily disables snapping.', '在轨道上按 Shift 拖动选择区间；Alt 临时关闭吸附。')}</footer>
  </section>
}
