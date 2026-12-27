import { unpackSceneProject, patchSceneFiles, isDependency } from '../../../../shared/animation/remotionProject'
import { ToolAgentButton } from '../creative/ToolAgent'
import { AnimationHistory } from './AnimationHistory'
import { AnimationLibraryPicker, type AnimationLibrary } from './AnimationLibraryPicker'
import { ModalSurface } from '../../components/ModalSurface'
import { Library, PanelLeft, RefreshCw } from 'lucide-react'
import { walkingDuck } from '../../../../shared/animation/walkingDuck'
import { editAnimationSource, resizeAnimationTimeline, isRemotionSource, withRemotionScene, REMOTION_TITLE } from '../../../../shared/animation/model'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Code2, Film, History, Redo2, Save, SlidersHorizontal, Undo2, Upload, X } from 'lucide-react'
import type { AnimationApi, AnimationBlockerTarget, AnimationCompilation, AnimationContent, AnimationDocument, AnimationLayer, AnimationPreview, AnimationRender, AnimationVersion } from '../../../../shared/animation/contracts'
import { DEFAULT_TRANSFORM } from '../../../../shared/animation/model'
import { FormSelect } from '../../components/FormSelect'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { AnimationEditorController } from './AnimationEditorController'
import { AnimationInspector } from './AnimationInspector'
import { AnimationTransport } from './AnimationTransport'
import { AnimationTimeline } from './AnimationTimeline'
import { AnimationLayers, assetTransfer } from './AnimationLayers'
import { AnimationStage, canDrawLocally } from './AnimationStage'
import { animationRenderStatusLabel } from './AnimationRenderStatus'
import { AnimationCatalog, type AnimationProjectChoice } from './AnimationCatalog'
import './animation.css'

export type AnimationWorkspaceProps = Readonly<{
  onReturn?: (() => void) | undefined
  library?: AnimationLibrary
  api: AnimationApi; language: 'zh' | 'en'; initialAnimationId?: string
  onCreated?: (document: AnimationDocument) => Promise<void>; onActiveChange?: (id: string | undefined) => void
  onAdopt?: (render: AnimationRender) => Promise<void>
  projects?: readonly AnimationProjectChoice[]
  onResolveBlocker?: (target: AnimationBlockerTarget) => Promise<void>
}>
const errorText = (error: unknown): string => error instanceof Error ? error.message : 'animation_operation_failed'
import { AnimationPreviewAudio, animationPlaybackPosition, type AnimationPlaybackClock } from './AnimationPreviewAudio'
export { AnimationPreviewAudio, animationPlaybackPosition, type AnimationPlaybackClock } from './AnimationPreviewAudio'
export function AnimationWorkspace({ api, library, language, initialAnimationId, onReturn, onCreated, onActiveChange, onAdopt, projects, onResolveBlocker }: AnimationWorkspaceProps) {
  const [active, setActive] = useState(initialAnimationId)
  const [error, setError] = useState<string>()
  const controller = useMemo(() => new AnimationEditorController(api), [api])
  useEffect(() => () => controller.dispose(), [api, controller])
  useEffect(() => { if (initialAnimationId) setActive(initialAnimationId) }, [initialAnimationId])
  const open = async (id: string) => {
    await controller.open(id)
    setError(undefined)
    setActive(id)
    onActiveChange?.(id)
  }
  useEffect(() => { if (active && controller.getSnapshot().document?.id !== active) void controller.open(active).catch((failure) => setError(errorText(failure))) }, [active, controller])
  const back = async () => {
    if (onReturn) { await controller.prepare(); onReturn(); return }
    await controller.close()
    setError(undefined)
    setActive(undefined)
    onActiveChange?.(undefined)
  }
  if (active && error && controller.getSnapshot().document?.id !== active) return <section className="animation-workspace"><p role="alert" className="animation-error">{error}</p><button type="button" onClick={() => { void back().catch(failure => setError(errorText(failure))) }}>{onReturn ? (language === 'zh' ? '返回来源' : 'Back to source') : language === 'zh' ? '返回动画目录' : 'Back to animation catalog'}</button></section>
  if (active) return <>{error ? <p role="alert" className="animation-error">{error}</p> : null}<AnimationEditor api={api} {...(library?{library}:{})} language={language} controller={controller} {...(onAdopt ? { onAdopt } : {})} onBack={back} backToSource={!!onReturn} /></>
  return <AnimationCatalog onReturn={onReturn} api={api} language={language} onOpen={open} {...(projects ? { projects } : {})} {...(onCreated ? { onCreated } : {})} {...(onResolveBlocker ? { onResolveBlocker } : {})} />
}

