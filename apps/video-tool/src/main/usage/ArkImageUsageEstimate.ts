import type { ImageTask } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { CanonicalUsageMetric, CanonicalUsageRecord, UsageEstimateBasis } from '../../shared/usage/canonicalUsageTypes'

/** Official document 1541523 and its linked exact-model list 1330310, read 2026-10-10. */
export const ARK_IMAGE_OUTPUT_USAGE_RULE = Object.freeze({
  policyId: 'ark-image-output-area',
  policyVersion: '2026-10-10.1',
  sourceUrl: 'https://docs.volcengine.com/docs/ark/image-generation-api',
  sourceVersion: '2026-09-22T04:13:35Z',
  sourceSha256: 'e350ac947953b00d7bc42f8e29ca3242687f848b6ff2838a81011827d2ad4b0b',
  verifiedAt: '2026-10-09T19:10:01.857Z',
  modelScopeSource: Object.freeze({
    sourceUrl: 'https://docs.volcengine.com/docs/ark/model-list',
    sourceVersion: '2026-10-09T09:49:07Z',
    sourceSha256: '1b2cdd9b378dcf24739bdeba198a593a010ffa5e7b4718f1961d486a31b9c1a1',
    verifiedAt: '2026-10-09T19:10:01.894Z',
  }),
})
// Exact versions only. This grants a usage rule, never generation capability.
const models = new Set([
  'doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915',
  'doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128',
  'doubao-seedream-4-5-251128', 'doubao-seedream-4-0-250828',
])
const unavailable = (reason: string): CanonicalUsageMetric => ({ name: 'output_tokens', value: null, completeness: 'unknown', evidence: { kind: 'unavailable', reason } })
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** Uses only committed decoded artifact dimensions and the completed response/output contract. No IO. */
export function estimateArkImageOutputUsage(task: ImageTask, data: VideoToolData, previous?: CanonicalUsageRecord): CanonicalUsageMetric {
  const model = task.request.upstreamModelSnapshot
  if (!models.has(model)) return unavailable('image_model_rule_not_verified')
  const binding = task.request.runtimeBinding
  const evidence = task.parameterEvidence
  if (!binding || binding.adapterId !== 'volcengine.ark-images' || binding.contractVersion !== 1 || binding.upstreamModel !== model ||
    binding.providerProfileId !== task.request.providerProfileId || binding.modelConfigId !== task.request.modelConfigId ||
    evidence?.version !== 1 || evidence.frozen.adapterId !== binding.adapterId || evidence.frozen.contractVersion !== 1) return unavailable('image_usage_contract_not_verified')
  const connection = data.providerConfigurationV5?.providerConnections.find(item => item.id === binding.providerConnectionId)
  // A previously admitted immutable basis remains valid when the connection is deleted.
  const frozenScope = previous?.connectionId === binding.providerConnectionId && previous.modelConfigId === binding.modelConfigId &&
    previous.metrics.some(metric => metric.name === 'output_tokens' && metric.evidence.kind === 'estimated' &&
      metric.evidence.policyId === ARK_IMAGE_OUTPUT_USAGE_RULE.policyId && metric.evidence.basis?.sourceSha256 === ARK_IMAGE_OUTPUT_USAGE_RULE.sourceSha256 &&
      'kind' in metric.evidence.basis.inputs && metric.evidence.basis.inputs.model === model)
  if (!frozenScope && (!connection || connection.providerProfileId !== binding.providerProfileId || connection.endpointSchemaId !== 'endpoint.volcengine-ark.v1')) return unavailable('image_usage_contract_not_verified')
  const result = task.result
  if (task.status !== 'succeeded' || !result || result.outputContractVersion !== 1 || !positive(result.outputCount) ||
    !result.artifactIds.length || result.artifactIds.length > 32 || result.artifactIds.length !== result.outputCount ||
    new Set(result.artifactIds).size !== result.artifactIds.length || evidence.stage !== 'completed' ||
    evidence.response?.httpStatus !== 200 || evidence.response.returnedCount !== result.outputCount ||
    evidence.outputs.some(output => output.status === 'rejected' || output.status === 'excess')) return unavailable('image_successful_outputs_incomplete')
  const reportedCount = previous?.metrics.find(metric => metric.name === 'image_count' && metric.evidence.kind === 'reported' && metric.completeness === 'complete')?.value
  if (reportedCount !== undefined && reportedCount !== null && reportedCount !== result.outputCount) return unavailable('image_successful_outputs_incomplete')
  const artifacts = data.imageArtifacts.filter(artifact => artifact.taskId === task.id)
  if (artifacts.length !== result.outputCount || new Set(artifacts.map(artifact => artifact.id)).size !== artifacts.length ||
    new Set(artifacts.map(artifact => artifact.outputId)).size !== artifacts.length ||
    new Set(artifacts.map(artifact => artifact.outputIndex)).size !== artifacts.length) return unavailable('image_successful_outputs_incomplete')
  const accepted = evidence.outputs.filter(output => output.status === 'accepted')
  if (accepted.length !== artifacts.length || new Set(accepted.map(output => output.outputIndex)).size !== accepted.length) return unavailable('image_successful_outputs_incomplete')
  const outputs: { outputIndex: number; width: number; height: number }[] = []
  let area = 0
  for (const id of result.artifactIds) {
    const artifact = artifacts.find(item => item.id === id)
    if (!artifact || !Number.isSafeInteger(artifact.outputIndex) || artifact.outputIndex < 0 || !positive(artifact.width) || !positive(artifact.height)) return unavailable('image_output_dimensions_missing')
    const facts = accepted.find(output => output.outputIndex === artifact.outputIndex)
    if (!facts || facts.width !== artifact.width || facts.height !== artifact.height) return unavailable('image_output_dimensions_inconsistent')
    area += artifact.width * artifact.height
    if (!Number.isSafeInteger(area)) return unavailable('image_output_area_overflow')
    outputs.push({ outputIndex: artifact.outputIndex, width: artifact.width, height: artifact.height })
  }
  // The source says "后取整", without defining floor/ceil/nearest. Exact quotients need no invented direction.
  const tokens = area / 256
  if (!Number.isSafeInteger(tokens)) return unavailable('image_rounding_rule_not_verified')
  outputs.sort((left, right) => left.outputIndex - right.outputIndex)
  const basis: UsageEstimateBasis = {
    sourceUrl: ARK_IMAGE_OUTPUT_USAGE_RULE.sourceUrl, sourceVersion: ARK_IMAGE_OUTPUT_USAGE_RULE.sourceVersion,
    sourceSha256: ARK_IMAGE_OUTPUT_USAGE_RULE.sourceSha256, verifiedAt: ARK_IMAGE_OUTPUT_USAGE_RULE.verifiedAt,
    modelScopeSource: ARK_IMAGE_OUTPUT_USAGE_RULE.modelScopeSource,
    inputs: { kind: 'image-output-area', model, adapterId: 'volcengine.ark-images', contractVersion: 1, returnedCount: result.outputCount, denominator: 256, rounding: 'exact-integer', outputs },
  }
  return { name: 'output_tokens', value: tokens, completeness: 'complete', evidence: { kind: 'estimated', policyId: ARK_IMAGE_OUTPUT_USAGE_RULE.policyId, policyVersion: ARK_IMAGE_OUTPUT_USAGE_RULE.policyVersion, basis } }
}
