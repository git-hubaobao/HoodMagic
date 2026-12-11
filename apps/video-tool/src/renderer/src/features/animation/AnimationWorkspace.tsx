import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Code2, Film, History, ImagePlus, Layers, Pause, Play, Plus, Redo2, Save, Undo2, Upload, X } from 'lucide-react'
import type { AnimationApi, AnimationBlockerTarget, AnimationCompilation, AnimationContent, AnimationDocument, AnimationLayer, AnimationPreview, AnimationRender, AnimationVersion } from '../../../../shared/animation/contracts'
import { DEFAULT_TRANSFORM } from '../../../../shared/animation/model'
import { FormSelect } from '../../components/FormSelect'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { AnimationEditorController } from './AnimationEditorController'
import { AnimationKeyframeFrameInput } from './AnimationKeyframeFrameInput'
import { animationRenderStatusLabel } from './AnimationRenderStatus'
import { AnimationCatalog, type AnimationProjectChoice } from './AnimationCatalog'
import './animation.css'

export type AnimationWorkspaceProps = Readonly<{
  api: AnimationApi; language: 'zh' | 'en'; initialAnimationId?: string
  onCreated?: (document: AnimationDocument) => Promise<void>; onActiveChange?: (id: string | undefined) => void
  onAdopt?: (render: AnimationRender) => Promise<void>
  projects?: readonly AnimationProjectChoice[]
  onResolveBlocker?: (target: AnimationBlockerTarget) => Promise<void>
}>
const errorText = (error: unknown): string => error instanceof Error ? error.message : 'animation_operation_failed'
export type AnimationPlaybackClock = Readonly<{ startedAt: number; startFrame: number; fps: number; frameCount: number }>
export function animationPlaybackPosition(clock: AnimationPlaybackClock, now: number): Readonly<{ frame: number; ended: boolean }> {
  const elapsedFrames = Math.max(0, Math.floor((now - clock.startedAt) / 1000 * clock.fps))
  return { frame: Math.min(clock.frameCount - 1, clock.startFrame + elapsedFrames), ended: clock.startFrame + elapsedFrames >= clock.frameCount }
}

/** Decode only Main's managed originals. Web Audio schedules the exact same
 * trim, delay, duration and gain as the frozen FFmpeg soundtrack. All tracks
 * share one clock, including gains above one; no independent media player can
 * keep playing after the editor has paused, sought or left the workspace. */
