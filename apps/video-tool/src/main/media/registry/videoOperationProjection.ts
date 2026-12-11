import { getVideoOperationAvailability, type VideoGenerationMode } from '@hoodmagic/video-core'

const FLAGS: Readonly<Record<VideoGenerationMode,string>> = {
 text_only:'supportsTextToVideo', first_frame:'supportsFirstFrame', last_frame:'supportsLastFrame',
 first_last_frame:'supportsFirstLastFrame', reference:'supportsOmniReference', edit:'supportsEdit',
 extend:'supportsExtend', avatar:'supportsAvatar', lip_sync:'supportsLipSync', motion_control:'supportsMotionControl',
}
export type VideoOperationAvailability = 'ready' | 'unsupported' | 'unintegrated'
/** One Main projection for both workspaces. A model spelling never selects another service's contract. */
export function projectVideoOperations(
 model: Readonly<{adapterId:string;upstreamModel:string;capabilityValues:Readonly<Record<string,unknown>>}>,
 providerDefinitionId:string,
): Readonly<Record<VideoGenerationMode,VideoOperationAvailability>> {
 return Object.fromEntries((Object.keys(FLAGS) as VideoGenerationMode[]).map(mode=>{
  const declared=model.capabilityValues[FLAGS[mode]]
  // These legacy flags describe output tail frames; input operation readiness is independent.
  if(mode==='last_frame' && ((model.adapterId==='minimax.h3' && providerDefinitionId==='minimax') ||
    (model.adapterId==='volcengine.seedance' && providerDefinitionId==='volcengine')))
   return [mode,getVideoOperationAvailability(model.upstreamModel,mode)]
  if(typeof declared==='boolean')return [mode,declared?'ready':'unsupported']
  const restrictedRelay=providerDefinitionId==='third-party-compatible'&&
   (mode==='last_frame'||(model.adapterId!=='volcengine.seedance'&&(mode==='edit'||mode==='extend')))
  return [mode,restrictedRelay?'unsupported':getVideoOperationAvailability(model.upstreamModel,mode)]
 })) as Record<VideoGenerationMode,VideoOperationAvailability>
}
