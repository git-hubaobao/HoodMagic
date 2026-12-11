export const supportsOfficialMiniMaxVideoAgent = (adapterId:string,upstreamModel:string):boolean => adapterId==='minimax.h3'&&upstreamModel==='minimax-video-agent'
export const supportsOfficialKlingEditSession = (adapterId:string,upstreamModel:string):boolean => adapterId==='kling.video'&&upstreamModel==='kling-multi-elements'
export const supportsOfficialH3ContextInterpretation = (adapterId:string,upstreamModel:string):boolean => adapterId==='minimax.h3'&&upstreamModel==='MiniMax-H3'
import { WAN_GENERATION_CONTRACTS } from '@hoodmagic/video-core'
import type { ModelPreset, ModelCapabilityValue } from './ProviderCapabilityRegistry.types'

type Spec = { provider: string; adapter: string; modes: readonly string[]; resolutions: readonly string[]; min: number; max: number; audio?: boolean; seed?: boolean; last?: boolean }
const specs: Readonly<Record<string, Spec>> = {
  'minimax-video-agent': {provider:'minimax',adapter:'minimax.h3',modes:['text_only','first_frame'],resolutions:['720p'],min:5,max:5},
  'kling-multi-elements': {provider:'kling',adapter:'kling.video',modes:['edit'],resolutions:['720p','1080p'],min:5,max:10},
  'animate-anyone-gen2': {provider:'bailian',adapter:'bailian.wan',modes:['first_frame'],resolutions:['720p'],min:2,max:60},
  'emoji-v1': {provider:'bailian',adapter:'bailian.wan',modes:['first_frame'],resolutions:['512p'],min:1,max:5},
  'emo-v1': {provider:'bailian',adapter:'bailian.wan',modes:['avatar'],resolutions:['512p'],min:1,max:60},
  'liveportrait': {provider:'bailian',adapter:'bailian.wan',modes:['avatar'],resolutions:['720p'],min:1,max:180},
  ...Object.fromEntries(['wan2.1-vace-plus','wanx2.1-vace-plus'].map(model=>[model,{provider:'bailian',adapter:'bailian.wan',modes:['reference','edit','extend','first_frame','last_frame','first_last_frame'],resolutions:['720p'],min:1,max:5,seed:true}])),
  'wan2.7-videoedit': {provider:'bailian',adapter:'bailian.wan',modes:['edit'],resolutions:['720p','1080p'],min:2,max:10,seed:true},
  'videoretalk': {provider:'bailian',adapter:'bailian.wan',modes:['lip_sync'],resolutions:['720p','1080p'],min:2,max:120},
  'video-style-transform': {provider:'bailian',adapter:'bailian.wan',modes:['edit'],resolutions:['540p','720p'],min:1,max:30},
  ...Object.fromEntries(Object.entries(WAN_GENERATION_CONTRACTS).map(([model, spec]) => [model, { provider:'bailian', adapter:'bailian.wan', modes:spec.modes, resolutions:spec.resolutions, min:spec.minimum, max:spec.maximum, audio:spec.audio === 'toggle', seed:true }])),
  'kling-2.6': {provider:'kling',adapter:'kling.video',modes:['text_only','first_frame','first_last_frame','motion_control'],resolutions:['720p','1080p'],min:5,max:10,audio:true},
  'kling-2.5-turbo': {provider:'kling',adapter:'kling.video',modes:['text_only','first_frame','first_last_frame'],resolutions:['720p','1080p'],min:5,max:10},
  'kling-video-o1': {provider:'kling',adapter:'kling.video',modes:['text_only','first_frame','first_last_frame','reference','edit','extend'],resolutions:['720p','1080p'],min:3,max:10},
  'MiniMax-Hailuo-2.3': {"provider":"minimax","adapter":"minimax.h3","modes":["text_only","first_frame"],"resolutions":["768p","1080p"],"min":6,"max":10},
  'MiniMax-Hailuo-2.3-Fast': {"provider":"minimax","adapter":"minimax.h3","modes":["first_frame"],"resolutions":["768p","1080p"],"min":6,"max":10},
  'MiniMax-Hailuo-02': {"provider":"minimax","adapter":"minimax.h3","modes":["text_only","first_frame","first_last_frame","last_frame"],"resolutions":["512p","768p","1080p"],"min":6,"max":10},
  'T2V-01': {"provider":"minimax","adapter":"minimax.h3","modes":["text_only"],"resolutions":["720p"],"min":6,"max":6},
  'T2V-01-Director': {"provider":"minimax","adapter":"minimax.h3","modes":["text_only"],"resolutions":["720p"],"min":6,"max":6},
  'I2V-01': {"provider":"minimax","adapter":"minimax.h3","modes":["first_frame"],"resolutions":["720p"],"min":6,"max":6},
  'I2V-01-live': {"provider":"minimax","adapter":"minimax.h3","modes":["first_frame"],"resolutions":["720p"],"min":6,"max":6},
  'I2V-01-Director': {"provider":"minimax","adapter":"minimax.h3","modes":["first_frame"],"resolutions":["720p"],"min":6,"max":6},
  'S2V-01': {"provider":"minimax","adapter":"minimax.h3","modes":["reference"],"resolutions":["720p"],"min":6,"max":6},
  'doubao-seedance-1-0-pro-250528': {"provider":"volcengine","adapter":"volcengine.seedance","modes":["text_only","first_frame","first_last_frame"],"resolutions":["480p","720p","1080p"],"min":2,"max":12,"seed":true,"last":true},
  'doubao-seedance-1-0-pro-fast-251015': {"provider":"volcengine","adapter":"volcengine.seedance","modes":["text_only","first_frame"],"resolutions":["480p","720p","1080p"],"min":2,"max":12,"seed":true,"last":true},
  'wan2.2-animate-move': {provider:'bailian',adapter:'bailian.wan',modes:["motion_control"],resolutions:["720p"],min:2,max:30},
  'wan2.2-animate-mix': {provider:'bailian',adapter:'bailian.wan',modes:["motion_control"],resolutions:["720p"],min:2,max:30},
  'gemini-omni-1.1-flash': {provider:'google',adapter:'google.video',modes:["text_only","first_frame","reference","edit","extend"],resolutions:["360p","720p","1080p"],min:3,max:10},
  'veo-3.1-generate-preview': {provider:'google',adapter:'google.video',modes:["text_only","first_frame","first_last_frame","reference","extend"],resolutions:["720p","1080p","4k"],min:4,max:8},
  'veo-3.1-fast-generate-preview': {provider:'google',adapter:'google.video',modes:["text_only","first_frame","first_last_frame","reference","extend"],resolutions:["720p","1080p","4k"],min:4,max:8},
  'veo-3.1-lite-generate-preview': {provider:'google',adapter:'google.video',modes:["text_only","first_frame","first_last_frame"],resolutions:["720p","1080p"],min:4,max:8},
  'veo-3.0-generate-001': {provider:'google',adapter:'google.video',modes:["text_only","first_frame"],resolutions:["720p","1080p"],min:8,max:8},
  'veo-3.0-fast-generate-001': {provider:'google',adapter:'google.video',modes:["text_only","first_frame"],resolutions:["720p","1080p"],min:8,max:8},
  'kling-3.0': { provider: 'kling', adapter: 'kling.video', modes: ['text_only','first_frame','first_last_frame','motion_control'], resolutions: ['720p','1080p','4k'], min: 3, max: 15, audio: true },
  'kling-3.0-turbo': { provider: 'kling', adapter: 'kling.video', modes: ['text_only','first_frame'], resolutions: ['720p','1080p'], min: 3, max: 15 },
  'kling-3.0-omni': { provider: 'kling', adapter: 'kling.video', modes: ['text_only','first_frame','first_last_frame','reference','edit'], resolutions: ['720p','1080p','4k'], min: 3, max: 15, audio: true },
  'kling-avatar': { provider: 'kling', adapter: 'kling.video', modes: ['avatar'], resolutions: ['720p','1080p'], min: 2, max: 300 },
  'kling-lip-sync': { provider: 'kling', adapter: 'kling.video', modes: ['lip_sync'], resolutions: ['720p','1080p'], min: 2, max: 60 },
  'wan2.2-s2v': { provider: 'bailian', adapter: 'bailian.wan', modes: ['avatar'], resolutions: ['480p','720p'], min: 1, max: 19 },
  ...Object.fromEntries(['1.0','1.1'].flatMap(version => ['t2v','i2v','r2v'].map(kind => ['happyhorse-' + version + '-' + kind, { provider:'bailian', adapter:'bailian.wan', modes:[kind === 't2v' ? 'text_only' : kind === 'i2v' ? 'first_frame' : 'reference'], resolutions:['480p','720p','1080p'], min:3,max:15,seed:true }]))),
  'happyhorse-1.0-video-edit': { provider:'bailian',adapter:'bailian.wan',modes:['edit'],resolutions:['720p','1080p'],min:3,max:15,seed:true },
}
export const officialVideoCapabilityValues = (model: string): Readonly<Record<string, ModelCapabilityValue>> | undefined => {
  const spec = specs[model]
  if (!spec) return undefined
  const has = (mode: string) => spec.modes.includes(mode)
  return {
    supportedResolutions: spec.resolutions, supportedRatios: model === 'emoji-v1' ? ['1:1'] : model === 'emo-v1' ? ['1:1','3:4'] : spec.provider === 'google' ? ['adaptive','16:9','9:16'] : spec.provider === 'kling' ? ['adaptive','16:9','9:16','1:1'] : ['adaptive','16:9','9:16','1:1','4:3','3:4'],
    durationMin: spec.min, durationMax: spec.max, allowSmartDuration: model === 'gemini-omni-1.1-flash',
    supportsAudio: !!spec.audio, supportsWebSearch:false, supportsLastFrame:!!spec.last, supportsWatermark: spec.provider !== 'google' && !['minimax-video-agent','kling-multi-elements','videoretalk','video-style-transform','emoji-v1','emo-v1','liveportrait','animate-anyone-gen2'].includes(model), supportsSeed: !!spec.seed, supportsCameraFixed:false,
    supportsTextToVideo:has('text_only'), supportsFirstFrame:has('first_frame'), supportsFirstLastFrame:has('first_last_frame'), supportsOmniReference:has('reference'),
    supportsAvatar:has('avatar'), supportsLipSync:has('lip_sync'), supportsMotionControl:has('motion_control'), supportsEdit:has('edit'), supportsExtend:has('extend'),
  }
}
export const officialVideoPresets = (): readonly ModelPreset[] => Object.entries(specs).map(([model,spec]) => ({
  id:'preset.' + spec.provider + '.' + model + '.v1', providerDefinitionId:spec.provider, adapterId:spec.adapter, contractVersion:1,
  upstreamModel:model, mediaKind:'video', labelKey:model, capabilitySchemaId: 'capability.' + (spec.adapter === 'bailian.wan' ? 'bailian.wan' : spec.adapter) + '.v1',
  capabilityValues:officialVideoCapabilityValues(model)!,
  evidence:{sourceKind:'official_documentation',sourceId:spec.provider+'-official-video-20261016',verifiedAt:'2026-10-16',contractRevision:'20261016'},
}))

