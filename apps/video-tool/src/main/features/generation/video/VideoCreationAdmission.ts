import type { GenerationRun } from '@hoodmagic/generation-core'
import type { PreparedVideoExecution } from './VideoGenerationRequestPreparer'
import type { VideoGenerationMode, VideoOperationParameters } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { resolveVideoProductPolicy } from '../../../media/registry/VideoProductPolicy'
import { videoProductInputIssue } from './VideoProductInputs'

/** Create-only admission. Existing task reconciliation must use the frozen route, not today's product menu. */
export function videoCreationDenial(
  binding: MainOnlyResolvedProviderRuntimeBinding,
  baseUrl: string | undefined,
  controls: VideoOperationParameters & { generationMode: VideoGenerationMode; duration: number; ratio: string },
  references: Parameters<typeof videoProductInputIssue>[2],
) {
  const { providerDefinitionId, adapterId, upstreamModel, contractVersion, endpointSchemaId } = binding
  if (!providerDefinitionId) return 'video_generation_catalog_invalid'
  const result = resolveVideoProductPolicy({ providerDefinitionId, adapterId, upstreamModel, contractVersion, endpointSchemaId, baseUrl })
  if (!result.ok) return 'video_generation_catalog_invalid'
  if (videoProductInputIssue(result.policy, controls, references)) return 'video_generation_request_invalid'
  return undefined
}

/** Check the exact materialized request once more at the sole new-task POST boundary. */
export function videoSubmissionDenial({ binding, request }: PreparedVideoExecution, run: GenerationRun) {
  const { adapterId, contractVersion, provider, config } = binding
  const frozen = run.configurationSnapshot
  if (!adapterId || !contractVersion || binding.contract !== `${adapterId}.v${contractVersion}` ||
      config.transportContract || !binding.modelConfigId || request.modelConfigId !== binding.modelConfigId ||
      frozen.modelConfigId !== binding.modelConfigId || frozen.providerId !== binding.providerProfileId ||
      frozen.modelId !== request.model || frozen.generationMode !== request.mode || request.model !== config.defaultModel)
    return 'video_generation_catalog_invalid'
  const result = resolveVideoProductPolicy({ providerDefinitionId: provider, adapterId, contractVersion,
    upstreamModel: request.model, baseUrl: config.baseUrl })
  if (!result.ok) return 'video_generation_catalog_invalid'
  const media = request.content.filter(item => item.type !== 'text').map(item => ({
    mediaKind: item.type === 'image_url' ? 'image' as const : item.type === 'video_url' ? 'video' as const : 'audio' as const,
    role: item.role ?? 'unassigned',
  }))
  if (videoProductInputIssue(result.policy, { ...request, generationMode: request.mode }, media))
    return 'video_generation_request_invalid'
  return undefined
}
