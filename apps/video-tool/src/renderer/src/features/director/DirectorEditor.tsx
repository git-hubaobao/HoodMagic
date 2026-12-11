import { directorCurrentPose, stageDirectorCameraPose, recordDirectorCameraPose, discardDirectorCameraPose, requireDirectorRecordedPose } from '../../../../shared/workbench/directorInteraction'
import type { DirectorReferenceReceipt } from '../../../../shared/workbench/director'
import { ActionMenu } from '../../components/ActionMenu'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { ArrowLeft, Box, Camera, Clapperboard, Grid2X2, Layers, Magnet, Move3D, Redo2, Rotate3D, Save, Scaling, SlidersHorizontal, Undo2, X } from 'lucide-react'
import type { DirectorExportRequest, DirectorObjectKind, DirectorSceneContent, DirectorTrajectoryView } from '../../../../shared/workbench/director'
import { evaluateDirectorObjectPosition } from '../../../../shared/workbench/directorMath'
import { DIRECTOR_OBJECT_KINDS } from '../../../../shared/workbench/director'
import { DIRECTOR_OBJECT_NAMES } from '../../../../shared/workbench/directorDefaults'
import type { VideoToolApi } from '../../../../shared/video'
import { NotificationCard, NotificationHost } from '../../app/NotificationHost'
import { useAppNotifications } from '../../app/useAppNotifications'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { DirectorDocumentController } from './DirectorDocumentController'
import { DirectorFieldRegistry, DirectorFieldScope, DirectorTextField } from './DirectorFields'
import { DirectorCameraInspector, DirectorObjectInspector, DirectorObjectList, DirectorOutputInspector } from './DirectorInspector'
import { DirectorJobsPanel } from './DirectorJobsPanel'
import { DirectorRecoveryPanel, DirectorVersionsDialog } from './DirectorRecoveryPanel'
import { DirectorTextureDialog } from './DirectorTextureDialog'
import { DirectorTimeline } from './DirectorTimeline'
import { DirectorViewport, type DirectorViewportHandle } from './DirectorViewport'
import { addDirectorObject, bindDirectorTarget, changeDirectorCamera, changeDirectorObject, deleteDirectorObject, directorImagePlaneScale, directorActiveCamera, directorActiveShot, directorPreset, directorTypingTarget, duplicateDirectorObject, snapDirectorObject, upsertDirectorKeyframe, type DirectorTransformMode } from './directorEditorActions'
import { directorCode, directorError, directorText, type DirectorLanguage } from './directorUi'
import { useDirectorMutation } from './useDirectorMutation'

