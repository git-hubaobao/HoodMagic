import { reviewedVideoProduct } from './VideoProductPolicy'
import { type VideoGenerationMode } from '@hoodmagic/video-core'

export type VideoOperationAvailability = 'ready' | 'unsupported' | 'unintegrated'
/** One Main projection for both workspaces. A model spelling never selects another service's contract. */
export function projectVideoOperations(
 model: Readonly<{adapterId:string;contractVersion?:number;upstreamModel:string;capabilityValues:Readonly<Record<string,unknown>>}>,
 providerDefinitionId:string,
): Readonly<Record<VideoGenerationMode,VideoOperationAvailability>> {
  const policy = model.contractVersion === undefined ? undefined : reviewedVideoProduct({
    providerDefinitionId, upstreamModel: model.upstreamModel, adapterId: model.adapterId, contractVersion: model.contractVersion,
  })
  return Object.freeze({
    // Internal target only: a prompt-only reference draft does not expose a third Canvas mode.
    text_only: policy?.promptOnly ? 'ready' : 'unsupported',
    reference: policy ? 'ready' : 'unsupported', edit: policy?.sourceEdit ? 'ready' : 'unsupported',
    first_frame: 'unsupported', last_frame: 'unsupported', first_last_frame: 'unsupported', extend: 'unsupported',
    avatar: 'unsupported', lip_sync: 'unsupported', motion_control: 'unsupported',
  })
}
