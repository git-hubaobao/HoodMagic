import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { describe, expect, it } from 'vitest'
import { mergeCanonicalUsageRecord, parseCanonicalUsageRecord, tokenMeasurement } from '../../shared/usage/canonicalUsage'
import { projectImageUsage } from './CanonicalUsageProjection'

const now = '2026-10-10T00:00:00.000Z'
function fixture(model = 'doubao-seedream-5-0-pro-260628') {
  const data = createDefaultVideoToolData()
  const task: ImageTask = {
    id: 'ark-image-usage', type: 'image_generation', status: 'succeeded', createdAt: now, updatedAt: now, finishedAt: now,
    request: {
      providerProfileId: 'ark-profile', modelConfigId: 'ark-model', upstreamModelSnapshot: model,
      configurationFingerprint: 'fixture-fingerprint', prompt: 'fixture', size: '2048x2048', quality: 'auto', outputFormat: 'png', count: 2,
      origin: { kind: 'chat', workspaceItemId: 'chat-ark' },
      runtimeBinding: { providerProfileId: 'ark-profile', modelConfigId: 'ark-model', providerConnectionId: 'ark-connection', adapterId: 'volcengine.ark-images', contractVersion: 1, upstreamModel: model, capabilityFingerprint: 'fixture-capability' },
    },
    result: { artifactIds: ['image-0', 'image-1'], outputCount: 2, failedOutputCount: 0, outputContractVersion: 1 },
    parameterEvidence: {
      version: 1, intent: {}, frozen: { adapterId: 'volcengine.ark-images', contractVersion: 1 }, stage: 'completed',
      response: { httpStatus: 200, returnedCount: 2 },
      outputs: [{ outputIndex: 0, source: 'base64', status: 'accepted', width: 1024, height: 1024 }, { outputIndex: 1, source: 'base64', status: 'accepted', width: 1536, height: 1024 }],
    },
  }
  const artifact = (id: string, outputIndex: number, width: number): ImageArtifact => ({
    id, taskId: task.id, outputId: `output-${outputIndex}`, outputIndex, filePath: `fixture-${id}.png`, fileUrl: `hoodmagic-image://artifact/${id}`,
    mimeType: 'image/png', width, height: 1024, sizeBytes: 100, source: 'provider_base64', contentHash: `fixture-${id}`, contentIdentity: `fixture-${id}`, promotions: [], createdAt: now,
  })
  data.imageTasks = [task]
  data.imageArtifacts = [artifact('image-0', 0, 1024), artifact('image-1', 1, 1536)]
  data.providerConfigurationV5 = { ...data.providerConfigurationV5!, providerConnections: [
    { id: 'ark-connection', providerProfileId: 'ark-profile', slotId: 'image-generation', endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: {}, credentialSchemaId: 'credential.openai-bearer.v1', credentialBindingId: 'fixture-credential-binding', enabled: true },
  ] }
  const project = () => projectImageUsage(task, data, async () => ({ owner: null, sourceAvailability: 'unresolved' }))
  return { data, task, project }
}

