import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { directorActiveCamera, directorAspect, directorPreset } from './directorEditorActions'
import { directorCompositionRect, evaluateDirectorCamera } from '../../../../shared/workbench/directorMath'
import { directorCode, directorError, directorText, type DirectorLanguage } from './directorUi'
import { DirectorEditorViewport, fitDirectorViewport, type DirectorViewportCallbacks, type DirectorViewportState, type DirectorViewPose } from './three/DirectorEditorViewport'

export type DirectorViewportHandle = Readonly<{ finishGesture(): void; cancelGesture(): void; focus(id?: string): void; groundOffset(id: string): number; objectCenter(id: string): import('../../../../shared/workbench/director').DirectorVector3; placementPoint(): import('../../../../shared/workbench/director').DirectorVector3; captureThumbnail(content: import('../../../../shared/workbench/director').DirectorSceneContent, frame: number, width?: number): string; captureView(): DirectorViewPose }>
export const DirectorViewport = forwardRef<DirectorViewportHandle, { state: DirectorViewportState; callbacks: DirectorViewportCallbacks; language: DirectorLanguage }>(function DirectorViewport({ state, callbacks, language }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null), engine = useRef<DirectorEditorViewport | undefined>(undefined)
  const [preview,setPreview] = useState(true)
  const current = useRef({ state: { ...state, preview }, callbacks }); current.current = { state: { ...state, preview }, callbacks }
  const effectEpoch = useRef(0)
  const [generation, setGeneration] = useState(0), [failure, setFailure] = useState<string>(), [size, setSize] = useState({ width: 1, height: 1 })
  const t = directorText(language), aspect = directorAspect(directorPreset(state.content).aspect)
  useImperativeHandle(ref, () => ({
    finishGesture: () => engine.current?.finishGesture(), cancelGesture: () => engine.current?.cancelGesture(), focus: (id) => engine.current?.focus(id),
    groundOffset: (id) => { if (!engine.current) throw Object.assign(new Error('Viewport unavailable'), { code: 'director_webgl_unavailable' }); return engine.current.groundOffset(id) },
    objectCenter: (id) => { if (!engine.current) throw Object.assign(new Error('Viewport unavailable'), { code: 'director_webgl_unavailable' }); return engine.current.objectCenter(id) },
    placementPoint: () => engine.current?.placementPoint() ?? [0, 0, 0],
    captureThumbnail: (...args) => { if (!engine.current) throw new Error('director_preview_unavailable'); return engine.current.captureThumbnail(...args) },
    captureView: () => { if (!engine.current) throw Object.assign(new Error('Viewport unavailable'), { code: 'director_webgl_unavailable' }); return engine.current.captureView() },
  }), [])
  useEffect(() => {
    let live = true
    effectEpoch.current += 1
    setFailure(undefined)
    const element = canvas.current!
    const observer = new ResizeObserver(([entry]) => { if (live && entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height }) })
    observer.observe(element)
    try {
      const viewport = new DirectorEditorViewport(element, {
        readTexture: (asset) => {
          return current.current.callbacks.readTexture(asset)
        },
        cameraTransform: (pose) => current.current.callbacks.cameraTransform?.(pose),
        select: (id) => current.current.callbacks.select(id), transform: (...args) => current.current.callbacks.transform(...args), gesture: (active) => current.current.callbacks.gesture(active),
        error: (error) => {
          if (!live) return
          const code = directorCode(error)
          if (['director_object_locked', 'director_transform_invalid', 'director_number_invalid', 'director_revision_conflict', 'director_field_invalid', 'director_field_changed', 'director_recovery_acknowledgement_pending'].includes(code)) current.current.callbacks.error(error)
          else setFailure(code)
        },
      })
      engine.current = viewport; viewport.update(current.current.state)
    } catch (error) {
      console.warn('[director viewport initialization]', directorCode(error))
      setFailure(directorCode(error) === 'director_operation_failed' ? 'director_webgl_unavailable' : directorCode(error))
    }
    return () => {
      live = false; observer.disconnect()
      const disposed = engine.current, epoch = ++effectEpoch.current
      disposed?.dispose(false); engine.current = undefined
      // StrictMode immediately reattaches to this same DOM canvas. Dispose the
      // old scene/listeners now, but lose its context only on an actual departure.
      queueMicrotask(() => { if (disposed && (epoch === effectEpoch.current || canvas.current !== element)) disposed.renderer.forceContextLoss() })
    }
  }, [generation])
  useLayoutEffect(() => {
    try { if (failure === 'director_camera_degenerate') setFailure(undefined); engine.current?.update({ ...state, preview }) }
    catch (error) { setFailure(directorCode(error)) }
  }, [state, preview])
  const fit = fitDirectorViewport(size.width, size.height, aspect), previewWidth = Math.min(240, size.width * 0.34), previewHeight = Math.min(previewWidth / aspect, size.height * 0.42)
  let compositionAspect = aspect
  try { compositionAspect = evaluateDirectorCamera(directorActiveCamera(state.content), state.frame, state.content).aspectRatio ?? aspect } catch { /* The viewport presents the camera error. */ }
  const inner = directorCompositionRect(state.view === 'camera' ? fit.width : previewHeight * aspect, state.view === 'camera' ? fit.height : previewHeight, compositionAspect)
  const guides = state.view === 'camera' ? { left: fit.x + inner.x, top: fit.y + inner.y, width: inner.width, height: inner.height } : { right: 12 + inner.x, bottom: 12 + inner.y, width: inner.width, height: inner.height }
  return <div className="director-viewport" data-view={state.view} data-frame={state.frame} data-graphics-state={failure ? 'failed' : 'ready'}>
    <canvas key={generation} ref={canvas} tabIndex={0} aria-label={t('三维场景视口', '3D scene viewport')} aria-describedby="director-viewport-controls" />
    <div className="director-view-label">{state.view === 'camera' ? directorActiveCamera(state.content).name : t('观察视角', 'Editor view')}<small>{t('米', 'meters')} · {t('第', 'Frame')} {state.frame}</small></div>
    {state.view === 'editor' && !failure ? <div className="director-preview-toggle"><button type="button" aria-pressed={preview} onClick={()=>setPreview(!preview)}>{preview?t('收起预览','Hide preview'):t('显示预览','Show preview')}</button>{preview && <button type="button" onClick={() => callbacks.adjustCamera?.()}><span className="selection-label">{t('放大拍摄预览', 'Enlarge camera preview')}</span></button>}</div> : null}
    {(state.view === 'camera' || preview && size.width >= 320 && size.height >= 240) && !failure ? <div className={`director-composition-frame ${state.helpers ? 'has-thirds' : ''}`} style={guides} aria-hidden="true"><span>{directorActiveCamera(state.content).name} · {compositionAspect.toFixed(3)}:1</span>{state.helpers ? <><i /><i /><i /><i /></> : null}</div> : null}
    <p id="director-viewport-controls" className="director-viewport-hint">{state.view === 'editor' ? t('拖动空白处环绕 · 右键平移 · 滚轮缩放 · F 聚焦 · W/E/R 变换', 'Drag to orbit · Right drag to pan · Scroll to zoom · F focus · W/E/R transform') : t('调整镜头：拖动改变机位 · 滚轮推近拉远 · 松手后记录', 'Adjust camera: drag to move · scroll to dolly · release then record')}</p>
    {failure ? <div className="director-graphics-error" role="alert"><p>{directorError(failure, language)}</p><button type="button" onClick={() => setGeneration((value) => value + 1)}><RefreshCw size={14} />{t('重试视口', 'Retry viewport')}</button></div> : null}
  </div>
})