export type OfficialVideoParameterPolicy = Readonly<{
  minimaxParameters?: readonly ('promptExpansionMode' | 'videoAgent')[]
  klingParameters?: readonly ('multiShot' | 'audio' | 'elements')[]
  klingAudioModes?: readonly ('native' | 'original' | 'off')[]
  klingElementReferenceTypes?: readonly ('image_refer' | 'video_refer')[]

  bailianParameters?: readonly ('promptExtend' | 'negativePrompt' | 'shotType' | 'audioSetting' | 'style' | 'retalk' | 'vace' | 'reference' | 'emojiPreset' | 'emo' | 'livePortrait' | 'animateAnyone')[]
  promptSource?: 'user' | 'none'
  preferredInputLibrary: 'local' | 'public_url'
  specializedParameters: readonly ('avatarQuality' | 'motionQuality' | 'motionOrientation' | 'keepOriginalSound' | 'lipSync')[]
  durationSource: 'user' | 'audio' | 'video' | 'provider'
  resolutionSource: 'user' | 'source'
  ratioSource: 'user' | 'source'
  durationOptions?: readonly number[]
  resolutionOptions?: readonly import('@hoodmagic/video-core').VideoResolution[]
}>
/** Operation parameters are projected from exact reviewed model contracts, not provider labels. */
export const officialVideoParameterPolicy = (model:string,mode:string):OfficialVideoParameterPolicy|undefined => {
  if (['MiniMax-H3','MiniMax-H3-Max'].includes(model) && ['text_only','first_frame','last_frame','first_last_frame','reference'].includes(mode)) return {
    preferredInputLibrary:'public_url',specializedParameters:[],durationSource:'user',resolutionSource:'user',
    ratioSource:['first_frame','last_frame','first_last_frame'].includes(mode)?'source':'user',
    ...(model==='MiniMax-H3-Max'?{minimaxParameters:['promptExpansionMode'] as const}:{})
  }
  const spec=specs[model]
  if (!spec || !spec.modes.includes(mode)) return undefined
  const base:OfficialVideoParameterPolicy={preferredInputLibrary:spec.adapter==='google.video'?'local':'public_url',specializedParameters:[],durationSource:'user',resolutionSource:'user',ratioSource:'user'}
  if (model==='minimax-video-agent') return {...base,minimaxParameters:['videoAgent'],durationSource:'provider',resolutionSource:'source',ratioSource:'source'}
  if (model==='kling-multi-elements') return {...base,durationOptions:[5,10],resolutionSource:'source',ratioSource:'source'}
  if (model==='animate-anyone-gen2') return {...base,bailianParameters:['animateAnyone'],promptSource:'none',durationSource:'provider',resolutionSource:'source',ratioSource:'source'}
  if (model==='emoji-v1') return {...base,bailianParameters:['emojiPreset'],promptSource:'none',durationSource:'provider',resolutionSource:'source',ratioSource:'source'}
  if (model==='emo-v1') return {...base,bailianParameters:['emo'],promptSource:'none',durationSource:'audio',resolutionSource:'source'}
  if (model==='liveportrait') return {...base,bailianParameters:['livePortrait'],promptSource:'none',durationSource:'audio',resolutionSource:'source',ratioSource:'source'}
  if (['wan2.1-vace-plus','wanx2.1-vace-plus'].includes(model)) return {...base,bailianParameters:['promptExtend','vace'],durationSource:mode==='edit'?'video':'provider',resolutionSource:mode==='reference'?'user':'source',ratioSource:mode==='reference'?'user':'source',...(mode==='edit'?{}:{durationOptions:[5]})}
  if (model==='videoretalk') return {...base,bailianParameters:['retalk'],durationSource:'video',resolutionSource:'source',ratioSource:'source'}
  if (model==='video-style-transform') return {...base,bailianParameters:['style'],promptSource:'none',durationSource:'video',ratioSource:'source'}
  if (model==='wan2.7-videoedit') return {...base,bailianParameters:['promptExtend','negativePrompt','audioSetting'],durationSource:'video'}
  const wan = WAN_GENERATION_CONTRACTS[model]
  if (wan?.kind === 'reference27') return {...base,bailianParameters:['promptExtend','negativePrompt','reference']}
  if (wan) return {...base,ratioSource:['first','frames','image27'].includes(wan.kind)?'source':'user',...(wan.durationOptions?{durationOptions:wan.durationOptions}:{}),bailianParameters:wan.kind==='reference26'?['negativePrompt','shotType']:['promptExtend','negativePrompt',...(['wan2.6-t2v','wan2.6-i2v','wan2.6-i2v-flash'].includes(model)?['shotType' as const]:[])]}
  if (model==='kling-3.0-omni') return {...base,klingElementReferenceTypes:['image_refer','video_refer'],klingParameters:mode==='edit'?['audio','elements']:['multiShot','audio',...(['first_frame','first_last_frame','reference'].includes(mode)?['elements' as const]:[])],klingAudioModes:mode==='edit'?['original','off']:['native','off'],ratioSource:['first_frame','first_last_frame','edit'].includes(mode)?'source':'user'}
  if (model==='kling-3.0' && mode!=='motion_control') return {...base,klingElementReferenceTypes:['image_refer'],klingParameters:['multiShot','audio',...(['first_frame','first_last_frame'].includes(mode)?['elements' as const]:[])],klingAudioModes:['native','off'],ratioSource:mode==='text_only'?'user':'source'}
  if (model==='kling-avatar') return {...base,specializedParameters:['avatarQuality'],durationSource:'audio',resolutionSource:'source',ratioSource:'source'}
  if (model==='kling-lip-sync') return {...base,specializedParameters:['lipSync'],durationSource:'video',resolutionSource:'source',ratioSource:'source'}
  if (model==='wan2.2-s2v') return {...base,durationSource:'audio',ratioSource:'source'}
  if (['kling-3.0','kling-2.6'].includes(model) && mode==='motion_control') return {...base,specializedParameters:['motionOrientation','keepOriginalSound'],durationSource:'video',ratioSource:'source'}
  if (model==='wan2.2-animate-move'||model==='wan2.2-animate-mix') return {...base,specializedParameters:['motionQuality'],durationSource:'video',resolutionSource:'source',ratioSource:'source'}
  if (model==='kling-video-o1') return {...base,...(['reference','edit','extend'].includes(mode)?{klingParameters:['elements'] as const,klingElementReferenceTypes:['image_refer'] as const}:{}),...(mode==='edit'?{durationSource:'video' as const,ratioSource:'source' as const}:{}),...(['first_frame','first_last_frame'].includes(mode)?{ratioSource:'source' as const}:{})}
  if (model==='happyhorse-1.0-video-edit') return {...base,durationSource:'video',ratioSource:'source'}
  if (['kling-2.6','kling-2.5-turbo'].includes(model)) return {...base,durationOptions:[5,10]}
  if (model.startsWith('veo-') && mode==='extend') return {...base,durationSource:'provider',resolutionSource:'source',ratioSource:'source'}
  if (model.startsWith('veo-3.0-')) return {...base,durationOptions:[8]}
  if (model.startsWith('veo-')) return {...base,durationOptions:[4,6,8]}
  if (model==='MiniMax-Hailuo-02') return {...base,ratioSource:'source',durationOptions:[6,10],resolutionOptions:mode==='first_frame'?['512p','768p','1080p']:['768p','1080p']}
  if (spec.adapter==='minimax.h3') return {...base,ratioSource:'source',durationOptions:model.startsWith('MiniMax-Hailuo-')?[6,10]:[6]}
  if (model==='gemini-omni-1.1-flash') return {...base,durationSource:'provider'}
  return base
}