export class AnimationPreviewAudio {
  private context: AudioContext | undefined
  private readonly buffers = new Map<string, Promise<AudioBuffer>>()
  private readonly sources = new Set<{ source: AudioBufferSourceNode; gain: GainNode }>()
  private sequence = 0
  constructor(private readonly ports: Readonly<{ createContext?: () => AudioContext; read?: AnimationApi['readAudio']; now?: () => number }> = {}) {}
  async unlock(required: boolean): Promise<void> {
    if (!required) return
    this.context ??= (this.ports.createContext ?? (() => new AudioContext()))()
    if (this.context.state !== 'running') await this.context.resume()
  }
  async play(document: AnimationDocument, startFrame: number): Promise<number | undefined> {
    this.pause()
    const content = document.content
    const sequence = this.sequence, now = this.ports.now ?? (() => performance.now())
    if (!content.audio.length) return now()
    await this.unlock(true)
    const context = this.context!
    const identity = (assetId: string) => `${document.id}:${document.revision}:${assetId}`
    const identities = new Set(content.audio.map((track) => identity(track.assetId)))
    for (const key of this.buffers.keys()) if (!identities.has(key)) this.buffers.delete(key)
    const tracks = await Promise.all(content.audio.map(async (track) => {
      const asset = content.assets.find((item) => item.id === track.assetId)
      if (!asset) throw new Error('animation_audio_original_missing')
      const key = identity(asset.id)
      let buffer = this.buffers.get(key)
      if (!buffer) {
        if (!this.ports.read) throw new Error('animation_audio_reader_unavailable')
        buffer = this.ports.read({ animationId: document.id, expectedRevision: document.revision, assetId: asset.id }).then((original) => {
          if (original.animationId !== document.id || original.revision !== document.revision || original.assetId !== asset.id || original.contentId !== asset.contentId || original.mimeType !== asset.mimeType) throw new Error('animation_audio_original_mismatch')
          return context.decodeAudioData(new Uint8Array(original.bytes).buffer)
        })
        this.buffers.set(key, buffer)
        void buffer.catch(() => { if (this.buffers.get(key) === buffer) this.buffers.delete(key) })
      }
      return { track, buffer: await buffer }
    }))
    if (sequence !== this.sequence || context.state === 'closed') return undefined
    const at = context.currentTime + 0.04, from = startFrame / content.fps
    for (const { track, buffer } of tracks) {
      const trackStart = track.startFrame / content.fps, start = Math.max(from, trackStart)
      const end = Math.min(content.frameCount, track.startFrame + track.durationFrames) / content.fps
      const offset = track.trimStartSeconds + start - trackStart
      const duration = Math.min(end - start, buffer.duration - offset)
      if (duration <= 0 || track.volume === 0) continue
      const source = context.createBufferSource(), gain = context.createGain(), entry = { source, gain }
      source.buffer = buffer; gain.gain.value = track.volume
      source.connect(gain); gain.connect(context.destination); this.sources.add(entry)
      source.onended = () => { source.disconnect(); gain.disconnect(); this.sources.delete(entry) }
      source.start(at + start - from, offset, duration)
    }
    return now() + (at - context.currentTime) * 1000
  }
  pause(): void {
    this.sequence++
    for (const { source, gain } of this.sources) { try { source.stop() } catch { /* Already ended. */ } source.disconnect(); gain.disconnect() }
    this.sources.clear()
  }
  dispose(): void { this.pause(); this.buffers.clear(); if (this.context?.state !== 'closed') void this.context?.close().catch(() => {}); this.context = undefined }
}
export function AnimationWorkspace({ api, language, initialAnimationId, onCreated, onActiveChange, onAdopt, projects, onResolveBlocker }: AnimationWorkspaceProps) {
  const [active, setActive] = useState(initialAnimationId)
  const [error, setError] = useState<string>()
  const controller = useMemo(() => new AnimationEditorController(api), [api])
  useEffect(() => () => controller.dispose(), [api, controller])
  useEffect(() => { if (initialAnimationId) setActive(initialAnimationId) }, [initialAnimationId])
  const open = async (id: string) => { await controller.open(id); setError(undefined); setActive(id); onActiveChange?.(id) }
  useEffect(() => { if (active && controller.getSnapshot().document?.id !== active) void controller.open(active).catch((failure) => setError(errorText(failure))) }, [active, controller])
  if (active && error && controller.getSnapshot().document?.id !== active) return <section className="animation-workspace"><p role="alert" className="animation-error">{error}</p><button type="button" onClick={() => { void controller.close().finally(() => { setError(undefined); setActive(undefined); onActiveChange?.(undefined) }) }}>{language === 'zh' ? '返回动画目录' : 'Back to animation catalog'}</button></section>
  if (active) return <>{error ? <p role="alert" className="animation-error">{error}</p> : null}<AnimationEditor api={api} language={language} controller={controller} {...(onAdopt ? { onAdopt } : {})} onBack={async () => { await controller.close(); setActive(undefined); onActiveChange?.(undefined) }} /></>
  return <AnimationCatalog api={api} language={language} onOpen={open} {...(projects ? { projects } : {})} {...(onCreated ? { onCreated } : {})} {...(onResolveBlocker ? { onResolveBlocker } : {})} />
}