export type DirectorEditorProps = Readonly<{ api: VideoToolApi; sceneId: string; language: DirectorLanguage; onBack(): Promise<void>; onPublished(receipt: DirectorReferenceReceipt): Promise<void>; onOpenScene(sceneId: string): Promise<void>; onOpenTarget(workspaceItemId: string): Promise<void> }>
export function DirectorEditor({ api, sceneId, language, onBack, onPublished, onOpenScene, onOpenTarget }: DirectorEditorProps) {
  const t = directorText(language), instanceId = useId()
  const notifications = useAppNotifications()
  const notificationSource = useMemo(() => ({ kind: 'workspace' as const, itemId: sceneId, sessionId: instanceId }), [sceneId, instanceId])
  const controller = useMemo(() => new DirectorDocumentController(sceneId, api), [api, sceneId])
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const fields = useMemo(() => new DirectorFieldRegistry(), [controller])
  useSyncExternalStore(fields.subscribe, fields.getSnapshot)
  const viewport = useRef<DirectorViewportHandle>(null)
  const [selectedId, setSelectedId] = useState<string>(), [tab, setTab] = useState<'object' | 'camera' | 'output'>('camera')
  const [frame, setFrame] = useState(0), [playing, setPlaying] = useState(false), [mode, setMode] = useState<DirectorTransformMode>('translate')
  const [cameraTool, setCameraTool] = useState<'orbit' | 'pan' | 'dolly'>('orbit')
  const [keyPreviews, setKeyPreviews] = useState<Record<number, string>>({})
  const [view, setView] = useState<'editor' | 'camera'>('editor'), [snap, setSnap] = useState(false), [helpers, setHelpers] = useState(true)
  const [error, setError] = useState<string>(), [jobs, setJobs] = useState(false), [versions, setVersions] = useState(false)
  const [textureTarget, setTextureTarget] = useState<{ objectId?: string }>(), [mobilePanel, setMobilePanel] = useState<'objects' | 'inspector' | undefined>()
  const [preparing, setPreparing] = useState(false), [dragging, setDragging] = useState(false)
  const lifetime = useMemo(() => ({ generation: 0, live: true }), [controller])
  const preparation = useRef<Promise<void> | undefined>(undefined), lastExport = useRef<DirectorExportRequest | undefined>(undefined)
  const latestFrame = useRef(frame); latestFrame.current = frame
  controller.preview = (scene) => { const frame = Math.min(scene.timeline.frameCount - 1, latestFrame.current); const dataUrl = viewport.current?.captureThumbnail(scene, frame); return dataUrl ? { frame, dataUrl } : undefined }
  const mutation = useDirectorMutation((request: DirectorExportRequest) => api.startDirectorExport(request), ['director_revision_conflict', 'director_reference_missing', 'director_frame_outside_shot', 'director_export_spec_invalid', 'director_scene_unavailable', 'director_scene_limit', 'director_export_queue_full', 'director_texture_memory_limit'])
  const report = (failure: unknown) => { if (lifetime.live) setError(directorCode(failure)) }
  const prepare = useRef<() => Promise<void>>(async () => {})
  prepare.current = async () => {
    setPlaying(false)
    fields.flush(); viewport.current?.finishGesture()
    if (preparation.current) await preparation.current
    const draft = controller.getSnapshot().draft
    if (draft) requireDirectorRecordedPose(draft)
    await controller.prepareLeave()
  }
  useEffect(() => {
    lifetime.live = true; lifetime.generation += 1
    const unregister = workspaceLeaveBarrier.register({ id: `director-document-${instanceId}`, prepare: async () => { try { await prepare.current() } catch (failure) { report(failure); throw failure } } })
    void controller.initialize().catch(report)
    return () => {
      unregister(); lifetime.live = false
      const generation = ++lifetime.generation
      // Development StrictMode reattaches before this microtask. An actual scene
      // change disposes only its captured controller, never the next scene owner.
      queueMicrotask(() => { if (generation === lifetime.generation) void controller.dispose().catch(() => { console.warn('[director] recovery_checkpoint_pending') }) })
    }
  }, [controller, instanceId, lifetime])
  const content = state.draft, position = content ? Math.max(0, Math.min(content.timeline.frameCount - 1, frame)) : 0
  const blocked = preparing || !!state.decisionPending || state.phase !== 'ready'
  const edit = (update: (scene: DirectorSceneContent) => DirectorSceneContent) => { controller.edit(update); setError(undefined) }
  const act = (action: () => void): boolean => {
    try { fields.flush(); viewport.current?.finishGesture(); action(); setError(undefined); return true }
    catch (failure) { report(failure); return false }
  }
  const run = (action: () => Promise<unknown> | void): void => { void Promise.resolve().then(action).catch(report) }
  const seek = (next: number) => {
    const scene = controller.getSnapshot().draft
    if (!scene || !Number.isSafeInteger(next) || next < 0 || next >= scene.timeline.frameCount) throw Object.assign(new Error('Invalid frame'), { code: 'director_number_invalid' })
    requireDirectorRecordedPose(scene)
    latestFrame.current = next
    setPlaying(false); setFrame(next)
  }
  useEffect(() => { if (content && frame >= content.timeline.frameCount) { setFrame(content.timeline.frameCount - 1); setPlaying(false) } }, [content?.timeline.frameCount])
  useEffect(() => {
    if (!playing || !content) return
    const shot = directorActiveShot(content), start = performance.now(), first = position < shot.firstFrame || position >= shot.lastFrame ? shot.firstFrame : position
    let animation = 0
    const tick = (now: number) => {
      const next = Math.min(shot.lastFrame, first + Math.floor((now - start) * content.timeline.fps / 1000))
      setFrame(next)
      if (next >= shot.lastFrame) setPlaying(false); else animation = requestAnimationFrame(tick)
    }
    const visibility = () => { if (document.hidden) setPlaying(false) }
    animation = requestAnimationFrame(tick); document.addEventListener('visibilitychange', visibility)
    return () => { cancelAnimationFrame(animation); document.removeEventListener('visibilitychange', visibility) }
  }, [playing, content?.activeShotId, content?.timeline.fps, content?.timeline.frameCount])
  useEffect(() => { if (content?.pendingCameraPose) { setFrame(content.pendingCameraPose.pose.frame); setTab('camera') } }, [content?.pendingCameraPose?.pose.frame])
  const select = (id: string | undefined) => act(() => { setPlaying(false); setSelectedId(id); if (id) setTab(id === (controller.getSnapshot().draft ? directorActiveCamera(controller.getSnapshot().draft!).id : undefined) ? 'camera' : 'object') })
  const duplicate = () => act(() => { if (!selectedId) return; const id = crypto.randomUUID(); edit((scene) => duplicateDirectorObject(scene, selectedId, id)); setSelectedId(id) })
  const remove = () => act(() => { if (!selectedId) return; edit((scene) => deleteDirectorObject(scene, selectedId)); setSelectedId(undefined) })
  const add = (kind: DirectorObjectKind) => act(() => {
    if (kind === 'image_plane') { setTextureTarget({}); return }
    const id = crypto.randomUUID(), place = viewport.current?.placementPoint() ?? [0, 0, 0]; edit((scene) => { const added = addDirectorObject(scene, kind, id, language); const object = added.objects.find((item) => item.id === id)!; return changeDirectorObject(added, id, { position: [place[0]!, object.position[1], place[2]!] }) }); setSelectedId(id); setTab('object'); setPlaying(false)
  })
  const save = () => run(async () => { fields.flush(); viewport.current?.finishGesture(); await controller.refreshPreview() })
  const startExport = (kind: 'video' | 'image', trajectory?: DirectorTrajectoryView) => {
    if (preparation.current || mutation.busy) return
    const notification = notifications.captureNotificationOperation(notificationSource)
    const task = (async () => {
      setPreparing(true); setPlaying(false); setError(undefined)
      try {
        if (!mutation.pending) {
          fields.flush(); viewport.current?.finishGesture()
          requireDirectorRecordedPose(controller.getSnapshot().draft!)
          const selectedFrame = latestFrame.current
          const scene = await controller.flush(), shot = directorActiveShot(scene.content)
          lastExport.current = { operationId: crypto.randomUUID(), sceneId, expectedRevision: scene.revision, shotId: shot.id, spec: directorPreset(scene.content), kind, ...(trajectory ? { trajectory } : {}), ...(kind === 'image' ? { imageFrame: selectedFrame } : {}) }
        }
        const accepted = await mutation.run(() => {
          if (!lastExport.current) throw Object.assign(new Error('Export request is unavailable.'), { code: 'director_export_unavailable' })
          return lastExport.current
        })
        if (lifetime.live) { notification.showToast(`${t('导出任务已接受', 'Export accepted')} · ${accepted.width} × ${accepted.height}`, undefined, 'success'); setJobs(true) }
      } catch (failure) { report(failure) }
      finally { if (lifetime.live) setPreparing(false) }
    })().finally(() => { if (preparation.current === task) preparation.current = undefined })
    preparation.current = task
  }
  const exportKeyframes = () => {
    if (preparation.current || preparing) return
    const notification = notifications.captureNotificationOperation(notificationSource)
    const task = (async () => {
      setPreparing(true); setPlaying(false)
      try {
        fields.flush(); viewport.current?.finishGesture(); requireDirectorRecordedPose(controller.getSnapshot().draft!)
        const scene = await controller.flush(), shot = directorActiveShot(scene.content)
        const result = await api.exportDirectorKeyframes({ operationId: crypto.randomUUID(), sceneId, expectedRevision: scene.revision, shotId: shot.id, spec: directorPreset(scene.content), kind: 'image' })
        if (lifetime.live && !result.cancelled) notification.showToast(t('关键帧 PNG 已导出', 'Keyframe PNGs exported') + ' · ' + result.count, undefined, 'success')
      } catch (failure) { report(failure) }
      finally { if (lifetime.live) setPreparing(false) }
    })().finally(() => { if (preparation.current === task) preparation.current = undefined })
    preparation.current = task
  }
  const play = (value: boolean) => { if (value && controller.getSnapshot().draft) requireDirectorRecordedPose(controller.getSnapshot().draft!); setPlaying(value) }
  const record = () => act(() => edit((scene) => recordDirectorCameraPose(scene, position)))
  useEffect(() => {
    if (!content || state.phase !== 'ready' || dragging || playing) return
    let live = true, attempts = 0, timer: ReturnType<typeof setTimeout>
    setKeyPreviews({})
    const capture = () => {
      const previews: Record<number, string> = {}
      try { for (const key of directorActiveCamera(content).keyframes) previews[key.frame] = viewport.current!.captureThumbnail(content, key.frame, 112); if (live) setKeyPreviews(previews) }
      catch { if (live && ++attempts < 20) timer = setTimeout(capture, 500) }
    }
    timer = setTimeout(capture, 200)
    return () => { live = false; clearTimeout(timer) }
  }, [content, state.phase, dragging, playing])
  const keydown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || directorTypingTarget(event.target) || blocked) return
    const modifier = event.ctrlKey || event.metaKey, key = event.key.toLowerCase()
    if (modifier && key === 's') { event.preventDefault(); save() }
    else if (modifier && (key === 'z' || key === 'y')) { event.preventDefault(); act(() => { setPlaying(false); if (key === 'y' || event.shiftKey) controller.redo(); else controller.undo() }) }
    else if (modifier && key === 'd') { event.preventDefault(); duplicate() }
    else if (!modifier && !event.altKey && ['w', 'e', 'r', 'f', 'v'].includes(key)) { event.preventDefault(); act(() => { if (key === 'f') viewport.current?.focus(selectedId); else if (key === 'v') setView((view) => view === 'editor' ? 'camera' : 'editor'); else setMode(key === 'w' ? 'translate' : key === 'e' ? 'rotate' : 'scale') }) }
    else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove() }
    else if (event.key === 'Escape') { event.preventDefault(); viewport.current?.cancelGesture(); select(undefined) }
    else if (event.code === 'Space' && event.target instanceof HTMLCanvasElement) { event.preventDefault(); act(() => play(!playing)) }
  }
  const object = content?.objects.find((object) => object.id === selectedId), shot = content ? directorActiveShot(content) : undefined
  const enabledEditing = !blocked && !dragging
  const editing = content ? { content, disabled: !enabledEditing, language, edit, act } : undefined
  return <DirectorFieldScope fields={fields} error={report}><section className="director-editor" data-scene-id={sceneId} data-phase={state.phase} data-dirty={state.dirty || fields.hasDraft() || !!content?.pendingCameraPose} onKeyDown={keydown}>
    <header className="director-editor-header"><button type="button" className="director-back" onClick={() => run(onBack)} aria-label={t('返回场景列表', 'Back to scenes')}><ArrowLeft size={17} /></button><div className="director-editor-heading"><span>DIRECTOR</span>{content && state.phase === 'ready' ? <DirectorTextField label={t('场景名称', 'Scene title')} className="director-title-field" value={content.title} disabled={blocked} onCommit={(title) => edit((scene) => ({ ...scene, title }))} /> : <h1>{state.scene?.content.title ?? t('导演台', 'Director')}</h1>}</div>
      <div className="director-header-tools"><button type="button" aria-label={t('撤销', 'Undo')} title="Ctrl+Z" disabled={!state.canUndo || !enabledEditing} onClick={() => act(() => controller.undo())}><Undo2 size={15} /></button><button type="button" aria-label={t('重做', 'Redo')} title="Ctrl+Shift+Z" disabled={!state.canRedo || !enabledEditing} onClick={() => act(() => controller.redo())}><Redo2 size={15} /></button><button type="button" disabled={blocked || state.saving} onClick={save}><Save size={14} />{t('保存', 'Save')}</button><ActionMenu className="director-export-menu" icon={null} appearance="primary" label={t('导出', 'Export')} items={[
        { id: 'video', label: t('运镜视频', 'Camera motion video'), disabled: blocked, onSelect: () => startExport('video') },
        { id: 'still', label: t('当前关键帧', 'Current keyframe'), disabled: blocked || mutation.pending || !shot || position < shot.firstFrame || position > shot.lastFrame, onSelect: () => startExport('image') },
        { id: 'keys', label: t('全部关键帧', 'All keyframes'), disabled: blocked || mutation.pending, onSelect: exportKeyframes },
        ...(['side', 'top', 'editor'] as const).map((kind, index) => ({ id: kind, label: [t('侧式轨迹图', 'Side trajectory image'), t('俯视轨迹图', 'Top trajectory image'), t('当前视角轨迹图', 'Current view trajectory image')][index]!, disabled: blocked || mutation.pending, onSelect: () => startExport('image', kind === 'editor' ? { kind, position: viewport.current!.captureView().position, target: viewport.current!.captureView().target } : { kind }) })),
      ]} /><ActionMenu className="director-more-actions" iconOnly label={t('更多场景操作', 'More scene actions')} items={[
        { id: 'versions', label: t('场景版本', 'Scene versions'), disabled: blocked || state.saving, onSelect: () => run(async () => { fields.flush(); setPlaying(false); await controller.loadVersions(); setVersions(true) }) },
        { id: 'exports', label: t('导出任务', 'Exports'), onSelect: () => act(() => { setPlaying(false); setJobs(true) }) },
      ]} /></div>
    </header>
    {notifications.notifications.map((notification) => <NotificationHost key={notification.id} source={notification.source}><NotificationCard announcementId={notification.id} message={notification.message} error={notification.error} kind={notification.kind} closeLabel={t('关闭通知', 'Dismiss notification')} onDismiss={() => notifications.dismissNotification(notification)} /></NotificationHost>)}
    {error ?? state.errorCode ?? mutation.error ? <div className="director-editor-error" role="alert"><span>{directorError(error ?? state.errorCode ?? mutation.error, language)}</span>{state.errorCode ? <button type="button" disabled={state.saving} onClick={() => run(() => controller.retryPendingAction())}>{t('重试未确认操作', 'Retry pending action')}</button> : null}{state.errorCode === 'director_revision_conflict' || state.errorCode === 'director_recovery_conflict' ? <button type="button" disabled={preparing || state.saving || state.decisionPending || !state.scene} onClick={() => run(async () => { fields.flush(); setPlaying(false); await controller.reviewRecovery() })}>{t('检查冲突副本', 'Review conflicting copies')}</button> : null}<button type="button" aria-label={t('收起提示', 'Dismiss message')} onClick={() => { setError(undefined); mutation.clearError() }}><X size={14} /></button></div> : null}
    {state.phase === 'loading' ? <div className="director-empty" role="status"><Clapperboard size={32} /><p>{t('正在读取场景与恢复副本…', 'Loading scene and recovery copies…')}</p></div> : state.phase === 'error' ? <div className="director-empty"><Clapperboard size={32} /><h2>{t('场景暂时无法打开', 'Scene unavailable')}</h2><p>{directorError(state.errorCode, language)}</p><button type="button" onClick={() => run(() => controller.initialize())}>{t('重新读取', 'Read again')}</button></div> : state.phase === 'recovery' ? <DirectorRecoveryPanel state={state} controller={controller} language={language} run={run} /> : content && editing ? <>
      <div className="director-editor-body" data-mobile-panel={mobilePanel ?? ''}>
        <aside className="director-objects-pane"><header><h2>{t('摆放场景', 'Arrange scene')}</h2><button type="button" className="director-mobile-close" aria-label={t('关闭对象面板', 'Close object panel')} onClick={() => act(() => setMobilePanel(undefined))}><X size={15} /></button></header><div className="director-palette">{(['person', 'box', 'sphere', 'floor', 'wall'] as const).map((kind) => <button key={kind} type="button" disabled={!enabledEditing || content.objects.length >= 256} onClick={() => add(kind)}><Box size={13} /><span>{DIRECTOR_OBJECT_NAMES[kind][language === 'zh' ? 0 : 1]}</span></button>)}</div><details className="director-more-models"><summary>{t('更多模型', 'More models')}</summary><div className="director-palette">{DIRECTOR_OBJECT_KINDS.filter((kind) => !['person', 'box', 'sphere', 'floor', 'wall'].includes(kind)).map((kind) => <button key={kind} type="button" disabled={!enabledEditing} onClick={() => add(kind)}>{DIRECTOR_OBJECT_NAMES[kind][language === 'zh' ? 0 : 1]}</button>)}</div></details><button type="button" className="director-camera-select" aria-pressed={selectedId === directorActiveCamera(content).id} onClick={() => select(directorActiveCamera(content).id)}><Camera size={16} />{t('摄像机', 'Camera')}</button><DirectorObjectList {...editing} selectedId={selectedId} onSelect={(id) => { select(id) }} onFocus={(id) => act(() => viewport.current?.focus(id))} /></aside>
        <div className="director-stage"><div className="director-stage-toolbar"><div className="director-inline-actions"><button className="director-objects-toggle" type="button" aria-pressed={mobilePanel === 'objects'} onClick={() => act(() => setMobilePanel((value) => value === 'objects' ? undefined : 'objects'))}><Layers size={14} /><span className="selection-label">{t('对象', 'Objects')}</span></button>{(['translate', 'rotate', 'scale'] as const).map((value) => <button key={value} type="button" aria-label={value === 'translate' ? t('移动工具', 'Move tool') : value === 'rotate' ? t('旋转工具', 'Rotate tool') : t('缩放工具', 'Scale tool')} title={value === 'translate' ? 'W' : value === 'rotate' ? 'E' : 'R'} aria-pressed={mode === value} disabled={blocked} onClick={() => act(() => setMode(value))}><span className="selection-label">{value === 'translate' ? <Move3D size={16} /> : value === 'rotate' ? <Rotate3D size={16} /> : <Scaling size={16} />}{value === 'translate' ? t('移动', 'Move') : value === 'rotate' ? t('旋转', 'Rotate') : t('缩放', 'Scale')}</span></button>)}<button type="button" aria-label={t('变换吸附', 'Transform snapping')} aria-pressed={snap} disabled={blocked} onClick={() => act(() => setSnap((value) => !value))}><span className="selection-label"><Magnet size={15} /></span></button><button type="button" aria-label={t('辅助线', 'Scene helpers')} aria-pressed={helpers} onClick={() => act(() => setHelpers((value) => !value))}><span className="selection-label"><Grid2X2 size={15} /></span></button></div><div className="director-inline-actions"><button type="button" aria-pressed={view === 'camera'} onClick={() => act(() => { setView((value) => value === 'editor' ? 'camera' : 'editor'); setSelectedId(directorActiveCamera(content).id); setTab('camera') })}><Camera size={14} /><span className="selection-label">{view === 'camera' ? t('观察场景', 'Observe scene') : t('调整镜头', 'Adjust camera')}</span></button><button className="director-inspector-toggle" type="button" aria-pressed={mobilePanel === 'inspector'} onClick={() => act(() => setMobilePanel((value) => value === 'inspector' ? undefined : 'inspector'))}><SlidersHorizontal size={14} /><span className="selection-label">{t('属性', 'Inspector')}</span></button></div></div>
          {view === 'camera' ? <div className="director-camera-tools">{(['orbit', 'pan', 'dolly'] as const).map((tool, index) => <button type="button" key={tool} aria-pressed={cameraTool === tool} onClick={() => act(() => setCameraTool(tool))}>{[t('环绕', 'Orbit'), t('平移', 'Pan'), t('推近拉远', 'Dolly')][index]}</button>)}</div> : null}
          {content.pendingCameraPose ? <div className="director-pending-pose" role="status"><span>{t('当前机位待记录', 'Camera pose not recorded')} · {(position / content.timeline.fps).toFixed(2)} s</span><button type="button" className="primary-button" onClick={record}>{t('记录机位', 'Record camera pose')}</button><button type="button" onClick={() => act(() => edit(discardDirectorCameraPose))}>{t('放弃本次机位', 'Discard pending pose')}</button></div> : null}
          <DirectorViewport ref={viewport} language={language} state={{ content, frame: position, selectedId, mode, view, cameraTool, snap, helpers, disabled: blocked }} callbacks={{ adjustCamera: () => { act(() => { setView('camera'); setSelectedId(directorActiveCamera(content).id); setTab('camera') }) }, readTexture: async (asset) => {
            const result = await api.readDirectorTexture(asset)
            return result
          }, cameraTransform: (pose) => { fields.flush(); edit((scene) => stageDirectorCameraPose(scene, position, pose)) }, select: (id) => { select(id) }, gesture: (active) => { setDragging(active); if (active) setPlaying(false) }, error: report, transform: (id, before, patch) => {
            fields.flush()
            const current = controller.getSnapshot().draft?.objects.find((object) => object.id === id)
            if (!current || JSON.stringify(current) !== JSON.stringify(before)) throw Object.assign(new Error('The captured object changed.'), { code: 'director_revision_conflict' })
            edit((scene) => changeDirectorObject(scene, id, patch, position))
          } }} />
        </div>
        <aside className="director-inspector-pane"><div className="director-inspector-tabs">{(['object', 'camera', 'output'] as const).map((value) => <button key={value} type="button" aria-pressed={tab === value} disabled={!enabledEditing} onClick={() => act(() => setTab(value))}><span className="selection-label">{value === 'object' ? t('对象', 'Object') : value === 'camera' ? t('机位', 'Camera') : t('画面', 'Output')}</span></button>)}<button type="button" className="director-mobile-close" aria-label={t('关闭属性面板', 'Close inspector')} onClick={() => act(() => setMobilePanel(undefined))}><X size={15} /></button></div><div className="director-inspector-scroll">
          {tab === 'object' ? <DirectorObjectInspector key={selectedId ?? 'empty'} {...editing} object={object} frame={position} onSeek={seek} onFocus={() => act(() => viewport.current?.focus(selectedId))} onDuplicate={() => { duplicate() }} onDelete={() => { remove() }} onGround={() => act(() => { if (!object) return; const offset = viewport.current!.groundOffset(object.id), at = evaluateDirectorObjectPosition(object, position); edit((scene) => changeDirectorObject(scene, object.id, { position: [at[0], at[1] + offset, at[2]] }, position)) })} onSnap={() => act(() => { if (selectedId) edit((scene) => snapDirectorObject(scene, selectedId, 0.25, position)) })} onChooseTexture={() => act(() => { if (selectedId) setTextureTarget({ objectId: selectedId }) })} /> : tab === 'camera' ? <DirectorCameraInspector {...editing} frame={position} onSeek={seek} onUseView={() => act(() => { const pose = viewport.current!.captureView(); edit((scene) => stageDirectorCameraPose(scene, position, pose)) })} onTargetObject={(id) => act(() => { const target = viewport.current!.objectCenter(id); edit((scene) => { const camera = directorActiveCamera(scene); const unbound = camera.targetObjectId ? bindDirectorTarget(scene, camera.id, undefined, position) : scene; return stageDirectorCameraPose(changeDirectorCamera(unbound, camera.id, { orientation: 'target' }), position, { target }) }) })} /> : <DirectorOutputInspector {...editing} />}
        </div></aside>
      </div>
      <DirectorTimeline content={content} frame={position} playing={playing} disabled={!enabledEditing} language={language} edit={edit} act={act} onSeek={seek} onPlay={play} onRecord={record} keyPreviews={keyPreviews} />
    </> : null}
    {textureTarget ? <DirectorTextureDialog api={api} sceneId={sceneId} language={language} onClose={() => setTextureTarget(undefined)} onChoose={(asset, dimensions) => {
      if (textureTarget.objectId) edit((scene) => changeDirectorObject({ ...scene, assetReferences: scene.assetReferences.some((item) => item.id === asset.id) ? scene.assetReferences : [...scene.assetReferences, asset] }, textureTarget.objectId!, { textureAssetId: asset.id, ...(dimensions ? { scale: directorImagePlaneScale(dimensions) } : {}) }))
      else { const id = crypto.randomUUID(); edit((scene) => addDirectorObject(scene, 'image_plane', id, language, asset, dimensions)); setSelectedId(id); setTab('object') }
    }} /> : null}
    {versions ? <DirectorVersionsDialog state={state} controller={controller} language={language} onClose={() => setVersions(false)} run={run} /> : null}
    {jobs ? <DirectorJobsPanel api={api} language={language} sceneId={sceneId} onClose={() => setJobs(false)} onPublished={onPublished} onOpenScene={onOpenScene} onOpenTarget={onOpenTarget} /> : null}
  </section></DirectorFieldScope>
}
