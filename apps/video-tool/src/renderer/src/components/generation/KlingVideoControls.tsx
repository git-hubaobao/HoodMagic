import { parseKlingEditSessionSettings, type VideoGenerationMode, type VideoOperationParameters } from '@hoodmagic/video-core'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
import { FormSelect } from '../FormSelect'
import { getVideoToolApi } from '../../api'
import { KlingElementPicker } from './KlingElementPicker'
import type { VideoServiceInputLabel } from './VaceVideoControls'
type Value = NonNullable<VideoOperationParameters['kling']>
export function KlingVideoControls({mode,value={},policy,inputReferences=[],onChange,chinese,disabled=false,modelConfigId,supportsEditSession=false}:Readonly<{
 supportsEditSession?:boolean; modelConfigId?:string|undefined; mode:VideoGenerationMode; value?:Value|undefined; policy?:VideoOperationParameterPolicy|undefined
 inputReferences?:readonly VideoServiceInputLabel[]|undefined;onChange(value:Value):void;chinese:boolean;disabled?:boolean
}>){
 const t=(zh:string,en:string)=>chinese?zh:en
 const allowed=policy?.klingParameters??[]
 const allowedKeys=new Set<string>(allowed)
 if(supportsEditSession&&mode==='edit'&&value.editSession){try{parseKlingEditSessionSettings(value.editSession);allowedKeys.add('editSession')}catch{/* Invalid saved settings remain visibly unsupported. */}}
 const api=getVideoToolApi()
 const hasReferenceVideo=mode==='reference'&&inputReferences.some(ref=>ref.kind==='video')
 const audioModes=(policy?.klingAudioModes??[]).filter(value=>!hasReferenceVideo||value==='off')
 const stale=Object.keys(value).some(key=>!allowedKeys.has(key))||value.audio!==undefined&&!audioModes.includes(value.audio)
 const patch=<K extends keyof Value>(key:K,next:Value[K])=>{const result={...value};if(next===undefined)delete result[key];else result[key]=next;onChange(result)}
 return <div className="video-service-parameter-controls">
 {allowed.includes('multiShot')?<label>{t('多镜头','Multiple shots')}<FormSelect aria-label={t('多镜头','Multiple shots')} value={value.multiShot===undefined?'':String(value.multiShot)} disabled={disabled} onChange={e=>patch('multiShot',e.currentTarget.value===''?undefined:e.currentTarget.value==='true')}><option value="">{t('服务默认','Service default')}</option><option value="true">{t('启用','Enabled')}</option><option value="false" disabled={hasReferenceVideo}>{t('关闭','Disabled')}</option></FormSelect></label>:null}
 {allowed.includes('audio')?<label>{t('视频声音','Video audio')}<FormSelect aria-label={t('视频声音','Video audio')} value={value.audio??''} disabled={disabled} onChange={e=>patch('audio',e.currentTarget.value===''?undefined:e.currentTarget.value as Value['audio'])}><option value="">{t('服务默认','Service default')}</option>{audioModes.map(mode=><option key={mode} value={mode}>{mode==='native'?t('生成原生声音','Generate native audio'):mode==='original'?t('保留原声','Keep original audio'):t('关闭','Off')}</option>)}</FormSelect></label>:null}
 {allowed.includes('elements')&&modelConfigId&&api?<KlingElementPicker api={api} modelConfigId={modelConfigId} value={value.elements} onChange={elements=>patch('elements',elements)} chinese={chinese} disabled={disabled} allowVideo={policy?.klingElementReferenceTypes?.includes('video_refer')===true} />:null}
 {hasReferenceVideo?<p>{t('参考视频仅支持关闭声音且启用多镜头；请明确选择，已有草稿不自动改变。','A reference video requires audio off and multiple shots on. Choose explicitly; saved settings are not changed automatically.')}</p>:null}
 {stale?<p role="status">{t('原服务参数已保留，但当前操作不支持。','Saved service settings are retained but unsupported by this operation.')}<button type="button" disabled={disabled} onClick={()=>{const result={...value};for(const key of Object.keys(result) as (keyof Value)[])if(!allowedKeys.has(key))delete result[key];if(result.audio!==undefined&&!audioModes.includes(result.audio))delete result.audio;onChange(result)}}>{t('移除不支持的可灵参数','Remove unsupported Kling settings')}</button></p>:null}
 </div>
}
