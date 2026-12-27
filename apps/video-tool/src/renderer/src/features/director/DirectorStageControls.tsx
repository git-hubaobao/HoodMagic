import { useRef, useState, type PointerEvent } from 'react'
import { Camera, Spline, Users } from 'lucide-react'
import { FormSelect } from '../../components/FormSelect'
import { DirectorNumberField } from './DirectorFields'
import { directorText, type DirectorLanguage } from './directorUi'
import { BODY_TYPE_OPTIONS } from '../../../../shared/workbench/directorStage/bodyTypes'
import { MANNEQUIN_POSE_PRESETS } from '../../../../shared/workbench/directorStage/poses'
import type { DirectorActor, DirectorObject, DirectorSceneContent, DirectorVector3 } from '../../../../shared/workbench/director'
import { directorActiveCamera, changeDirectorObject } from './directorEditorActions'
import { stagePath, travelWithActor, type StagePath } from '../../../../shared/workbench/directorStageEdits'

type Props = {
  object: DirectorObject; content: DirectorSceneContent; disabled: boolean; language: DirectorLanguage; frame: number
  edit(fn: (scene: DirectorSceneContent) => DirectorSceneContent): void
  act(fn: () => void): boolean
}
export function DirectorStageControls({object,content,disabled,language,frame,edit,act}: Props) {
  const t = directorText(language), actor = object.actor
  const [length,setLength] = useState(3)
  const [drawing,setDrawing] = useState(false)
  const [points,setPoints] = useState<DirectorVector3[]>([])
  const pen = useRef<number | null>(null)
  const setActor = (patch: Partial<DirectorActor>) => act(()=>edit(scene=> changeDirectorObject(scene,object.id,{actor:{...actor!,...patch}})))
  const camera = directorActiveCamera(content)
  const following = camera.targetObjectId === object.id && camera.travelWithTarget === true
  const apply = (path: StagePath) => act(()=>edit(scene=>stagePath(scene,object.id,path,length)))
  const sample = (event: PointerEvent<SVGSVGElement>): DirectorVector3 => {
    const rect = event.currentTarget.getBoundingClientRect()
    return [Math.max(0,Math.min(240,(event.clientX-rect.left)/rect.width*240)),0,Math.max(0,Math.min(140,(event.clientY-rect.top)/rect.height*140))]
  }
  const locked = disabled || object.locked
  const groups = content.objects.filter(item => item.id !== object.id && !item.locked && (!object.groupId || item.groupId !== object.groupId))
  return <>
    {actor && <>
      <label className="director-field"><span>{t('体型','Body')}</span><FormSelect aria-label={t('体型','Body')} disabled={locked} value={actor.body} onChange={event=>setActor({body:event.target.value as DirectorActor['body']})}>
        {BODY_TYPE_OPTIONS.map(({bodyType,label})=><option key={bodyType} value={bodyType}>{t(label,bodyType)}</option>)}
      </FormSelect></label>
      <label className="director-field"><span>{t('姿势','Pose')}</span><FormSelect aria-label={t('姿势','Pose')} disabled={locked} value={actor.pose} onChange={event=>setActor({pose:event.target.value as DirectorActor['pose'],joints:{}})}>
        {MANNEQUIN_POSE_PRESETS.map(({id,label})=><option key={id} value={id}>{t(label,id.replaceAll('-',' '))}</option>)}
      </FormSelect></label>
      <details className="director-fine-adjustment"><summary>{t('关节角度','Joint angles')}</summary>
        <div className="director-inspector-fields">
          {([['head.yaw','转头'],['torso.pitch','躯干'],['leftShoulder.pitch','左肩'],['rightShoulder.pitch','右肩'],['leftElbow.bend','左肘'],['rightElbow.bend','右肘'],['leftHip.pitch','左髋'],['rightHip.pitch','右髋'],['leftKnee.bend','左膝'],['rightKnee.bend','右膝']] as const).map(([key,name])=>
            <DirectorNumberField key={key} label={t(name,key.split('.')[0]!)} min={-160} max={160} step={1} disabled={locked} value={actor.joints[key] ?? MANNEQUIN_POSE_PRESETS.find(p=>p.id === actor.pose)?.controls[key] ?? 0} onCommit={angle=>setActor({joints:{...actor.joints,[key]:angle}})} />)}
          <button type="button" disabled={locked} onClick={()=>setActor({joints:{}})}>{t('恢复姿势','Reset joints')}</button>
        </div>
      </details>
    </>}
    <h3><Spline size={15}/> {t('移动路径','Motion path')}</h3>
    <DirectorNumberField label={t('跨度 · 米','Span · m')} min={.1} max={100} step={.1} value={length} disabled={locked} onCommit={setLength}/>
    <div className="director-path-buttons">
      {(['line','arc','circle','rectangle'] as const).map((path,i)=><button type="button" key={path} disabled={locked} onClick={()=>apply(path)}>{t(['直线','弧线','圆形','矩形'][i]!,path)}</button>)}
    </div>
    <button type="button" disabled={locked} aria-expanded={drawing} onClick={()=>setDrawing(!drawing)}>{t('自由绘制 · 俯视','Draw path · top view')}</button>
    {drawing && <div className="director-path-drawing">
      <svg aria-label={t('绘制路径','Draw path')} viewBox="0 0 240 140" preserveAspectRatio="none"
        onPointerDown={e=>{ if (locked || pen.current !== null || e.button !== 0) return
          pen.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); setPoints([sample(e)]) }}
        onPointerMove={e=>{ if (pen.current !== e.pointerId) return
          const point = sample(e)
          setPoints(list=>list.length < 1024 && Math.hypot(point[0]-list.at(-1)![0],point[2]-list.at(-1)![2])>2 ? [...list,point] : list) }}
        onPointerUp={()=>{pen.current=null}} onPointerCancel={()=>{pen.current=null;setPoints([])}}>
        <polyline fill="none" stroke="currentColor" strokeWidth="2" points={points.map(p=>p[0]+','+p[2]).join(' ')}/>
      </svg>
      <button type="button" disabled={locked || points.length < 2} onClick={()=>{
        if (apply(points.map(point=>[(point[0]-points[0]![0])*length/240,0,(point[2]-points[0]![2])*length/240]))) setDrawing(false)
      }}>{t('应用路径','Apply path')}</button>
    </div>}
    {actor && <div className="director-inline-actions">{(['still','walk','run'] as const).map((gait,i)=>
      <button key={gait} type="button" disabled={locked} aria-pressed={actor.gait === gait} onClick={()=>setActor({gait})}>{t(['定姿','行走','跑步'][i]!,gait)}</button>)}</div>}
    <button type="button" disabled={disabled} aria-pressed={following} onClick={()=>act(()=>edit(scene=>travelWithActor(scene,object.id,frame,!following)))}><Camera size={15}/>{following?t('解除跟拍','Stop following'):t('机位跟拍','Follow with camera')}</button>
    <label className="director-field"><span><Users size={15}/> {t('群组','Group')}</span>
      <FormSelect aria-label={t('群组','Group')} value="" disabled={locked} onChange={e=>{
        const other = groups.find(item=>item.id === e.target.value)
        const groupId = other?.groupId ?? crypto.randomUUID()
        act(()=>edit(scene=>({...scene,objects:scene.objects.map(item=>{
          if(item.id!==object.id && item.id!==other?.id) return item
          const {groupId:old,...rest} = item
          return other ? {...rest,groupId} : rest
        })})))
      }}>
        <option value="" disabled>{object.groupId?t('已编组','Grouped'):t('与对象编组','Group with')}</option>
        {object.groupId && <option value=" ">{t('退出群组','Ungroup')}</option>}
        {groups.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </FormSelect>
    </label>
  </>
}
