import { MiniMaxVideoControls } from './MiniMaxVideoControls'
import { KlingVideoControls } from './KlingVideoControls'
import type { VideoServiceInputLabel } from './VaceVideoControls'
import { BailianVideoControls } from './BailianVideoControls'
import { OfficialPortraitReferenceControl } from './OfficialPortraitReferenceControl'
import { specializedVideoIssue } from './specializedVideoReadiness'
import type { VideoGenerationMode, VideoOperationParameters } from '@hoodmagic/video-core'
import { useEffect, useRef, useState } from 'react'

type Parameters = Pick<VideoOperationParameters, 'avatar' | 'lipSync' | 'motionControl' | 'draft' | 'providerResources' | 'officialRegistrations' | 'bailian' | 'kling' | 'minimax'>
export type VideoFaceSelection = Readonly<{ detectionId: string; faces: readonly Readonly<{ faceId: string; startMs: number; endMs: number }>[] }>

/** User-triggered auxiliary calls only. A late response cannot target another model/source/draft. */
export function VideoSpecializedControls({ mode, value, onChange, chinese, disabled = false, context, detect, invalidate, policy, supportsDraft = false, supportsProviderResources = false, supportsEditSession = false, modelConfigId, inputReferences }: Readonly<{
  mode: VideoGenerationMode
  inputReferences?: readonly VideoServiceInputLabel[] | undefined
  policy?: import('../../../../shared/providerConfigurationV5Contracts').VideoOperationParameterPolicy | undefined
  supportsDraft?: boolean
  supportsEditSession?: boolean
  supportsProviderResources?: boolean
  modelConfigId?: string | undefined
  value: Parameters
  onChange(patch: Parameters): void
  chinese: boolean
  disabled?: boolean
  context: string
  detect?: () => Promise<VideoFaceSelection>
  invalidate?: () => Promise<void>
}>) {
  const [detection, setDetection] = useState<VideoFaceSelection>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const epoch = useRef(0), detecting = useRef(false)
  const invalidator = useRef(invalidate)
  const currentContext = useRef(context)
  const previousInvalidator = useRef(invalidate)
  if (currentContext.current !== context) { currentContext.current = context; epoch.current += 1 }
  invalidator.current = invalidate
  useEffect(() => {
    if (previousInvalidator.current !== undefined && epoch.current > 0) void previousInvalidator.current().catch(() => undefined)
    previousInvalidator.current = invalidator.current
    detecting.current = false; setDetection(undefined); setBusy(false); setNotice('')
    return () => { epoch.current += 1 }
  }, [context])
  const lip = value.lipSync ?? {}
  const changeLip = (patch: NonNullable<Parameters['lipSync']>) => onChange({ ...value, lipSync: { ...lip, ...patch } })
  const showOfficialPortraits = Boolean(modelConfigId && mode === 'reference')
  if (!showOfficialPortraits && !value.officialRegistrations?.length && !['avatar', 'lip_sync', 'motion_control'].includes(mode) && !supportsDraft && value.draft !== true && !(supportsProviderResources && ['reference','edit','extend'].includes(mode)) && !value.providerResources?.length && !policy?.bailianParameters?.length && !value.bailian && !policy?.klingParameters?.length && !value.kling && !policy?.minimaxParameters?.length && !value.minimax) return null
  const supports = (field: NonNullable<typeof policy>['specializedParameters'][number]) => policy?.specializedParameters.includes(field) === true
  return <div className="advanced-strip video-specialized-controls" data-video-operation={mode}>
    {['avatar', 'lip_sync', 'motion_control'].includes(mode) ? <p>{mode === 'avatar' ? (chinese ? '一张人物图片 + 一段驱动音频。时长以音频为准。' : 'One portrait image + driving audio. Duration follows audio.')
      : mode === 'lip_sync' ? (supports('lipSync') ? (chinese ? '一段原视频 + 一段配音。先检测并选择人脸，再生成。检测不会自动提交生成。' : 'One source video + audio. Detect and select a face, then generate. Detection never submits generation.') : (chinese ? '一段原视频 + 一段配音。按当前型号支持的输入选择素材。' : 'One source video + audio. Select references supported by this model.'))
      : (chinese ? '一张人物图片 + 一段动作视频。' : 'One character image + motion video.')}</p> : null}
    {supports('avatarQuality') ? <label>{chinese ? '生成质量' : 'Quality'}<select disabled={disabled} value={value.avatar?.quality ?? 'std'} onChange={e => onChange({ ...value, avatar: { quality: e.target.value as 'std' | 'pro' } })}><option value="std">{chinese ? '标准' : 'Standard'}</option><option value="pro">{chinese ? '高品质' : 'Professional'}</option></select></label> : null}
    {mode === 'motion_control' && supports('motionQuality') ? <label>{chinese ? '生成质量' : 'Quality'}<select disabled={disabled} value={value.motionControl?.quality ?? 'std'} onChange={event => onChange({ ...value, motionControl: { ...value.motionControl, quality: event.target.value as 'std' | 'pro' } })}><option value="std">{chinese ? '标准' : 'Standard'}</option><option value="pro">{chinese ? '高品质' : 'Professional'}</option></select></label> : null}
    {mode === 'motion_control' && supports('motionOrientation') ? <>
      <label>{chinese ? '人物朝向' : 'Character orientation'}<select disabled={disabled} value={value.motionControl?.orientation ?? ''} onChange={e => onChange({ ...value, motionControl: { ...value.motionControl, orientation: e.target.value as 'image' | 'video' } })}><option value="" disabled>{chinese ? '请选择必填朝向' : 'Choose required orientation'}</option><option value="video">{chinese ? '跟随视频' : 'Follow video'}</option><option value="image">{chinese ? '跟随图片' : 'Follow image'}</option></select></label>
      <label><input type="checkbox" disabled={disabled} checked={value.motionControl?.keepOriginalSound ?? false} onChange={e => onChange({ ...value, motionControl: { ...value.motionControl, keepOriginalSound: e.target.checked } })}/>{chinese ? '保留原视频声音' : 'Keep original sound'}</label>
    </> : null}
    {mode === 'lip_sync' && supports('lipSync') ? <>
      <button type="button" disabled={disabled || busy || !detect} onClick={() => {
        if (detecting.current || !detect) return
        detecting.current = true; const ticket = ++epoch.current; setBusy(true); setNotice('')
        void detect?.().then(result => {
          if (ticket !== epoch.current) return
          setDetection(result)
          if (result.faces.length === 1) changeLip({ detectionId: result.detectionId, faceId: result.faces[0]!.faceId })
          if (!result.faces.length) setNotice(chinese ? '未检测到可用人脸，请更换视频。' : 'No usable face found. Choose another video.')
        }).catch(() => { if (ticket === epoch.current) setNotice(chinese ? '检测失败，请检查输入后重试。' : 'Detection failed. Check inputs and retry.') })
          .finally(() => { if (ticket === epoch.current) { detecting.current = false; setBusy(false) } })
      }}>{busy ? (chinese ? '正在检测…' : 'Detecting…') : (chinese ? '检测人脸' : 'Detect faces')}</button>
      {detection?.faces.length ? <label>{chinese ? '目标人脸' : 'Target face'}<select disabled={disabled} value={lip.detectionId === detection.detectionId ? lip.faceId ?? '' : ''} onChange={e => changeLip({ detectionId: detection.detectionId, faceId: e.target.value })}><option value="" disabled>{chinese ? '请选择' : 'Select face'}</option>{detection.faces.map((face, i) => <option key={face.faceId} value={face.faceId}>{chinese ? '人脸' : 'Face'} {i + 1} · {face.startMs / 1000}–{face.endMs / 1000}s</option>)}</select></label> : null}
      {(['audioStartMs', 'audioEndMs', 'insertAtMs'] as const).map(key => <label key={key}>{({audioStartMs: chinese ? '音频起点（毫秒）' : 'Audio start (ms)', audioEndMs: chinese ? '音频终点（毫秒）' : 'Audio end (ms)', insertAtMs: chinese ? '插入时间（毫秒）' : 'Insert at (ms)'})[key]}<input type="number" min="0" step="1" disabled={disabled} value={lip[key] ?? ''} onChange={e => { const next = { ...lip }; if (e.target.value === '') delete next[key]; else next[key] = Number(e.target.value); onChange({ ...value, lipSync: next }) }}/></label>)}
      {(['soundVolume', 'originalAudioVolume'] as const).map(key => <label key={key}>{key === 'soundVolume' ? (chinese ? '配音音量' : 'Voice volume') : (chinese ? '原声音量' : 'Original volume')}<input type="number" min="0" max="2" step="0.1" disabled={disabled} value={lip[key] ?? ''} onChange={e => { const next = { ...lip }; if (e.target.value === '') delete next[key]; else next[key] = Number(e.target.value); onChange({ ...value, lipSync: next }) }}/></label>)}
    </> : null}
    {specializedVideoIssue(mode, value, policy, supportsDraft, supportsProviderResources, supportsEditSession) === 'specialized_unsupported' ? <p>{chinese ? '原型号的专用参数已保留，但当前型号不支持。' : 'Previous model-specific parameters are retained but unsupported here.'}<button type="button" disabled={disabled} onClick={() => { if (mode === 'motion_control') onChange({ ...value, motionControl: { ...(supports('motionQuality') && value.motionControl?.quality ? { quality: value.motionControl.quality } : {}), ...(supports('motionOrientation') && value.motionControl?.orientation ? { orientation: value.motionControl.orientation } : {}), ...(supports('keepOriginalSound') && value.motionControl?.keepOriginalSound !== undefined ? { keepOriginalSound: value.motionControl.keepOriginalSound } : {}) } }); else if (mode === 'avatar') onChange({ ...value, avatar: {} }); else if (mode === 'lip_sync') onChange({ ...value, lipSync: {} }) }}>{chinese ? '移除不支持的参数' : 'Remove unsupported parameters'}</button></p> : null}
    {!supportsDraft && value.draft === true ? <p>{chinese ? '当前型号不支持已保存的草稿预览。' : 'This model does not support the saved draft preview.'}<button type="button" disabled={disabled} onClick={() => onChange({ ...value, draft: false })}>{chinese ? '关闭草稿预览' : 'Turn off draft preview'}</button></p> : null}
    {supportsDraft ? <label><input type="checkbox" checked={value.draft === true} disabled={disabled} onChange={event => onChange({ ...value, draft: event.target.checked })} />{chinese ? '草稿预览（转正片需另行提交）' : 'Draft preview (final generation is a separate action)'}</label> : null}
    {showOfficialPortraits || value.officialRegistrations?.length ? <OfficialPortraitReferenceControl modelConfigId={modelConfigId ?? ''} value={value.officialRegistrations} onChange={officialRegistrations => onChange({...value,officialRegistrations})} chinese={chinese} disabled={disabled || !showOfficialPortraits} /> : null}
    {value.providerResources?.length ? <p>{chinese ? '原服务素材已停用，请重新选择素材。' : 'Previous provider assets are retired. Select references again.'}<button type="button" disabled={disabled} onClick={() => onChange({...value,providerResources:[]})}>{chinese ? '移除旧引用' : 'Remove retired references'}</button></p> : null}
    {policy?.bailianParameters?.length || value.bailian ? <BailianVideoControls modelConfigId={modelConfigId} mode={mode} inputReferences={inputReferences} value={value.bailian} allowed={policy?.bailianParameters ?? []} onChange={bailian => onChange({...value,bailian})} chinese={chinese} disabled={disabled} /> : null}
    {policy?.klingParameters?.length || value.kling ? <KlingVideoControls supportsEditSession={supportsEditSession} modelConfigId={modelConfigId} mode={mode} inputReferences={inputReferences} value={value.kling} policy={policy} onChange={kling => onChange({...value,kling})} chinese={chinese} disabled={disabled} /> : null}
    {policy?.minimaxParameters?.length || value.minimax ? <MiniMaxVideoControls value={value.minimax} policy={policy} chinese={chinese} disabled={disabled} onChange={minimax => { const { minimax: _previous, ...rest } = value; onChange(minimax ? { ...rest, minimax } : rest) }} /> : null}
    {notice ? <output role="status">{notice}</output> : null}
  </div>
}
