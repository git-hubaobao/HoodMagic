import { type ImageParameterEvidence, sanitizeImageParameterEvidence } from '@hoodmagic/image-core'
import type { Image2RequestSummary } from '@hoodmagic/provider-adapters'
import type { PreparedImageProviderRequest } from './imageProviderService.types'

export const prepareImageParameterEvidence = (prepared: PreparedImageProviderRequest): ImageParameterEvidence => {
  const r = prepared.task.request
  const intent = {
    mode:
      r.editMode === 'masked_edit'
        ? ('edit' as const)
        : r.editMode === 'reference'
          ? ('reference' as const)
          : ('generation' as const),
    ...r.parameterSelection,
    ...(r.advancedOptions?.thinkingLevel ? { nativeThinkingLevel: r.advancedOptions.thinkingLevel } : {}),
    size: r.editMode === 'masked_edit' ? (r.editSizeOverride ?? 'provider_defined') : r.size,
    quality: r.quality,
    outputFormat: r.outputFormat,
    n: r.count,
    imageCount: r.referenceImageCount ?? r.referenceImages?.length ?? 0,
    hasMask: !!r.mask,
  }
  return {
    version: 1,
    intent,
    frozen: {
      ...intent,
      size: r.editMode === 'masked_edit' ? (r.editSizeOverride ?? 'provider_defined') : r.size,
      adapterId: prepared.execution.adapterId,
      contractVersion: 1,
    },
    stage: 'prepared',
    outputs: [],
  }
}

export const withImageRequestEvidence = (
  evidence: ImageParameterEvidence,
  summary: Image2RequestSummary | undefined,
): ImageParameterEvidence => {
  if (!summary) return evidence
  // Error summaries are intentionally narrower than the wire callback. Do not
  // erase already captured request facts when recording a later HTTP failure.
  const nativeImageConfig = summary.nativeImageConfig ?? evidence.sent?.nativeImageConfig
  const nativeThinkingLevel = summary.nativeThinkingLevel ?? evidence.sent?.nativeThinkingLevel
  return sanitizeImageParameterEvidence({
    ...evidence,
    sent: { ...evidence.sent, ...summary, ...(nativeImageConfig ? { nativeImageConfig, size: 'not_sent' } : {}) },
    transport: summary.transport ? { ...summary.transport, nativeImageConfig, nativeThinkingLevel } : evidence.transport,
    response: {
      httpStatus: summary.httpStatus,
      requestId: summary.responseRequestId,
      returnedCount: summary.returnedImageCount,
      declaredSize: summary.responseDeclaredSize,
      declaredQuality: summary.responseDeclaredQuality,
      declaredOutputFormat: summary.responseDeclaredOutputFormat,
      imageFields: summary.responseImageFields,
    },
    stage: summary.httpStatus === undefined ? 'request' : 'response',
  })!
}