function AnimationEditor({ api, language, controller, onBack, onAdopt }: Readonly<{ api: AnimationApi; language: 'zh' | 'en'; controller: AnimationEditorController; onBack: () => Promise<void>; onAdopt?: (render: AnimationRender) => Promise<void> }>) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot), content = state.draft, doc = state.document
  const instance = useId(), latest = useRef<() => Promise<void>>(async () => {})
  const [selected, setSelected] = useState<string>(), [frame, setFrame] = useState(0), [playing, setPlaying] = useState(false), [startingPlayback, setStartingPlayback] = useState(false)
  const [preview, setPreview] = useState<AnimationPreview>(), [compiled, setCompiled] = useState<AnimationCompilation>(), [error, setError] = useState<string>()
  const [sourceOpen, setSourceOpen] = useState(false), [panel, setPanel] = useState<'layers' | 'parameters'>('layers'), [versionsOpen, setVersionsOpen] = useState(false)
  const [versions, setVersions] = useState<readonly AnimationVersion[]>([]), [renders, setRenders] = useState<readonly AnimationRender[]>([]), [working, setWorking] = useState(false)
  const source = useRef<HTMLTextAreaElement>(null), alive = useRef(true), previewSequence = useRef(0), previewQueue = useRef(Promise.resolve()), pendingPreviews = useRef(0)
  const soundtrack = useMemo(() => new AnimationPreviewAudio({ read: input => api.readAudio(input) }), [api]), playbackSequence = useRef(0), playbackClock = useRef<AnimationPlaybackClock | undefined>(undefined)
  const stopPlayback = () => { playbackSequence.current++; previewSequence.current++; soundtrack.pause(); if (alive.current) { setPlaying(false); setStartingPlayback(false) } }
  latest.current = async () => { stopPlayback(); await controller.prepare() }
  useEffect(() => { alive.current = true; const unregister = workspaceLeaveBarrier.register({ id: `animation-${instance}`, prepare: () => latest.current() }); return () => { alive.current = false; playbackSequence.current++; previewSequence.current++; soundtrack.dispose(); unregister() } }, [instance, soundtrack])
  const run = async (action: () => Promise<unknown>) => { setError(undefined); try { await action() } catch (failure) { if (alive.current) setError(errorText(failure)) } }
  useEffect(() => {
    if (!doc) return
    let disposed = false
    const poll = async () => { const values = await api.renders(doc.id); if (!disposed) setRenders(values) }
    void poll().catch(() => {})
    const timer = setInterval(() => { void poll().catch(() => {}) }, 1000)
    return () => { disposed = true; clearInterval(timer) }
  }, [api, doc?.id])
  useEffect(() => { stopPlayback(); setPreview(undefined); setCompiled(undefined); setSelected(undefined); setFrame(0) }, [doc?.id])
  const renderPreview = (current: AnimationDocument, nextFrame: number, sequence: number, playback?: number): Promise<void> => {
    pendingPreviews.current++
    const work = previewQueue.current.then(async () => {
      if (!alive.current || sequence !== previewSequence.current || playback !== undefined && playback !== playbackSequence.current) return
      const image = await api.preview({ animationId: current.id, expectedRevision: current.revision, frame: Math.min(nextFrame, current.content.frameCount - 1) })
      if (alive.current && sequence === previewSequence.current && (playback === undefined || playback === playbackSequence.current)) setPreview(image)
    }).finally(() => { pendingPreviews.current-- })
    previewQueue.current = work.catch(() => {})
    return work
  }
  const makePreview = async (nextFrame = frame) => {
    if (!doc) return false
    const sequence = ++previewSequence.current
    await controller.prepare()
    const current = controller.getSnapshot().document!
    const result = await api.compile({ animationId: current.id, expectedRevision: current.revision })
    if (alive.current && sequence === previewSequence.current) setCompiled(result)
    if (!result.ok || sequence !== previewSequence.current) return false
    await renderPreview(current, nextFrame, sequence)
    return sequence === previewSequence.current
  }
  const togglePlayback = async () => {
    if (playing || startingPlayback) { stopPlayback(); return }
    const sequence = ++playbackSequence.current, startFrame = content && frame >= content.frameCount - 1 ? 0 : frame
    setStartingPlayback(true)
    try {
      // Resume inside the user's play gesture, before compile/decode awaits.
      await soundtrack.unlock(Boolean(content?.audio.length))
      if (!await makePreview(startFrame) || sequence !== playbackSequence.current) return
      const current = controller.getSnapshot().document!
      const startedAt = await soundtrack.play(current, startFrame)
      if (startedAt === undefined || sequence !== playbackSequence.current || !alive.current) return
      playbackClock.current = { startedAt, startFrame, fps: current.content.fps, frameCount: current.content.frameCount }
      setFrame(startFrame); setPlaying(true)
    } catch (failure) { if (sequence === playbackSequence.current) { stopPlayback(); setError(errorText(failure)) } }
    finally { if (alive.current && sequence === playbackSequence.current) setStartingPlayback(false) }
  }
  useEffect(() => {
    if (!playing || !doc || !playbackClock.current) return
    let stopped = false, timer = 0, lastRequested = -1
    const current = doc, clock = playbackClock.current, playback = playbackSequence.current
    const tick = () => {
      if (stopped || playback !== playbackSequence.current) return
      const position = animationPlaybackPosition(clock, performance.now())
      setFrame(position.frame)
      if (!pendingPreviews.current && lastRequested !== position.frame) {
        lastRequested = position.frame
        void renderPreview(current, position.frame, ++previewSequence.current, playback).catch((failure) => { if (!stopped && playback === playbackSequence.current) { setError(errorText(failure)); stopPlayback() } })
      }
      if (position.ended) { stopPlayback(); void makePreview(position.frame).catch((failure) => { if (alive.current) setError(errorText(failure)) }); return }
      timer = requestAnimationFrame(tick)
    }
    timer = requestAnimationFrame(tick); return () => { stopped = true; cancelAnimationFrame(timer) }
  }, [playing])
  if (!content || !doc) return <div className="animation-empty">{t('正在读取动画工程…', 'Loading animation…')}</div>
  const layer = content.layers.find((item) => item.id === selected), edit = (change: (value: AnimationContent) => AnimationContent) => { stopPlayback(); controller.edit(change) }
  const seek = (nextFrame: number) => { stopPlayback(); setFrame(nextFrame); void run(() => makePreview(nextFrame)) }
  const editLayer = (change: (value: AnimationLayer) => AnimationLayer) => edit((value) => ({ ...value, layers: value.layers.map((item) => item.id === selected ? change(item) : item) }))
  const addLayer = (kind: AnimationLayer['kind'], assetId?: string) => {
    const id = crypto.randomUUID(), next: AnimationLayer = { id, name: kind === 'text' ? t('文字', 'Text') : kind, kind, visible: true, startFrame: 0, endFrame: content.frameCount, transform: { ...DEFAULT_TRANSFORM, x: content.width / 2, y: content.height / 2 }, text: t('新的文字', 'New text'), color: '#ffffff', width: content.width * 0.6, height: content.height * 0.4, fontSize: 40, keyframes: {}, ...(assetId ? { assetId } : {}) }
    edit((value) => ({ ...value, layers: [...value.layers, next] })); setSelected(id)
  }
  const exportAnimation = async (format: 'mp4' | 'png') => {
    stopPlayback(); setWorking(true)
    try { await controller.prepare(); const current = controller.getSnapshot().document!; const result = await api.compile({ animationId: current.id, expectedRevision: current.revision }); setCompiled(result); if (!result.ok) return; await api.render({ operationId: crypto.randomUUID(), animationId: current.id, expectedRevision: current.revision, format, ...(format === 'png' ? { frame } : {}), editorId: controller.editorId }); setRenders(await api.renders(current.id)) } finally { setWorking(false) }
  }
  const importAsset = async () => { stopPlayback(); await controller.prepare(); const current = controller.getSnapshot().document!; const updated = await api.importAsset({ animationId: current.id, expectedRevision: current.revision, operationId: crypto.randomUUID(), editorId: controller.editorId }); await controller.open(updated.id) }
  const keyframe = (property: keyof AnimationLayer['transform']) => {
    if (!layer) return
    const keys = [...(layer.keyframes[property] ?? []).filter((key) => key.frame !== frame), { frame, value: layer.transform[property], easing: 'linear' as const }].sort((a, b) => a.frame - b.frame)
    editLayer((value) => ({ ...value, keyframes: { ...value.keyframes, [property]: keys } }))
  }
  const onKeyboard = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || state.composing) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void run(() => controller.prepare()) }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !(event.target instanceof HTMLTextAreaElement)) { event.preventDefault(); stopPlayback(); if (event.shiftKey) controller.redo(); else controller.undo() }
  }
  return <section className="animation-editor" data-testid="animation-editor" onKeyDown={onKeyboard} onCompositionStart={() => controller.composing(true)} onCompositionEnd={() => controller.composing(false)}>
    <header className="animation-header"><div className="animation-actions"><button type="button" aria-label={t('返回动画列表', 'Back to animations')} onClick={() => { void run(onBack) }}><ArrowLeft size={16} /></button><input className="animation-title" aria-label={t('动画名称', 'Animation title')} value={content.title} maxLength={180} onChange={(event) => edit((value) => ({ ...value, title: event.target.value }))} /><span className="animation-muted">r{doc.revision}{state.dirty ? ` · ${t('未保存', 'Unsaved')}` : ` · ${t('已保存', 'Saved')}`}</span></div><div className="animation-actions"><button type="button" aria-label={t('撤销', 'Undo')} onClick={() => { stopPlayback(); controller.undo() }}><Undo2 size={15} /></button><button type="button" aria-label={t('重做', 'Redo')} onClick={() => { stopPlayback(); controller.redo() }}><Redo2 size={15} /></button><button type="button" disabled={state.saving} onClick={() => { void run(() => controller.prepare()) }}><Save size={15} />{t('保存', 'Save')}</button><button type="button" onClick={() => { void run(async () => { setVersions(await api.versions(doc.id)); setVersionsOpen(!versionsOpen) }) }}><History size={15} />{t('版本', 'Versions')}</button><button type="button" className="primary-button" disabled={working || state.composing} onClick={() => { void run(() => exportAnimation('mp4')) }}><Film size={15} />{t('导出视频', 'Render video')}</button></div></header>
    {error || state.error ? <div className="animation-error" role="alert">{error ?? state.error}{state.error ? <button type="button" onClick={() => { void run(() => controller.prepare()) }}>{t('重试保存', 'Retry save')}</button> : null}{state.error ? <button type="button" onClick={() => { void run(() => controller.saveCopyAndOpen()) }}>{t('另存为新工程', 'Save as a new project')}</button> : null}</div> : null}
    <div className="animation-editor-body"><aside className="animation-side animation-layer-panel" data-mobile-open={panel === 'layers'}><div className="animation-section-heading"><Layers size={15} /><h2>{t('图层与素材', 'Layers and assets')}</h2></div><div className="animation-actions"><button type="button" onClick={() => addLayer('text')}>{t('文字', 'Text')} +</button><button type="button" onClick={() => addLayer('shape')}>{t('形状', 'Shape')} +</button><button type="button" onClick={() => addLayer('code')}>{t('代码', 'Code')} +</button></div><div className="animation-layer-list">{content.layers.map((item, index) => <div className="animation-layer-row" key={item.id} data-selected={selected === item.id}><button type="button" aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}><span>{item.name}</span><small>{item.kind}</small></button><button type="button" aria-label={t('向上移动图层', 'Move layer up')} disabled={index === 0} onClick={() => edit((value) => { const layers = [...value.layers]; [layers[index - 1], layers[index]] = [layers[index]!, layers[index - 1]!]; return { ...value, layers } })}>↑</button><button type="button" aria-label={t('删除图层', 'Delete layer')} onClick={() => edit((value) => ({ ...value, layers: value.layers.filter((entry) => entry.id !== item.id) }))}><X size={13} /></button></div>)}</div><button type="button" onClick={() => { void run(importAsset) }}><Upload size={14} />{t('导入本地素材', 'Import original')}</button><div className="animation-assets">{content.assets.map((asset) => <div key={asset.id}><span>{asset.name}</span>{asset.mimeType.startsWith('audio/') ? <button type="button" onClick={() => edit((value) => ({ ...value, audio: [...value.audio, { id: crypto.randomUUID(), assetId: asset.id, startFrame: frame, trimStartSeconds: 0, durationFrames: value.frameCount - frame, volume: 1 }] }))}>{t('添加音轨', 'Add soundtrack')}</button> : <button type="button" aria-label={`${t('添加素材图层', 'Add asset layer')}: ${asset.name}`} onClick={() => addLayer(asset.mimeType.startsWith('video/') ? 'video' : 'image', asset.id)}><ImagePlus size={14} /></button>}</div>)}</div></aside>
      <main className="animation-stage-column"><div className="animation-preview-toolbar"><button type="button" aria-pressed={playing || startingPlayback} onClick={() => { void togglePlayback() }}>{playing || startingPlayback ? <Pause size={15} /> : <Play size={15} />}{startingPlayback ? t('取消准备播放', 'Cancel preparing playback') : playing ? t('暂停', 'Pause') : t('播放', 'Play')}</button><button type="button" onClick={() => { stopPlayback(); void run(() => makePreview()) }}>{t('预览当前帧', 'Preview frame')}</button><button type="button" disabled={working} onClick={() => { void run(() => exportAnimation('png')) }}>PNG</button><button type="button" aria-pressed={sourceOpen} onClick={() => setSourceOpen(!sourceOpen)}><Code2 size={15} />{t('源码', 'Source')}</button><span className="animation-muted">{frame} / {content.frameCount - 1} · {(frame / content.fps).toFixed(2)}s</span></div>
      <div className="animation-stage" onPointerDown={(event) => {
        if (!layer || layer.kind === 'code' || !preview) return
        const rect = event.currentTarget.getBoundingClientRect(), startX = event.clientX, startY = event.clientY, transform = layer.transform
        event.currentTarget.setPointerCapture(event.pointerId)
        const move = (moveEvent: PointerEvent) => { editLayer((value) => ({ ...value, transform: { ...value.transform, x: Math.round(transform.x + (moveEvent.clientX - startX) / rect.width * content.width), y: Math.round(transform.y + (moveEvent.clientY - startY) / rect.height * content.height) } })) }
        const target = event.currentTarget, finish = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', finish); target.removeEventListener('pointercancel', finish) }
        target.addEventListener('pointermove', move); target.addEventListener('pointerup', finish); target.addEventListener('pointercancel', finish)
      }} style={{ aspectRatio: `${content.width}/${content.height}` }}>{preview ? <img src={preview.dataUrl} alt={t('隔离环境渲染的动画帧', 'Animation frame rendered in isolation')} draggable={false} /> : <div className="animation-empty"><Film size={30} /><span>{t('点击预览当前帧', 'Preview the current frame')}</span></div>}</div>
      <p className="animation-preview-facts">{preview ? `${t('预览版本', 'Preview revision')} r${preview.revision} · ${t('帧', 'Frame')} ${preview.frame}${state.dirty || preview.revision !== doc.revision ? ` · ${t('内容已更改，请重新预览', 'Content changed; refresh preview')}` : ''}` : t('预览与成片使用同一帧时钟和隔离渲染器。', 'Preview and export share the deterministic frame clock and isolated renderer.')}</p>
      <div className="animation-timeline"><input type="range" aria-label={t('动画时间轴', 'Animation timeline')} min={0} max={content.frameCount - 1} step={1} value={frame} onChange={(event) => seek(Number(event.target.value))} /><div className="animation-key-track">{layer ? Object.entries(layer.keyframes).flatMap(([property, keys]) => (keys ?? []).map((key) => <button type="button" className="animation-key" title={`${property} · ${key.frame}: ${key.value}`} aria-label={`${property} ${key.frame}`} key={`${property}-${key.frame}`} style={{ left: `${key.frame / Math.max(1, content.frameCount - 1) * 100}%` }} onClick={() => seek(key.frame)}>◆</button>)) : null}</div></div>
      {sourceOpen ? <div className="animation-source"><label htmlFor={`animation-source-${instance}`}>{t('TypeScript / JavaScript 源码', 'TypeScript / JavaScript source')}</label><div className="animation-code-editor"><pre aria-hidden="true">{content.source.split('\n').map((_line, index) => index + 1).join('\n')}</pre><textarea id={`animation-source-${instance}`} ref={source} spellCheck={false} value={content.source} onChange={(event) => edit((value) => ({ ...value, source: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Tab') { event.preventDefault(); const field = event.currentTarget, start = field.selectionStart, end = field.selectionEnd; edit((value) => ({ ...value, source: value.source.slice(0, start) + '  ' + value.source.slice(end) })); requestAnimationFrame(() => { field.selectionStart = field.selectionEnd = start + 2 }) } }} /></div><p className="animation-muted">render(context) · ctx, width, height, frame, fps, time, values, assets, seed</p>{compiled?.diagnostics.map((diagnostic, index) => <button type="button" className="animation-diagnostic" key={index} onClick={() => { const start = content.source.split('\n').slice(0, diagnostic.line - 1).reduce((length, line) => length + line.length + 1, 0) + diagnostic.column - 1; source.current?.focus(); source.current?.setSelectionRange(start, start + 1) }}>{diagnostic.line}:{diagnostic.column} · {diagnostic.message}</button>)}</div> : null}
      {renders.length ? <div className="animation-outputs"><h2>{t('渲染与成果', 'Renders and outputs')}</h2>{renders.map((result) => <article key={result.id} data-render-state={result.state}><div><strong>r{result.sourceRevision} · {result.format.toUpperCase()}</strong><span>{animationRenderStatusLabel(result.state, language)} · {result.completedFrames}/{result.totalFrames}</span>{result.error ? <small role="status">{result.error}</small> : null}</div>{result.state === 'succeeded' ? <div className="animation-actions"><button type="button" onClick={() => { void run(() => api.exportFile(result.id)) }}>{t('保存到本地', 'Save file')}</button>{onAdopt ? <button type="button" onClick={() => { void run(() => onAdopt(result)) }}>{t('采用成果', 'Use output')}</button> : null}<button type="button" onClick={() => { void run(async () => { stopPlayback(); await controller.prepare(); const current = controller.getSnapshot().document!; await api.restore({ operationId: crypto.randomUUID(), animationId: current.id, expectedRevision: current.revision, sourceRevision: result.sourceRevision, editorId: controller.editorId }); await controller.open(current.id) }) }}>{t('恢复源版本', 'Restore source')}</button></div> : ['failed', 'cancelled'].includes(result.state) ? null : <button type="button" onClick={() => { void run(() => api.cancel(result.id)) }}>{result.state === 'interrupted' ? t('确认任务已中断', 'Confirm interrupted task') : t('取消渲染', 'Cancel render')}</button>}</article>)}</div> : null}
      </main>
      <aside className="animation-side animation-inspector" data-mobile-open={panel === 'parameters'}><div className="animation-section-heading"><h2>{t('参数与属性', 'Parameters and properties')}</h2></div><label>{t('宽', 'Width')}<input type="number" min={2} max={1920} step={2} value={content.width} onChange={(event) => edit((value) => ({ ...value, width: Number(event.target.value) }))} /></label><label>{t('高', 'Height')}<input type="number" min={2} max={1920} step={2} value={content.height} onChange={(event) => edit((value) => ({ ...value, height: Number(event.target.value) }))} /></label><label>FPS<FormSelect value={content.fps} onChange={(event) => edit((value) => ({ ...value, fps: Number(event.target.value) as 24 | 30 }))}><option value={24}>24</option><option value={30}>30</option></FormSelect></label><label>{t('总帧数', 'Frames')}<input type="number" min={1} max={content.fps * 60} value={content.frameCount} onChange={(event) => { const count = Number(event.target.value); edit((value) => ({ ...value, frameCount: count, layers: value.layers.map((entry) => ({ ...entry, startFrame: Math.min(entry.startFrame, Math.max(0, count - 1)), endFrame: Math.min(entry.endFrame, count) })), audio: value.audio.map((track) => ({ ...track, startFrame: Math.min(track.startFrame, Math.max(0, count - 1)), durationFrames: Math.max(1, Math.min(track.durationFrames, count)) })) })); setFrame(Math.min(frame, Math.max(0, count - 1))) }} /></label><label>{t('背景', 'Background')}<input type="color" value={content.background.slice(0, 7)} onChange={(event) => edit((value) => ({ ...value, background: event.target.value }))} /></label>
      {content.parameters.map((parameter) => <label key={parameter.key}>{parameter.label}<input type={parameter.type === 'color' ? 'color' : parameter.type === 'number' ? 'number' : 'text'} value={content.values[parameter.key] ?? parameter.default} min={parameter.min} max={parameter.max} onChange={(event) => edit((value) => ({ ...value, values: { ...value.values, [parameter.key]: parameter.type === 'number' ? Number(event.target.value) : event.target.value } }))} /></label>)}
      {layer ? <div className="animation-layer-inspector"><h3>{layer.name}</h3><label>{t('名称', 'Name')}<input value={layer.name} onChange={(event) => editLayer((value) => ({ ...value, name: event.target.value }))} /></label>{layer.kind === 'text' ? <label>{t('文字', 'Text')}<textarea aria-label={t('文字', 'Text')} value={layer.text} onChange={(event) => editLayer((value) => ({ ...value, text: event.target.value }))} /></label> : null}<label><input type="checkbox" checked={layer.visible} onChange={(event) => editLayer((value) => ({ ...value, visible: event.target.checked }))} />{t('可见', 'Visible')}</label>{(['x', 'y', 'scale', 'rotation', 'opacity'] as const).map((property) => <label key={property}>{property}<div className="animation-property"><input type="number" step={property === 'opacity' || property === 'scale' ? 0.1 : 1} value={layer.transform[property]} onChange={(event) => editLayer((value) => ({ ...value, transform: { ...value.transform, [property]: Number(event.target.value) } }))} /><button type="button" title={t('在当前帧记录关键帧', 'Record keyframe at current frame')} onClick={() => keyframe(property)}>◆</button></div></label>)}<label>{t('颜色', 'Color')}<input type="color" value={layer.color.slice(0, 7)} onChange={(event) => editLayer((value) => ({ ...value, color: event.target.value }))} /></label>{(['width', 'height', 'fontSize', 'startFrame', 'endFrame'] as const).map((property) => <label key={property}>{property}<input type="number" value={layer[property]} onChange={(event) => editLayer((value) => ({ ...value, [property]: Number(event.target.value) }))} /></label>)}{Object.entries(layer.keyframes).flatMap(([property, keys]) => (keys ?? []).map((key, index) => <div className="animation-key-edit" key={`${layer.id}-${property}-${key.frame}`}>
        <span>{property}</span>
        <AnimationKeyframeFrameInput frame={key.frame}
          min={(keys[index - 1]?.frame ?? -1) + 1} max={(keys[index + 1]?.frame ?? content.frameCount) - 1}
          label={`${t('关键帧帧号', 'Keyframe frame')}: ${property} · ${key.frame}`}
          onMove={(frame) => editLayer((value) => ({ ...value, keyframes: { ...value.keyframes, [property]: (value.keyframes[property as keyof AnimationLayer['transform']] ?? []).map(entry => entry.frame === key.frame ? { ...entry, frame } : entry) } }))} /><FormSelect value={key.easing} onChange={(event) => editLayer((value) => ({ ...value, keyframes: { ...value.keyframes, [property]: (value.keyframes[property as keyof typeof value.transform] ?? []).map((entry) => entry.frame === key.frame ? { ...entry, easing: event.target.value } : entry) } }))}><option value="linear">linear</option><option value="ease-in">ease-in</option><option value="ease-out">ease-out</option><option value="step">step</option></FormSelect><button type="button" aria-label={t('删除关键帧', 'Delete keyframe')} onClick={() => editLayer((value) => ({ ...value, keyframes: { ...value.keyframes, [property]: (value.keyframes[property as keyof typeof value.transform] ?? []).filter((entry) => entry.frame !== key.frame) } }))}><X size={12} /></button></div>))}</div> : null}
      {content.audio.length ? <div className="animation-audio"><h3>{t('音轨', 'Soundtrack')}</h3>{content.audio.map((track) => { const asset = content.assets.find((entry) => entry.id === track.assetId)!; return <div key={track.id}><span>{asset.name}</span><p className="animation-muted">{t('随动画时间轴同步试听', 'Preview follows the animation timeline')}</p><label>{t('起始帧', 'Start frame')}<input type="number" min={0} max={content.frameCount - 1} value={track.startFrame} onChange={(event) => edit((value) => ({ ...value, audio: value.audio.map((item) => item.id === track.id ? { ...item, startFrame: Number(event.target.value) } : item) }))} /></label><label>{t('裁切起点（秒）', 'Trim start (seconds)')}<input type="number" min={0} step={0.1} value={track.trimStartSeconds} onChange={(event) => edit((value) => ({ ...value, audio: value.audio.map((item) => item.id === track.id ? { ...item, trimStartSeconds: Number(event.target.value) } : item) }))} /></label><label>{t('音轨时长（帧）', 'Track duration (frames)')}<input type="number" min={1} max={content.frameCount} value={track.durationFrames} onChange={(event) => edit((value) => ({ ...value, audio: value.audio.map((item) => item.id === track.id ? { ...item, durationFrames: Number(event.target.value) } : item) }))} /></label><label>{t('音量', 'Volume')}<input type="number" min={0} max={4} step={0.1} value={track.volume} onChange={(event) => edit((value) => ({ ...value, audio: value.audio.map((item) => item.id === track.id ? { ...item, volume: Number(event.target.value) } : item) }))} /></label><button type="button" onClick={() => edit((value) => ({ ...value, audio: value.audio.filter((item) => item.id !== track.id) }))}>{t('移除音轨', 'Remove track')}</button></div> })}</div> : null}
      </aside></div>
    <div className="animation-mobile-tabs"><button type="button" aria-pressed={panel === 'layers'} onClick={() => setPanel('layers')}>{t('图层', 'Layers')}</button><button type="button" aria-pressed={panel === 'parameters'} onClick={() => setPanel('parameters')}>{t('参数', 'Parameters')}</button></div>
    {versionsOpen ? <div className="animation-version-panel"><div className="animation-section-heading"><h2>{t('工程版本', 'Project versions')}</h2><button type="button" aria-label={t('关闭版本', 'Close versions')} onClick={() => setVersionsOpen(false)}><X size={15} /></button></div>{versions.map((version) => <div key={version.revision}><span>r{version.revision} · {new Date(version.createdAt).toLocaleString()}</span><button type="button" disabled={version.revision === doc.revision} onClick={() => { void run(async () => { stopPlayback(); await controller.prepare(); const current = controller.getSnapshot().document!; await api.restore({ operationId: crypto.randomUUID(), animationId: current.id, expectedRevision: current.revision, sourceRevision: version.revision, editorId: controller.editorId }); await controller.open(current.id); setVersionsOpen(false) }) }}>{t('恢复为新版本', 'Restore as new revision')}</button></div>)}</div> : null}
  </section>
}
