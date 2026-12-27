import { Box, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import type { DirectorApi, SolidMesh, SolidModelRequest } from '../../../../shared/workbench/director'
import type { DirectorObject } from './agentic/editor/schema/directorProject'
import { SolidProgram } from './SolidProgram'
import { templates } from '../../../../shared/workbench/solidTemplates'
import { ModalSurface } from '../../components/ModalSurface'
import { directorCode, directorText, type DirectorLanguage } from './directorUi'
import {archProfile,vaseProfile,railSection,curvedRail} from '../../../../shared/workbench/modelProfiles'
import {ProfileEditor} from './ProfileEditor'
import './solid-model.css'

const ModelPreview = lazy(() => import('./SolidPreview'))
type Props = {
  api: Pick<DirectorApi, 'buildSolidModel' | 'pickSolidAsset' | 'exportSolid'>
  language: DirectorLanguage
  disabled: boolean
  onOpen?: () => void
  selected?: DirectorObject | undefined
  onAdd: (model: { name: string; color: string; solid: SolidMesh }, target?: DirectorObject) => void
}

export function SolidModelButton(props: Props) {
  const t = directorText(props.language)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return <>
    <button ref={button} type="button" className="director-model-button" disabled={props.disabled}
      aria-haspopup="dialog" title={t('3D建模','3D modeling')}
      onClick={() => { props.onOpen?.(); setOpen(true) }}>
      <Box size={16} />{t('建模','Model')}
    </button>
    {open && <SolidModelDialog {...props} opener={button} close={() => setOpen(false)} />}
  </>
}

const presets = [
  { zh:'箱体', en:'Box', shape:'box', width:'1.2', height:'0.8', depth:'0.8', bevel:'0.06', holeRadius:'0' },
  { zh:'圆柱', en:'Cylinder', shape:'cylinder', width:'0.8', height:'1.2', depth:'', bevel:'0', holeRadius:'0' },
  { zh:'球体', en:'Sphere', shape:'sphere', width:'1', height:'', depth:'', bevel:'0', holeRadius:'0' },
  { zh:'圆锥', en:'Cone', shape:'cone', width:'0.8', height:'1.2', depth:'', bevel:'0', holeRadius:'0' },
  { zh:'展台', en:'Plinth', shape:'box', width:'2.4', height:'0.32', depth:'1.6', bevel:'0.04', holeRadius:'0' },
  { zh:'圆环', en:'Ring', shape:'cylinder', width:'1.6', height:'0.2', depth:'', bevel:'0', holeRadius:'0.6' },
  { zh:'拱门', en:'Arch', shape:'extrude', width:'3', height:'4', depth:'0.45', bevel:'0', holeRadius:'0' },
  { zh:'花瓶', en:'Vase', shape:'revolve', width:'0.8', height:'1.4', depth:'', bevel:'0', holeRadius:'0' },
  { zh:'曲栏', en:'Rail', shape:'sweep', width:'3.2', height:'1.8', depth:'1.2', bevel:'0', holeRadius:'0' },
] as const
type Param = 'width' | 'height' | 'depth' | 'bevel' | 'holeRadius'
type Settings = Record<Param, string> & { shape: SolidModelRequest['shape']; zh: string; en: string }

function SolidModelDialog({ api, language, disabled, selected, onAdd, close, opener }: Props & {
  close(): void
  opener: RefObject<HTMLButtonElement | null>
}) {
  const t = directorText(language)
  const title = useId()
  const [program, setProgram] = useState(false)
  const [target, setTarget] = useState<DirectorObject>()
  const [source, setSource] = useState<string>(templates[0].source)
  const [working, setWorking] = useState(false)
  const [settings, update] = useState<Settings>(presets[0])
  const [points, setPoints] = useState<number[][]>()
  const flat = settings.shape === 'extrude' || settings.shape === 'sweep' || settings.shape === 'box'
  const [color, setColor] = useState('#a9baca')
  const [name, setName] = useState('')
  const [retry, setRetry] = useState(0)
  const [addError, setAddError] = useState(false)
  const [result, setResult] = useState<{ request: SolidModelRequest; mesh?: SolidMesh; error?: string }>()
  const request = useMemo((): SolidModelRequest => {
    if (program) return {shape: "program", dimensions:[1,1,1], source}
    const {shape, width, height, depth, bevel, holeRadius} = settings
    return {
      shape,
      dimensions: [Number(width), Number(shape === 'sphere' ? width : height), Number(flat ? depth : width)],
      ...(shape==='extrude'?{profile:points??archProfile}:shape==='revolve'?{profile:points??vaseProfile}:
        shape==='sweep'?{profile:railSection,rail:points??curvedRail}:{}),
      ...(shape === 'box' && Number(bevel) !== 0 ? { bevel: Number(bevel) } : {}),
      ...((shape === 'box' || shape === 'cylinder') && Number(holeRadius) !== 0 ? { holeRadius: Number(holeRadius) } : {}),
    }
  }, [settings,points,flat,program,source])
  const { shape, dimensions, bevel = 0, holeRadius = 0 } = request
  const problem = program && !source.trim() ? t('请输入建模表达式。','Enter a modeling expression.')
    : dimensions.some(d => !Number.isFinite(d) || d < 0.01 || d > 50)
    ? t('尺寸范围为 0.01 至 50 米。','Dimensions must be between 0.01 and 50 m.')
    : bevel !== 0 && (bevel < 0.001 || bevel >= Math.min(...dimensions) / 2)
    ? t('倒角需小于最短边的一半，最小 0.001 米，填 0 可关闭。','Bevel must be at least 0.001 m and less than half the shortest edge. Use 0 to disable.')
    : holeRadius !== 0 && (holeRadius < 0.001 || holeRadius + bevel >= Math.min(dimensions[0], dimensions[2]) / 2)
    ? t('通孔半径最小为 0.001 米，孔边须留在倒角内侧，填 0 可关闭。','Keep the hole inside the top face with radius ≥ 0.001 m. Use 0 to disable.')
    : ''
  useEffect(() => {
    if (problem) return
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const mesh = await api.buildSolidModel(request)
        if (active) setResult({request, mesh})
      } catch (error) {
        if (active) setResult({request, error: program && error instanceof Error ? error.message : directorCode(error)})
      }
    }, program ? 600 : 300)
    return () => { active = false; window.clearTimeout(timer) }
  }, [api, problem, request, retry, program])
  const current = result?.request === request ? result : undefined
  const fallback = program ? t('参数模型','Parametric model') : t(settings.zh, settings.en)
  const changed = !!target && (target !== selected || target.locked)
  const field = (key: Param, label: string) => <label>{label}
    <input type="number" min={key === 'bevel' || key === 'holeRadius' ? 0 : 0.01} max={50} step="any"
      value={settings[key]} onChange={e => { update({...settings, [key]: e.target.value}); setAddError(false) }} />
  </label>
  return <ModalSurface open portal labelledBy={title} openerRef={opener} onClose={() => { if (!working) close() }}
    backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog solid-dialog">
    <header className="director-dialog-header">
      <h2 id={title}>{t('3D建模','3D modeling')}</h2>
      <button type="button" className="icon-button" aria-label={t('关闭','Close')} disabled={working} onClick={close}><X size={16}/></button>
    </header>
    <div className="director-dialog-body">
      <div className="solid-presets">
        <button type="button" disabled={working} aria-pressed={program && !target}
          onClick={() => { setProgram(true); setName(''); setTarget(undefined); setAddError(false) }}>{t('参数化','Parametric')}</button>
        {selected?.solid && <button type="button" disabled={working || selected.locked} aria-pressed={!!target}
          title={selected.locked ? t('先解锁所选模型','Unlock the selected model first') : selected.name}
          onClick={() => {
            setProgram(true); setTarget(selected); setSource(selected.solid!.source)
            setName(selected.name); setColor(selected.color ?? '#a9baca'); setAddError(false)
          }}>{t('编辑所选模型','Edit selected model')}</button>}
        {presets.map(preset => <button type="button" key={preset.en} disabled={working} aria-pressed={!program && settings.en === preset.en}
          onClick={() => { setProgram(false); setTarget(undefined); update(preset); setPoints(undefined); setName(''); setAddError(false) }}>{t(preset.zh, preset.en)}</button>)}
      </div>
      <div className="solid-options">
        <div className="solid-preview">
          {current?.mesh && <Suspense><ModelPreview triangles={current.mesh.triangles} colors={current.mesh.colors} color={color} /></Suspense>}
          <span role="status">{problem || (current?.mesh
            ? t('拖动旋转', 'Drag to rotate') + ' · ' + current.mesh.triangles.length / 9 + t(' 个三角面',' triangles')
            : current?.error
            ? program ? current.error : t('模型生成失败，请检查参数后重试。','Unable to build model. Check the dimensions and try again.')
            : t('正在建模…','Building…'))}</span>
          {current?.error && <button type="button" onClick={() => { setResult(undefined); setRetry(n => n+1) }}>{t('重试','Retry')}</button>}
        </div>
        <div className="solid-fields">
          <label>{t('名称','Name')}<input type="text" maxLength={64} placeholder={fallback}
            value={name} onChange={e => setName(e.target.value)} /></label>
          <label>{t('颜色','Color')}<input type="color" value={color} onChange={e => setColor(e.target.value)} /></label>
          {program ? <SolidProgram api={api} language={language} source={source} working={working}
            setWorking={setWorking} diagnostics={current?.mesh?.diagnostics}
            change={value => { setSource(value); setAddError(false) }} /> : <>
          {field('width', flat ? t('宽 (米)','Width (m)') : t('直径 (米)','Diameter (m)'))}
          {shape !== 'sphere' && field('height', t('高 (米)','Height (m)'))}
          {flat && field('depth', t('深 (米)','Depth (m)'))}
          {(shape==='extrude'||shape==='revolve'||shape==='sweep') &&
            <ProfileEditor key={shape} points={request.rail??request.profile!} mode={shape} zh={language==='zh'}
              change={setPoints} reset={()=>setPoints(undefined)} />}
          {shape === 'box' && field('bevel', t('倒角 (米)','Bevel (m)'))}
          {(shape === 'box' || shape === 'cylinder') && field('holeRadius', t('通孔半径 (米)','Hole radius (m)'))}
          </>}
        </div>
      </div>
      {target && target.solid?.version !== 'hoodmagic-solid/2' && <p>{t('旧模型转换后形状可能变化，请核对预览再应用。','Converted shapes may differ. Review before applying.')}</p>}
      {changed && <p role="alert">{t('所选模型已改变，请重新选择。','Selection changed. Reopen the selected model.')}</p>}
      {addError && <p role="alert">{t('模型未加入，请检查场景容量和保存状态。','Could not add model. Check scene limits and save status.')}</p>}
    </div>
    <footer className="director-dialog-footer">
      <button type="button" disabled={working} onClick={close}>{t('取消','Cancel')}</button>
      <button type="button" className="primary-button" disabled={disabled || working || changed || !current?.mesh || !!problem}
        onClick={() => {
          if (!current?.mesh) return
          try {
            onAdd({ name: name.trim() || fallback, color, solid: current.mesh }, target)
            close()
          } catch { setAddError(true) }
        }}>{target ? t('更新所选模型','Update selected model') : t('加入场景','Add to scene')}</button>
    </footer>
  </ModalSurface>
}
