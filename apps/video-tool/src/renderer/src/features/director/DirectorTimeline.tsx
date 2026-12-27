import { ActionMenu } from '../../components/ActionMenu'
import { FormSelect } from '../../components/FormSelect'
import { useRef, useState } from 'react'
import { ChevronDown, ChevronUp, DiamondPlus, Pause, Play, SkipBack, SkipForward, Trash2 } from 'lucide-react'
import type { DirectorSceneContent } from '../../../../shared/workbench/director'
import { resizeDirectorTimeline } from '../../../../shared/workbench/directorDefaults'
import { requireDirectorRecordedPose, recordDirectorCameraPose } from '../../../../shared/workbench/directorInteraction'
import { applyDirectorMotionPreset, type DirectorMotionPreset } from '../../../../shared/workbench/directorMath'
import { DirectorNumberField } from './DirectorFields'
import { deleteDirectorKeyframe, directorActiveCamera, directorActiveShot, moveDirectorKeyframe, upsertDirectorKeyframe, addDirectorCamera } from './directorEditorActions'
import { directorText, type DirectorLanguage } from './directorUi'

export function DirectorTimeline({ content, frame, playing, disabled, language, edit, act, onSeek, onPlay, onRecord, keyPreviews = {} }: Readonly<{
  content: DirectorSceneContent; frame: number; playing: boolean; disabled: boolean; language: DirectorLanguage
  edit(update: (scene: DirectorSceneContent) => DirectorSceneContent): void; act(action: () => void): boolean
  onSeek(frame: number): void; onPlay(playing: boolean): void
  onRecord?(): void; keyPreviews?: Readonly<Record<number, string>>
}>) {
  const t = directorText(language), camera = directorActiveCamera(content), shot = directorActiveShot(content), last = content.timeline.frameCount - 1
  const track = useRef<HTMLDivElement>(null), drag = useRef<{ cameraId: string; from: number; to: number } | undefined>(undefined)
  const [moving, setMoving] = useState<{ from: number; to: number }>()
  const [compact,setCompact] = useState(false)
  const suppressClick = useRef(false)
  const [preset, setPreset] = useState<DirectorMotionPreset>(), [amplitude, setAmplitude] = useState(1), [direction, setDirection] = useState<1 | -1>(1)
  const percent = (frame: number) => last > 0 ? frame / last * 100 : 0
  const ticks = [...new Set(Array.from({ length: 5 }, (_, index) => Math.round(index * last / 4)))]
  const move = (from: number, to: number, cameraId = camera.id) => act(() => { requireDirectorRecordedPose(content); edit((scene) => moveDirectorKeyframe(scene, cameraId, from, to)); onSeek(to) })
  return <section className="director-timeline" data-compact={compact} aria-label={t('运镜时间轴', 'Camera timeline')}>
    <div className="director-timeline-toolbar">
      <div className="director-inline-actions"><button type="button" aria-expanded={!compact} aria-label={compact?t('展开时间线','Expand timeline'):t('收起时间线','Collapse timeline')} onClick={()=>setCompact(!compact)}>{compact?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</button><button type="button" aria-label={t('镜头起点', 'Shot start')} disabled={disabled} onClick={() => act(() => onSeek(shot.firstFrame))}><SkipBack size={15} /></button><button type="button" aria-label={playing ? t('暂停预览', 'Pause preview') : t('播放预览', 'Play preview')} aria-pressed={playing} disabled={disabled} onClick={() => act(() => onPlay(!playing))}>{playing ? <Pause size={17} /> : <Play size={17} />}</button><button type="button" aria-label={t('镜头终点', 'Shot end')} disabled={disabled} onClick={() => act(() => onSeek(shot.lastFrame))}><SkipForward size={15} /></button><output className="director-timecode">{(frame / content.timeline.fps).toFixed(2)} s<small>/ {(last / content.timeline.fps).toFixed(2)} s</small></output></div>
      <div className="director-inline-actions"><button type="button" disabled={disabled} className={content.pendingCameraPose ? 'primary-button' : ''} onClick={() => onRecord ? onRecord() : act(() => edit((scene) => recordDirectorCameraPose(scene, frame)))}><DiamondPlus size={14} />{t('记录机位', 'Record camera pose')}</button><button type="button" aria-label={t('删除当前关键帧', 'Delete current keyframe')} disabled={disabled || camera.keyframes.length < 2 || !camera.keyframes.some((key) => key.frame === frame)} onClick={() => act(() => edit((scene) => deleteDirectorKeyframe(scene, camera.id, frame)))}><Trash2 size={14} /></button>
        <ActionMenu label={t('运镜预设', 'Camera motion preset')} items={(['fixed', 'push', 'pull', 'track', 'rise', 'orbit'] as const).map((preset, index) => ({
          id: preset,
          label: [t('固定机位', 'Static camera'), t('缓慢推进', 'Dolly in'), t('拉远', 'Dolly out'), t('横向移动', 'Tracking'), t('升降', 'Rise'), t('环绕主体', 'Orbit subject')][index] ?? preset,
          disabled,
          onSelect: () => act(() => { requireDirectorRecordedPose(content); onPlay(false); setPreset(preset) }),
        }))} />
      </div>
    </div>
    {preset ? <div className="director-preset-controls"><span>{t('应用为新镜头，保留原镜头', 'Apply as a new shot; keep the original')}</span><label>{t('幅度', 'Amount')}<input aria-label={t('运镜幅度', 'Motion amount')} type="range" min={0.1} max={3} step={0.1} value={amplitude} onChange={(event) => setAmplitude(Number(event.target.value))} /></label><button type="button" onClick={() => setDirection((value) => value === 1 ? -1 : 1)}>{direction === 1 ? t('正向', 'Forward') : t('反向', 'Reverse')}</button><button type="button" disabled={disabled} onClick={() => act(() => { requireDirectorRecordedPose(content); edit((scene) => { const next = addDirectorCamera(scene, crypto.randomUUID(), crypto.randomUUID()); return applyDirectorMotionPreset(next, directorActiveCamera(next).id, preset, amplitude, direction) }); onSeek(0); setPreset(undefined) })}>{t('应用预设', 'Apply preset')}</button><button type="button" onClick={() => setPreset(undefined)}>{t('取消', 'Cancel')}</button></div> : null}
    <div className="director-timeline-track" ref={track}>
      <div className="director-shot-range" style={{ left: `${percent(shot.firstFrame)}%`, width: `${last ? (shot.lastFrame - shot.firstFrame) / last * 100 : 100}%` }} aria-hidden="true" />
      <input type="range" min={0} max={last} step={1} value={frame} aria-label={t('时间轴帧', 'Timeline frame')} disabled={disabled} onChange={(event) => act(() => onSeek(Number(event.target.value)))} />
      <div className="director-timeline-keys">{camera.keyframes.map((key, index) => <button key={`${camera.id}:${index}`} type="button" className="director-keyframe" data-keyframe={key.frame} style={{ left: `${percent(moving?.from === key.frame ? moving.to : key.frame)}%` }} aria-label={`${t('关键帧', 'Keyframe')} ${key.frame}`} aria-pressed={key.frame === frame} disabled={disabled} title={t('拖动移动；方向键微调一帧。', 'Drag to move; arrow keys move one frame.')} onClick={() => { if (suppressClick.current) { suppressClick.current = false; return }; if (!drag.current) act(() => onSeek(key.frame)) }} onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); const next = key.frame + (event.key === 'ArrowRight' ? 1 : -1); if (next >= 0 && next <= last) move(key.frame, next) }
      }} onPointerDown={(event) => {
        if (event.button !== 0 || !act(() => { requireDirectorRecordedPose(content); onPlay(false) })) return
        event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId)
        suppressClick.current = false
        drag.current = { cameraId: camera.id, from: key.frame, to: key.frame }; setMoving({ from: key.frame, to: key.frame })
      }} onPointerMove={(event) => {
        if (!drag.current || !track.current) return
        const rect = track.current.getBoundingClientRect(), to = Math.max(0, Math.min(last, Math.round((event.clientX - rect.left) / Math.max(1, rect.width) * last)))
        drag.current.to = to; setMoving({ from: drag.current.from, to }); act(() => onSeek(to))
      }} onPointerUp={(event) => {
        const captured = drag.current; drag.current = undefined; setMoving(undefined)
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        if (captured) { suppressClick.current = captured.from !== captured.to; move(captured.from, captured.to, captured.cameraId) }
      }} onPointerCancel={() => { const captured = drag.current; drag.current = undefined; setMoving(undefined); if (captured) act(() => onSeek(captured.from)) }}><span aria-hidden="true">◆</span></button>)}</div>
      <div className="director-timeline-ticks" aria-hidden="true">{ticks.map((tick) => <span key={tick} style={{ left: `${percent(tick)}%` }}>{(tick / content.timeline.fps).toFixed(1)} s</span>)}</div>
    </div>
    <div className="director-keyframe-previews">{camera.keyframes.map((key) => <div key={key.frame} className="director-keyframe-preview"><button type="button" disabled={disabled} onClick={() => act(() => onSeek(key.frame))} aria-label={`${t('预览关键帧', 'Preview keyframe')} ${key.frame}`}>{keyPreviews[key.frame] ? <img src={keyPreviews[key.frame]} alt="" /> : <span>{t('预览待生成', 'Preview pending')}</span>}<strong>{(key.frame / content.timeline.fps).toFixed(2)} s</strong></button><button type="button" aria-label={`${t('复制到当前时间', 'Copy to current time')} ${(key.frame / content.timeline.fps).toFixed(2)} s`} title={t('复制到当前时间', 'Copy to current time')} disabled={disabled || frame === key.frame || camera.keyframes.some((item) => item.frame === frame)} onClick={() => act(() => { requireDirectorRecordedPose(content); edit((scene) => upsertDirectorKeyframe(scene, camera.id, frame, key)) })}>{t('复制机位', 'Copy pose')}</button></div>)}</div>
    <div className="director-timeline-duration"><DirectorNumberField label={t('时长 · 秒', 'Duration · s')} ariaLabel={t('时间轴秒数', 'Timeline seconds')} value={content.timeline.frameCount / content.timeline.fps} min={1 / content.timeline.fps} max={60} step={0.1} disabled={disabled} onCommit={(seconds) => { onPlay(false); edit((scene) => resizeDirectorTimeline(scene, scene.timeline.fps, seconds)) }} /><details className="director-fine-adjustment"><summary>{t('精细调整', 'Fine adjustment')}</summary><div className="director-timeline-settings">
      <DirectorNumberField label={t('帧', 'Frame')} ariaLabel={t('当前帧', 'Current frame')} value={frame} min={0} max={last} step={1} disabled={disabled} onCommit={onSeek} />
      <label className="director-field"><span>{t('帧率', 'FPS')}</span><FormSelect aria-label={t('时间轴帧率', 'Timeline fps')} disabled={disabled} value={content.timeline.fps} onChange={(event) => act(() => { onPlay(false); const fps = Number(event.target.value) as 24 | 30; edit((scene) => resizeDirectorTimeline(scene, fps, scene.timeline.frameCount / scene.timeline.fps)) })}><option value={24}>24 fps</option><option value={30}>30 fps</option></FormSelect></label>
      <DirectorNumberField key={`shot-first-${shot.id}`} label={t('入点', 'In frame')} ariaLabel={t('入点帧', 'Shot in frame')} value={shot.firstFrame} min={0} max={shot.lastFrame} step={1} disabled={disabled} onCommit={(firstFrame) => edit((scene) => ({ ...scene, shots: scene.shots.map((item) => item.id === shot.id ? { ...item, firstFrame } : item) }))} />
      <DirectorNumberField key={`shot-last-${shot.id}`} label={t('出点', 'Out frame')} ariaLabel={t('出点帧', 'Shot out frame')} value={shot.lastFrame} min={shot.firstFrame} max={last} step={1} disabled={disabled} onCommit={(lastFrame) => edit((scene) => ({ ...scene, shots: scene.shots.map((item) => item.id === shot.id ? { ...item, lastFrame } : item) }))} />
    </div></details></div>
  </section>
}