describe('reviewed Ark image output-token projection', () => {
  it.each(['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915', 'doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128', 'doubao-seedream-4-5-251128', 'doubao-seedream-4-0-250828'])('uses all successful actual pixels for %s without inventing input or total', async model => {
    const f = fixture(model)
    const { record } = await f.project()
    expect(record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({
      value: 10240, completeness: 'complete', evidence: { kind: 'estimated', policyId: 'ark-image-output-area', policyVersion: '2026-10-10.1',
        basis: { sourceVersion: '2026-09-22T04:13:35Z', inputs: { kind: 'image-output-area', model, denominator: 256, returnedCount: 2, outputs: [{ outputIndex: 0, width: 1024, height: 1024 }, { outputIndex: 1, width: 1536, height: 1024 }] } },
      },
    })
    expect(record.metrics.some(metric => metric.name === 'input_tokens' || metric.name === 'total_tokens')).toBe(false)
    expect(tokenMeasurement(record)).toEqual({ status: 'partial', total: null })
    expect(parseCanonicalUsageRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
  })
  it.each(['unknown-model', 'doubao-seedream-5-0-pro', 'doubao-seedream-5-0-pro-999999'])('rejects an unreviewed or non-versioned model %s', async model => {
    const f = fixture(model)
    const record = (await f.project()).record
    expect(record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: null, evidence: { kind: 'unavailable', reason: 'image_model_rule_not_verified' } })
  })
  it.each(['adapter', 'version', 'third-party'] as const)('excludes another contract scope: %s', async kind => {
    const f = fixture()
    if (kind === 'adapter') f.task.request.runtimeBinding = { ...f.task.request.runtimeBinding!, adapterId: 'openai.images' }
    if (kind === 'version') f.task.parameterEvidence!.frozen.contractVersion = 2
    if (kind === 'third-party') f.data.providerConfigurationV5 = { ...f.data.providerConfigurationV5!, providerConnections: [{ ...f.data.providerConfigurationV5!.providerConnections[0]!, endpointSchemaId: 'endpoint.openai-compatible.v1' }] }
    expect((await f.project()).record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: null, evidence: { reason: 'image_usage_contract_not_verified' } })
  })
  it.each(['dimension', 'artifact', 'returned-count', 'duplicate-id', 'duplicate-index', 'rejected-output', 'evidence-mismatch'] as const)('does not claim complete estimation with incomplete successful outputs: %s', async kind => {
    const f = fixture()
    if (kind === 'dimension') delete f.data.imageArtifacts[1]!.height
    if (kind === 'artifact') f.data.imageArtifacts.pop()
    if (kind === 'returned-count') f.task.parameterEvidence!.response!.returnedCount = 3
    if (kind === 'duplicate-id') f.task.result!.artifactIds = ['image-0', 'image-0']
    if (kind === 'duplicate-index') f.data.imageArtifacts[1]!.outputIndex = 0
    if (kind === 'rejected-output') f.task.parameterEvidence!.outputs[1]!.status = 'rejected'
    if (kind === 'evidence-mismatch') f.task.parameterEvidence!.outputs[1]!.width = 4096
    expect((await f.project()).record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: null, evidence: { kind: 'unavailable' } })
  })
  it('does not guess a rounding direction when the official integer conversion is ambiguous', async () => {
    const f = fixture()
    f.data.imageArtifacts[0]!.width = 1025; f.data.imageArtifacts[0]!.height = 1025
    f.task.parameterEvidence!.outputs[0]!.width = 1025; f.task.parameterEvidence!.outputs[0]!.height = 1025
    expect((await f.project()).record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: null, evidence: { reason: 'image_rounding_rule_not_verified' } })
  })
  it('sums every successful image area before integer conversion', async () => {
    const f = fixture()
    for (const [index, width] of [1025, 1535].entries()) {
      f.data.imageArtifacts[index]!.width = width; f.data.imageArtifacts[index]!.height = 1025
      f.task.parameterEvidence!.outputs[index]!.width = width; f.task.parameterEvidence!.outputs[index]!.height = 1025
    }
    expect((await f.project()).record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: 10250, completeness: 'complete' })
  })
  it('replaces the same output estimate with a real zero and cannot revive it on projection replay', async () => {
    const estimated = (await fixture().project()).record
    expect(estimated.metrics.find(metric => metric.name === 'output_tokens')?.value).toBe(10240)
    const reported = { ...estimated, observationSequence: estimated.observationSequence + 1, metrics: [{ name: 'output_tokens' as const, value: 0, completeness: 'complete' as const, evidence: { kind: 'reported' as const, sourcePath: 'usage.output_tokens', receiptRevision: 'final' } }] }
    const merged = mergeCanonicalUsageRecord(estimated, reported)
    expect(merged.metrics.filter(metric => metric.name === 'output_tokens')).toEqual(reported.metrics)
    expect(mergeCanonicalUsageRecord(merged, estimated).metrics.filter(metric => metric.name === 'output_tokens')).toEqual(reported.metrics)
  })
  it('does not treat image dimensions as a basis for total or input tokens', async () => {
    const estimated = (await fixture().project()).record
    for (const name of ['input_tokens', 'total_tokens'] as const) {
      expect(() => parseCanonicalUsageRecord({ ...estimated, metrics: estimated.metrics.map(metric => metric.name === 'output_tokens' ? { ...metric, name } : metric) })).toThrow('cannot impersonate')
    }
  })
  it('accepts fewer returned images than requested only when all returned successes are accounted for', async () => {
    const f = fixture()
    f.task.request.count = 3
    f.task.result!.failedOutputCount = 1
    f.task.parameterEvidence!.outputs.push({ outputIndex: 2, source: 'unknown', status: 'missing' })
    expect((await f.project()).record.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: 10240, completeness: 'complete' })
  })
})
