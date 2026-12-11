import type { VideoTask } from '@hoodmagic/video-core'
import type { VideoTokenEstimateSnapshot } from './usageTypes'
import { estimateVolcengineVideoTokens, finitePositive } from './videoTokenUsage'

/** Official document 1544106, fetched from its public document API on 2026-10-10 (Asia/Shanghai). */
export const SEEDANCE_USAGE_RULE = Object.freeze({
  policyId: 'seedance-video-token',
  policyVersion: '2026-10-10.1',
  sourceUrl: 'https://docs.volcengine.com/docs/ark/model-pricing',
  sourceVersion: '2026-10-08T09:09:03Z',
  sourceSha256: '84f4d3dfd35641e8ddc17966b441db3d5dc5b4d6a8a4b8c8b32af4d33ce31187',
  verifiedAt: '2026-10-09T18:38:30.000Z',
})
const models = new Set(['doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615', 'doubao-seedance-2-5-260628'])
export type ReviewedVideoUsageResult =
  | Readonly<{ accuracy: 'estimated'; tokens: number; inputs: Readonly<{ model: string; inputDurationSeconds: number; outputDurationSeconds: number; width: number; height: number; framesPerSecond: number; denominator: number }> }>
  | Readonly<{ accuracy: 'unavailable'; reason: string }>

/** Production admission for the historical formula. Caller policy flags/floors never establish official support. */
export function estimateReviewedVideoUsage(task: VideoTask, snapshot: VideoTokenEstimateSnapshot): ReviewedVideoUsageResult {
  const model = task.upstreamModel ?? task.request?.model ?? task.model
  if (task.provider !== 'volcengine' || !models.has(model)) return { accuracy: 'unavailable', reason: 'model_rule_not_verified' }
  // 2.5 Draft has two separately measured tasks. The old 0.7/0.6 discounts are not a 2.5 rule.
  if (snapshot.draftMode !== 'off') return { accuracy: 'unavailable', reason: 'draft_stage_metadata_missing' }
  const content = task.request?.content ?? []
  const hasInputVideo = snapshot.minimumFloorRequired || (snapshot.inputVideoDurationSeconds ?? 0) > 0 || content.some(item => item.type === 'video_url') || task.request?.primarySource !== undefined
  // The current official page links a separate floor table. No numeric floor has been verified for this exact tuple.
  if (hasInputVideo) return { accuracy: 'unavailable', reason: 'minimum_token_policy_missing' }
  const result = estimateVolcengineVideoTokens({ ...snapshot, inputVideoDurationSeconds: 0, minimumFloorRequired: false })
  if (result.accuracy !== 'estimated') return result
  // Canonical counters are integers. Rounding a fractional formula without an official rule would invent precision.
  if (!Number.isSafeInteger(result.tokens) || result.tokens < 0 || !finitePositive(snapshot.framesPerSecond)) return { accuracy: 'unavailable', reason: 'formula_rounding_rule_missing' }
  return { accuracy: 'estimated', tokens: result.tokens, inputs: Object.freeze({
    model, inputDurationSeconds: 0, outputDurationSeconds: snapshot.outputVideoDurationSeconds!,
    width: snapshot.outputWidth!, height: snapshot.outputHeight!, framesPerSecond: snapshot.framesPerSecond!, denominator: 1024,
  }) }
}