function RenderCancellation({ result, api, language }: {
  result: AnimationRender
  api: AnimationApi
  language: 'zh' | 'en'
}) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [requested, setRequested] = useState(false)
  const [failure, setFailure] = useState<string>()
  const interrupted = result.state === 'interrupted'
  async function cancel() {
    if (requested) return
    setRequested(true)
    setFailure(undefined)
    try {
      const receipt = await api.cancel(result.id)
      if (receipt.id !== result.id || receipt.animationId !== result.animationId) {
        throw new Error(t('无法确认任务，请核对渲染列表。', 'Check the render list to confirm the task.'))
      }
    } catch (error) {
      setRequested(false)
      setFailure(errorText(error))
    }
  }
  return <div>
    <button type="button" disabled={requested} onClick={() => void cancel()}>
      {interrupted ? (requested ? t('正在确认…', 'Confirming…') : t('确认任务已中断', 'Confirm interrupted task'))
        : requested ? t('已请求取消', 'Cancellation requested') : t('取消渲染', 'Cancel render')}
    </button>
    {failure && <small role="alert">{failure}</small>}
  </div>
}

function AnimationEditor({ api, library, language, controller, onBack, backToSource, onAdopt }: Readonly<{ backToSource: boolean; api: AnimationApi; library?: AnimationLibrary; language: 'zh' | 'en'; controller: AnimationEditorController; onBack: () => Promise<void>; onAdopt?: (render: AnimationRender) => Promise<void> }>) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot), content = state.draft, doc = state.document
  const instance = useId(), latest = useRef<() => Promise<void>>(async () => {})
  const [selected, setSelected] = useState<string>(), [frame, setFrame] = useState(0), [playing, setPlaying] = useState(false), [startingPlayback, setStartingPlayback] = useState(false)
  const [preview, setPreview] = useState<AnimationPreview>(), [compiled, setCompiled] = useState<AnimationCompilation>(), [error, setError] = useState<string>()
  const [activeFile, setActiveFile] = useState('')
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [layersOpen,setLayersOpen] = useState(true)
  const [focus, setFocus] = useState(false)
  const [split, setSplit] = useState(29)
  const [loop,setLoop] = useState(false), [rate,setRate] = useState(1), [volume,setVolume] = useState(1)
  const repeat = useRef(false)
  const [narrow,setNarrow] = useState(false)
  const editor = useRef<HTMLElement>(null)
  useEffect(()=>{
    const node = editor.current
    if (!node) return
    const observer = new ResizeObserver(([entry])=>setNarrow(entry!.contentRect.width<980))
    observer.observe(node)
    return ()=>observer.disconnect()
  },[doc?.id])
  useEffect(()=>{
    if (content && frame >= content.frameCount) setFrame(content.frameCount-1)
  },[content?.frameCount,frame])
  const [sourceOpen, setSourceOpen] = useState(false), [panel, setPanel] = useState<'layers' | 'parameters'>('layers'), [versionsOpen, setVersionsOpen] = useState(false)
  const [versions, setVersions] = useState<readonly AnimationVersion[]>([]), [renders, setRenders] = useState<readonly AnimationRender[]>([]), [working, setWorking] = useState(false)
  const project = useMemo(() => sourceOpen && content ? unpackSceneProject(content.source) : undefined,[sourceOpen,content?.source])
  const files = project?.files.filter(file=>!isDependency(file.path))
  const selectedFile = files?.find(file=>file.path===activeFile) ?? files?.find(file=>file.path===project?.entry)
  const code = selectedFile?.source ?? content?.source ?? ''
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
  useEffect(() => { stopPlayback(); setPreview(undefined); setCompiled(undefined); setSelected(undefined); setFrame(0); setSourceOpen(false) }, [doc?.id])
  const renderPreview = (current: Pick<AnimationDocument,'id'|'revision'|'content'>, nextFrame: number, sequence: number, playback?: number): Promise<void> => {
    pendingPreviews.current++
    const work = previewQueue.current.then(async () => {
      if (!alive.current || sequence !== previewSequence.current || playback !== undefined && playback !== playbackSequence.current) return
      const image = await api.preview({ animationId: current.id, expectedRevision: current.revision, frame: Math.min(nextFrame, current.content.frameCount - 1) })
      if (alive.current && sequence === previewSequence.current && (playback === undefined || playback === playbackSequence.current)) setPreview(image)
    }).finally(() => { pendingPreviews.current-- })
    previewQueue.current = work.catch(() => {})
    return work
  }
  const explicitPreview=useRef(0)
  const makePreview = async (nextFrame = frame) => {
    explicitPreview.current++
    try { return await preparePreview(nextFrame) }
    finally { explicitPreview.current-- }
  }
  const preparePreview = async (nextFrame:number) => {
    if (!doc) return false
    const sequence = ++previewSequence.current
    await controller.prepare()
    if (!alive.current || sequence !== previewSequence.current) return false
    const current = controller.getSnapshot().document!
    const result = await api.compile({ animationId: current.id, expectedRevision: current.revision })
    if (alive.current && sequence === previewSequence.current) setCompiled(result)
    if (!result.ok || sequence !== previewSequence.current) return false
    await renderPreview(current, nextFrame, sequence)
    return sequence === previewSequence.current
  }
  useEffect(()=>{
    if (!doc || state.dirty || explicitPreview.current || playing || startingPlayback) return
    if (isRemotionSource(doc.content.source)) void run(()=>makePreview())
    else if (preview && preview.revision < doc.revision) {
      void run(()=>renderPreview(doc, Math.min(frame,doc.content.frameCount-1), ++previewSequence.current))
    }
  },[doc?.id,doc?.revision])
  const startPlayback = async (speed = rate) => {
    const sequence = ++playbackSequence.current, startFrame = content && frame >= content.frameCount - 1 ? 0 : frame
    setStartingPlayback(true)
    try {
      // Resume inside the user's play gesture, before compile/decode awaits.
      await soundtrack.unlock(Boolean(content?.audio.length))
      if (sequence !== playbackSequence.current || !alive.current) return
      if (!await makePreview(startFrame) || sequence !== playbackSequence.current) {
        if (alive.current && sequence === playbackSequence.current) setSourceOpen(true)
        return
      }
      const current = controller.getSnapshot().document!
      const startedAt = await soundtrack.play(current, startFrame, speed)
      if (startedAt === undefined || sequence !== playbackSequence.current || !alive.current) return
      playbackClock.current = { startedAt, startFrame, rate:speed, fps: current.content.fps, frameCount: current.content.frameCount }
      setFrame(startFrame); setPlaying(true)
    } catch (failure) { if (sequence === playbackSequence.current) { stopPlayback(); setError(errorText(failure)) } }
    finally { if (alive.current && sequence === playbackSequence.current) setStartingPlayback(false) }
  }
  const togglePlayback = () => {
    if (playing || startingPlayback) {
      stopPlayback()
      if (playing && doc) void run(()=>renderPreview(doc,frame,++previewSequence.current))
    } else {setSourceOpen(false); void startPlayback()}
  }
  useEffect(() => {
    if (!playing || !doc || !playbackClock.current) return
    let stopped = false, timer = 0, lastRequested = -1
    const current = doc, playback = playbackSequence.current
    let clock = playbackClock.current
    const tick = () => {
      if (stopped || playback !== playbackSequence.current) return
      const position = animationPlaybackPosition(clock, performance.now())
      setFrame(position.frame)
      if (!canDrawLocally(current.content) && !pendingPreviews.current && lastRequested !== position.frame) {
        lastRequested = position.frame
        void renderPreview(current, position.frame, ++previewSequence.current, playback).catch((failure) => { if (!stopped && playback === playbackSequence.current) { setError(errorText(failure)); stopPlayback() } })
      }
      if (position.ended && repeat.current) {
        setFrame(0)
        lastRequested = -1
        void soundtrack.play(current,0,clock.rate).then(startedAt=>{
          if (startedAt === undefined || stopped || playback !== playbackSequence.current) return
          clock = {...clock, startedAt, startFrame:0}
          playbackClock.current = clock
          timer = requestAnimationFrame(tick)
        }).catch(failure=>{
          if (!stopped && playback === playbackSequence.current) {stopPlayback();setError(errorText(failure))}
        })
        return
      }
      if (position.ended) {
        stopPlayback()
        void run(()=>renderPreview(current,position.frame,++previewSequence.current))
        return
      }
      timer = requestAnimationFrame(tick)
    }
    timer = requestAnimationFrame(tick); return () => { stopped = true; cancelAnimationFrame(timer) }
  }, [playing])
  const [picking,setPicking]=useState(false)
  const [format, setFormat] = useState<'mp4' | 'png'>()
  const exporting = useRef(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const versionTrigger = useRef<HTMLButtonElement | null>(null)
  const showVersions = (trigger: HTMLButtonElement, sourceRevision?: number) => {
    if (!doc) return
    versionTrigger.current = trigger
    stopPlayback()
    setVersions([])
    setVersionsOpen(true)
    void run(async () => {
      await controller.prepare()
      const list = await api.versions(doc.id)
      if (controller.getSnapshot().document?.id !== doc.id) return
      const matches = list.filter(item => item.animationId === doc.id &&
        (sourceRevision === undefined || item.revision === sourceRevision))
      if (!matches.length) throw new Error(t('暂时没有可查看的版本。', 'No versions available.'))
      setVersions(matches)
    })
  }
  useEffect(() => {
    if (!doc) return
    setPicking(false)
    setFormat(undefined)
    setVersionsOpen(false)
    if(isRemotionSource(doc.content.source)) return
    const sequence = ++previewSequence.current
    void renderPreview(doc, 0, sequence).catch(failure => {
      if (alive.current && sequence === previewSequence.current) setError(errorText(failure))
    })
  }, [doc?.id])
  const kindLabel = (kind: AnimationLayer['kind']) => ({
    text: t('文字','Text'), shape: t('形状','Shape'), code: t('代码','Code'), image: t('图片','Image'), video: t('视频','Video')
  })[kind]
  if (!content || !doc) return <div className="animation-empty">{t('正在读取动画工程…', 'Loading animation…')}</div>
  const edit = (change: (value: AnimationContent) => AnimationContent) => { stopPlayback(); controller.edit(change) }
  const seek = (nextFrame: number) => { stopPlayback(); setFrame(nextFrame); void run(() => makePreview(nextFrame)) }
  const restoreVersion = async (sourceRevision: number) => {
    stopPlayback()
    await controller.prepare()
    const current = controller.getSnapshot().document
    if (!current || current.id !== doc.id) throw new Error(t('当前动画已切换。', 'Animation changed.'))
    const restored = await api.restore({ operationId: crypto.randomUUID(), animationId: current.id,
      expectedRevision: current.revision, sourceRevision, editorId: controller.editorId })
    if (restored.id !== current.id || restored.revision <= current.revision) {
      throw new Error(t('恢复结果尚未确认，请核对工程版本。', 'Check the version history to confirm restoration.'))
    }
    if (!alive.current || controller.getSnapshot().document?.id !== current.id) return
    await controller.open(current.id)
    setVersionsOpen(false)
    setSelected(undefined)
    setPreview(undefined)
    seek(0)
  }
  const showInspector = !focus && inspectorOpen && (!narrow || panel==='parameters')
  const showLayers = !focus && layersOpen && (!narrow || panel==='layers')
  const select = (id:string|undefined) => {
    setSelected(id)
    if (id) {setInspectorOpen(true); setPanel('parameters')}
  }
  const addLayer = (kind: AnimationLayer['kind'], assetId?: string, startFrame=0) => {
    if (content.layers.length>=128 || (kind==='code' && content.source===REMOTION_TITLE)) return
    const id = crypto.randomUUID()
    const asset = content.assets.find(item=>item.id===assetId)
    const next: AnimationLayer = {
      id, name: asset?.name.slice(0,180) || kindLabel(kind), kind, visible:true, startFrame, endFrame:content.frameCount,
      transform: { ...DEFAULT_TRANSFORM, x:content.width/2, y:content.height/2 }, text:t('新的文字','New text'),
      color:kind==='shape'?'#82acdf':'#ffffff', width:content.width*0.6, height:Math.max(1,content.height*0.4),
      fontSize:Math.max(12,Math.round(content.height/14)), keyframes:{}, ...(assetId ? {assetId} : {})
    }
    edit(value=>({...value,layers:[...value.layers,next]}))
    select(id)
    setSourceOpen(kind==='code')
  }
  const addAsset = (id:string, at?:number) => {
    const asset = content.assets.find(item=>item.id===id)
    if (!asset) return
    if (asset.mimeType.startsWith('audio/')) {
      if (content.audio.length>=32) return
      const startFrame = at ?? frame, track = crypto.randomUUID()
      edit(value=>({...value,audio:[...value.audio,{id:track,assetId:id,startFrame,trimStartSeconds:0,durationFrames:value.frameCount-startFrame,volume:1}]}))
      select(track)
    } else addLayer(asset.mimeType.startsWith('video/')?'video':'image',id,at)
    if (at !== undefined) setFrame(at)
  }
  const dropAsset = (e:React.DragEvent) => {
    if (!e.dataTransfer.types.includes(assetTransfer)) return
    const target = (e.target as HTMLElement).closest('.animation-viewport,.animation-timeline')
    if (!target) return
    e.preventDefault()
    e.dataTransfer.dropEffect='copy'
    if (e.type!=='drop') return
    const bounds=target.querySelector('.atl-ruler')?.getBoundingClientRect()
    const at=bounds ? Math.max(0,Math.min(content.frameCount-1,Math.floor((e.clientX-bounds.left)/bounds.width*content.frameCount))) : undefined
    addAsset(e.dataTransfer.getData(assetTransfer),at)
  }
  const exportAnimation = async (format: 'mp4' | 'png') => {
    if (exporting.current) return
    exporting.current = true
    stopPlayback(); setWorking(true); setFormat(undefined)
    try { await controller.prepare(); const current = controller.getSnapshot().document!; const result = await api.compile({ animationId: current.id, expectedRevision: current.revision }); setCompiled(result); if (!result.ok) { setSourceOpen(true); throw new Error(t('编译未通过，请检查高级设置。','Compilation failed. Review advanced settings.')) } await api.render({ operationId: crypto.randomUUID(), animationId: current.id, expectedRevision: current.revision, format, ...(format === 'png' ? { frame } : {}), editorId: controller.editorId }); setRenders(await api.renders(current.id)) } finally { exporting.current = false; setWorking(false) }
  }
  const importAsset = async () => { stopPlayback(); await controller.prepare(); const current = controller.getSnapshot().document!; const updated = await api.importAsset({ animationId: current.id, expectedRevision: current.revision, operationId: crypto.randomUUID(), editorId: controller.editorId }); await controller.open(updated.id) }
  const offer = {
    work:{kind:'animation' as const,id:doc.id}, revision:()=>controller.getSnapshot().document?.revision,
    release:async()=>{stopPlayback();await controller.close()},
    onRevision:(revision:number)=>{
      // Show the confirmed first frame without taking the manual editing lease.
      const sequence = ++previewSequence.current
      setFrame(0)
      void renderPreview({id:doc.id,revision,content:doc.content},0,sequence).catch(failure=>{
        if (alive.current && sequence===previewSequence.current) setError(errorText(failure))
      })
    },
    onReturn:async()=>{
      try {
        await controller.open(doc.id)
        const fresh=controller.getSnapshot().document
        if (fresh?.revision!==doc.revision) {
          setSelected(undefined)
          setFrame(0)
          setPreview(undefined)
          setCompiled(undefined)
          if (fresh && !isRemotionSource(fresh.content.source)) void run(()=>renderPreview(fresh,0,++previewSequence.current))
        }
      } catch (failure) { setError(errorText(failure)); throw failure }
    },
  }
  const onKeyboard = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || state.composing || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
    const interactive=(event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true],[role=slider],[role=separator]')
    if (!interactive && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key==='Escape') { if (focus) setFocus(false); else setSelected(undefined); return }
      if (event.key===' ' && !(event.target as HTMLElement).closest('button')) {event.preventDefault(); if (!event.repeat) togglePlayback(); return}
      if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
        event.preventDefault(); seek(Math.max(0,Math.min(content.frameCount-1,frame+(event.key==='ArrowLeft'?-1:1))))
        return
      }
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void run(() => controller.prepare()) }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !interactive) { event.preventDefault(); stopPlayback(); if (event.shiftKey) controller.redo(); else controller.undo() }
  }
  return <section ref={editor} onDragOver={dropAsset} onDrop={dropAsset} className="animation-editor" data-testid="animation-editor" onKeyDown={onKeyboard} onCompositionStart={() => controller.composing(true)} onCompositionEnd={() => controller.composing(false)}>
    <header className="animation-header"><div className="animation-actions"><button type="button" onClick={() => { stopPlayback(); void run(onBack) }}><ArrowLeft size={16} />{backToSource ? t('返回来源', 'Back to source') : t('返回动画列表', 'Back to animations')}</button><input className="animation-title" aria-label={t('动画名称', 'Animation title')} value={content.title} maxLength={180} onChange={(event) => edit((value) => ({ ...value, title: event.target.value }))} /><span className="animation-muted">{state.saving ? t('保存中…','Saving…') : state.dirty ? ` · ${t('未保存', 'Unsaved')}` : ` · ${t('已保存', 'Saved')}`}</span></div><div className="animation-actions"><button type="button" aria-label={t('撤销', 'Undo')} onClick={() => { stopPlayback(); controller.undo() }}><Undo2 size={15} /></button><button type="button" aria-label={t('重做', 'Redo')} onClick={() => { stopPlayback(); controller.redo() }}><Redo2 size={15} /></button><ToolAgentButton {...offer} disabled={working||state.composing}/><button type="button" disabled={state.saving} onClick={() => { void run(() => controller.prepare()) }}><Save size={15} />{t('保存', 'Save')}</button><button type="button" disabled={working || state.composing} onClick={event => showVersions(event.currentTarget)}><History size={15} />{t('版本', 'Versions')}</button><button type="button" className="primary-button" disabled={working || state.composing} onClick={() => { stopPlayback(); setFormat('mp4') }}><Film size={15} />{t('导出视频', 'Render video')}</button></div></header>
    {error || state.error ? <div className="animation-error" role="alert">{error ?? state.error}{state.error ? <button type="button" onClick={() => { void run(() => controller.prepare()) }}>{t('重试保存', 'Retry save')}</button> : null}{state.error ? <button type="button" onClick={() => { void run(() => controller.saveCopyAndOpen()) }}>{t('另存为新工程', 'Save as a new project')}</button> : null}</div> : null}
    <div className="animation-workbench" style={{gridTemplateRows:'minmax(230px,1fr) 10px minmax(142px,'+split+'%)'}}>
    <div className="animation-editor-body" data-layers={showLayers} data-inspector={showInspector}>
      <aside className="animation-side animation-layer-panel" hidden={!showLayers}>
        <AnimationLayers key={doc.id} content={content} language={language} selected={selected} onSelect={select} onEdit={edit} onAdd={addLayer} onAsset={addAsset}
          onSample={()=>{edit(value=>withRemotionScene(value,walkingDuck));setSourceOpen(true)}}>
          <button type="button" disabled={working} onClick={() => { void run(importAsset) }}><Upload size={14} />{content.source === REMOTION_TITLE ? t('导入音频', 'Import audio') : t('导入本地素材', 'Import original')}</button>
      {library && <button type="button" data-animation-library disabled={working || state.composing} onClick={()=>{stopPlayback();setVersionsOpen(false);setPicking(true)}}>
        <Library size={14}/>{t('从素材库添加','Add from assets')}
      </button>}
      {picking && library && <AnimationLibraryPicker key={doc.id} library={library} language={language} audioOnly={content.source===REMOTION_TITLE}
        onClose={()=>setPicking(false)} onChoose={async selection=>{
          await controller.prepare()
          const current=controller.getSnapshot().document
          if (!current || current.id!==doc.id) throw new Error('Animation changed')
          const updated=await api.importAsset({animationId:current.id,expectedRevision:current.revision,
            operationId:crypto.randomUUID(),editorId:controller.editorId,selection})
          if (alive.current && controller.getSnapshot().document?.id===current.id) await controller.open(updated.id)
        }}/>}
        </AnimationLayers>
      </aside>
      <main className="animation-stage-column" data-source={sourceOpen && content.source!==REMOTION_TITLE}>
        <div className="animation-preview-toolbar">
          <button type="button" aria-pressed={showLayers} title={t('图层与素材','Layers and assets')} aria-label={t('图层与素材','Layers and assets')}
            onClick={()=>{setPanel('layers');setLayersOpen(!showLayers);setFocus(false)}}><PanelLeft size={15}/></button>
          <button type="button" title={t('预览当前帧','Preview frame')} aria-label={t('预览当前帧','Preview frame')} onClick={()=>seek(frame)}><RefreshCw size={14}/></button>
          <button type="button" disabled={working} onClick={() => { stopPlayback(); setFormat('png') }}>PNG</button>
          <button type="button" disabled={content.source===REMOTION_TITLE} aria-pressed={sourceOpen} onClick={()=>{setSourceOpen(!sourceOpen);stopPlayback()}}>
            <Code2 size={15}/>{content.source===REMOTION_TITLE?'Remotion':t('高级设置','Advanced')}
          </button>
          <button type="button" className="animation-format-button" aria-expanded={showInspector} title={t('画幅与参数','Size and properties')}
            onClick={()=>{setInspectorOpen(!showInspector);setFocus(false);setPanel(showInspector?'layers':'parameters')}}>
            <SlidersHorizontal size={14}/>{content.width} × {content.height} · {content.fps} fps
          </button>
        </div>
        <AnimationStage key={doc.id} content={content} selected={selected} frame={frame} language={language} preview={preview}
          playback={playing || startingPlayback} refresh={state.dirty || preview?.revision!==doc.revision || preview.frame!==frame}
          focus={focus} onFocus={()=>setFocus(!focus)} onSelect={select}
          onChange={changed=>edit(value=>({...value,layers:value.layers.map(item=>item.id===changed.id?changed:item)}))}/>
        <p className="animation-preview-facts">{t('帧','Frame')} {frame}</p>
        <AnimationTransport frame={frame} frameCount={content.frameCount} fps={content.fps} language={language} playing={playing}
          startingPlayback={startingPlayback} onToggle={togglePlayback} onSeek={seek} loop={loop} onLoop={value=>{repeat.current=value;setLoop(value)}}
          rate={rate} onRate={speed=>{setRate(speed);if (playing || startingPlayback) {stopPlayback();void startPlayback(speed)}}}
          volume={volume} onVolume={value=>{setVolume(value);soundtrack.setVolume(value)}}/>
            {sourceOpen && content.source!==REMOTION_TITLE ? <div className="animation-source">{selectedFile && files ? <FormSelect value={selectedFile.path} aria-label={t('源码文件','Source file')} onChange={event=>setActiveFile(event.target.value)}>{files.map(file=><option key={file.path} value={file.path}>{file.path}</option>)}</FormSelect> : <label htmlFor={`animation-source-${instance}`}>{t('TypeScript / JavaScript 源码', 'TypeScript / JavaScript source')}</label>}<div className="animation-code-editor"><pre aria-hidden="true">{code.split('\n').map((_line, index) => index + 1).join('\n')}</pre><textarea id={`animation-source-${instance}`} ref={source} spellCheck={false} value={code} onChange={(event) => edit(value=>editAnimationSource(value,selectedFile ? patchSceneFiles(value.source,[{path:selectedFile.path,source:event.target.value}]) : event.target.value))} onKeyDown={(event) => { if (event.key === 'Tab') { event.preventDefault(); const field = event.currentTarget, start = field.selectionStart, end = field.selectionEnd; const next = code.slice(0, start) + '  ' + code.slice(end); edit(value=>editAnimationSource(value,selectedFile ? patchSceneFiles(value.source,[{path:selectedFile.path,source:next}]) : next)); requestAnimationFrame(() => { field.selectionStart = field.selectionEnd = start + 2 }) } }} /></div><p className="animation-muted">{isRemotionSource(content.source)?t('Remotion TSX · 定义 Scene 或导出一个组件，支持从 react 和 remotion 引用内置功能。','Remotion TSX · Define Scene or export one component. Bundled react and remotion imports are supported.'):t('Canvas 使用 render(context)。Remotion 以 // @remotion 开头，下一行定义 function Scene({values, assets})。','Use render(context) for Canvas. For Remotion start with // @remotion and define function Scene({values, assets}) on the next line.')}</p>{compiled?.diagnostics.map((diagnostic, index) => <button type="button" className="animation-diagnostic" key={index} onClick={() => { const start = code.split('\n').slice(0, diagnostic.line - 1).reduce((length, line) => length + line.length + 1, 0) + diagnostic.column - 1; source.current?.focus(); source.current?.setSelectionRange(start, start + 1) }}>{diagnostic.line}:{diagnostic.column} · {diagnostic.message}</button>)}</div> : null}
      {renders.length > 0 && <div className="animation-outputs">
        <h2>{t('渲染与成果', 'Renders and outputs')}</h2>
        {renders.filter(result => result.animationId === doc.id).map(result => <article key={result.id} data-render-state={result.state}>
          <div>
            <strong>{result.format.toUpperCase()} · {new Date(result.createdAt).toLocaleString(language)}</strong>
            <span>{animationRenderStatusLabel(result.state, language)} · {result.completedFrames}/{result.totalFrames}</span>
            {result.error && <small role="status">{result.error}</small>}
          </div>
          {result.state === 'succeeded' ? <div className="animation-actions">
            <button type="button" onClick={() => void run(() => api.exportFile(result.id))}>{t('保存到本地', 'Save file')}</button>
            {onAdopt && <button type="button" onClick={() => void run(() => onAdopt(result))}>{t('采用成果', 'Use output')}</button>}
            {result.sourceRevision !== doc.revision && <button type="button" disabled={working || state.composing}
              onClick={event => showVersions(event.currentTarget, result.sourceRevision)}>{t('查看源版本', 'View source version')}</button>}
          </div> : !['failed', 'cancelled'].includes(result.state) &&
            <RenderCancellation key={String(result.state === 'interrupted')} result={result} api={api} language={language} />}
        </article>)}
      </div>}
      </main>
      <aside className="animation-side animation-inspector" hidden={!showInspector}>
        <AnimationInspector key={doc.id} content={content} selected={selected} language={language} frame={frame} onEdit={edit}
          onSeek={seek} onSelect={select} onClose={()=>{setInspectorOpen(false);setPanel('layers')}}
          onResize={count=>{edit(value=>resizeAnimationTimeline(value,count));setFrame(Math.min(frame,count-1))}}/>
      </aside>
    </div>
    <div className="animation-split" role="separator" aria-orientation="horizontal" tabIndex={0} aria-label={t('调整时间轴高度','Resize timeline')}
      aria-valuemin={18} aria-valuemax={55} aria-valuenow={split} onDoubleClick={()=>setSplit(29)}
      onKeyDown={e=>{if (e.key==='ArrowDown' || e.key==='ArrowUp') {e.preventDefault();setSplit(Math.max(18,Math.min(55,split+(e.key==='ArrowUp'?2:-2))))}}}
      onPointerDown={e=>{if(e.button===0)e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e=>{
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const {bottom,height}=e.currentTarget.parentElement!.getBoundingClientRect()
        setSplit(Math.max(18,Math.min(55,Math.round(100*(bottom-e.clientY)/height))))
      }}/>
    <AnimationTimeline key={doc.id} content={content} selected={selected} language={language} frame={frame} onSelect={select}
      onSeek={seek} onEdit={edit} getAudioBuffer={id=>soundtrack.getAudioBuffer(doc,id)}/>
    </div>
    {format && <ModalSurface open portal labelledBy={instance+'-output'} backdropClassName="modal-backdrop" surfaceClassName="animation-output-dialog" onClose={()=>setFormat(undefined)}>
      <h2 id={instance+'-output'}>{format === 'mp4' ? t('导出视频','Render video') : t('导出当前帧','Render current frame')}</h2>
      <p>{content.title} · {format.toUpperCase()} · {content.width} × {content.height}</p>
      <p>{format === 'mp4' ? (content.frameCount / content.fps).toFixed(2) + ' s · ' + content.fps + ' fps' : t('帧 ','Frame ') + frame}</p>
      <p>{t('渲染结果保存在当前动画的成果列表。完成后可选择本地保存位置。','The render will appear in this animation’s outputs. Choose a local file location after rendering.')}</p>
      <footer><button type="button" className="ghost-button" onClick={()=>setFormat(undefined)}>{t('取消','Cancel')}</button>
        <button type="button" className="primary-button" disabled={working || state.composing} onClick={()=>void run(()=>exportAnimation(format))}>{t('开始渲染','Start render')}</button></footer>
    </ModalSurface>}
    {versionsOpen && <ModalSurface open portal labelledBy={instance+'-versions'} openerRef={versionTrigger}
      onClose={() => { if (!historyBusy) setVersionsOpen(false) }} backdropClassName="modal-backdrop" surfaceClassName="animation-output-dialog animation-history">
      <div className="animation-section-heading"><h2 id={instance+'-versions'}>{t('工程版本', 'Project versions')}</h2>
        <button type="button" disabled={historyBusy} aria-label={t('关闭版本', 'Close versions')} onClick={() => setVersionsOpen(false)}><X size={15} /></button>
      </div>
      {error && <p role="alert">{error}</p>}
      <AnimationHistory api={api} document={doc} versions={versions} renders={renders} language={language} busy={historyBusy} setBusy={setHistoryBusy}
        restore={restoreVersion}/>
    </ModalSurface>}
  </section>
}
