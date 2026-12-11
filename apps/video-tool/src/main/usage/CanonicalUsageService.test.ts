import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAcceptedGenerationRun, type GenerationRun, type MediaKind } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { createPrimaryWorkflow, createVideoTokenEstimateSnapshot, VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY, type VideoTask } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usageFixtureMetric, usageFixtureRecord } from '../../shared/usage/canonicalUsageFixtures'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { publishVideoToolDataCommitted } from '../persistence/VideoToolDataEvents'
import { readStoredWorkflow } from '../workflows/workflowRepositorySupport'
import { CanonicalUsageService } from './CanonicalUsageService'
import { canonicalAttemptId } from './CanonicalUsageProjection'
import { recordCanonicalUsageReceipt } from './CanonicalUsageReceiptEvents'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'

const time = '2026-09-30T00:00:00.000Z'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
const query = { timezone: 'UTC' }

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-canonical-service-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanups.push(() => store.close())
  const base = { title: 'Fixture workspace', createdAt: time, updatedAt: time, sortOrder: 0 }
  const data = createDefaultVideoToolData()
  data.workspaceItems = [
    { ...base, id: 'canvas-A', kind: 'canvas', workflowOwnerId: 'canvas-A' },
    { ...base, id: 'chat-A', kind: 'chat', taskIds: [] },
    { ...base, id: 'chat-B', kind: 'chat', taskIds: [] },
  ]
  data.activeWorkspaceItem = { kind: 'chat', id: 'chat-B' }
  const workflow = createPrimaryWorkflow('canvas-A', time)
  const getWorkflow = vi.fn(async () => workflow)
  const reportFailure = vi.fn()
  let gate: Promise<void> | undefined
  const readData = vi.fn(async () => { await gate; return data })
  const createService = () => {
    const service = new CanonicalUsageService({ store, dataDirectory: root, dataPath: join(root, 'data.json'), readData, getWorkflow, getArtifacts: async () => [], reportFailure })
    cleanups.push(() => service.dispose())
    return service
  }
  const service = createService()
  const changed = () => publishVideoToolDataCommitted(join(root, 'data.json'))
  let sequence = 0
  const insert = async (id: string, mediaKind: MediaKind = 'video', overrides: Partial<GenerationRun> = {}) => {
    const accepted = createAcceptedGenerationRun({ type: 'start_generation', commandId: `command-${id}`, workflowId: workflow.id, nodeId: 'video-1', mediaKind, inputSnapshot: { prompt: 'private-fixture-prompt' }, configurationSnapshot: { providerProfileId: 'fixture-provider', modelConfigId: 'fixture-model', upstreamModel: 'fixture-upstream' }, submittedBy: 'user', expectedNodeRevision: 0 }, ++sequence, { clock: { now: () => time }, ids: { nextId: () => id } })
    const run: GenerationRun = { ...accepted, ...overrides }
    await store.transact(run.workflowId, async (unit) => { await unit.insertRun(run) })
    changed()
    return run
  }
  const task = (id: string, overrides: Partial<VideoTask> = {}): VideoTask => ({ id, provider: 'volcengine', model: 'fixture-video-model', status: 'succeeded', conversationId: 'chat-A', usage: { totalTokens: 7 }, createdAt: time, updatedAt: time, ...overrides })
  return { root, store, service, createService, data, workflow, getWorkflow, reportFailure, readData, changed, insert, task, setReadGate: (value: Promise<void> | undefined) => { gate = value } }
}

describe('real Main usage projection, receipt capture and source location', () => {
  it.each(['chat', 'durable-canvas'] as const)('persists complete Ark output estimation through connection deletion/restart, then replaces it with repeated real zero (%s)', async origin => {
    const f = await fixture()
    const model = 'doubao-seedream-5-0-pro-260628'
    const task: ImageTask = {
      id: 'ark-image-estimate', type: 'image_generation', status: 'succeeded', createdAt: time, updatedAt: time, finishedAt: time,
      request: { providerProfileId: 'ark-profile', modelConfigId: 'ark-model', upstreamModelSnapshot: model, configurationFingerprint: 'fixture', prompt: 'fixture', size: '2048x2048', quality: 'auto', outputFormat: 'png', count: 2, origin: { kind: 'chat', workspaceItemId: 'chat-A' },
        runtimeBinding: { providerProfileId: 'ark-profile', modelConfigId: 'ark-model', providerConnectionId: 'ark-connection', adapterId: 'volcengine.ark-images', contractVersion: 1, upstreamModel: model, capabilityFingerprint: 'fixture' } },
      result: { artifactIds: ['ark-output-0', 'ark-output-1'], outputCount: 2, failedOutputCount: 0, outputContractVersion: 1 },
      parameterEvidence: { version: 1, intent: {}, frozen: { adapterId: 'volcengine.ark-images', contractVersion: 1 }, stage: 'completed', response: { httpStatus: 200, returnedCount: 2 },
        outputs: [{ outputIndex: 0, source: 'base64', status: 'accepted', width: 1024, height: 1024 }, { outputIndex: 1, source: 'base64', status: 'accepted', width: 1536, height: 1024 }] },
    }
    const artifact = (outputIndex: number, width: number): ImageArtifact => ({ id: `ark-output-${outputIndex}`, taskId: task.id, outputId: `ark-output-${outputIndex}`, outputIndex, filePath: join(f.root, `fixture-${outputIndex}.png`), fileUrl: `hoodmagic-image://artifact/ark-output-${outputIndex}`, mimeType: 'image/png', width, height: 1024, sizeBytes: 1, source: 'provider_base64', contentHash: `fixture-${outputIndex}`, contentIdentity: `fixture-${outputIndex}`, promotions: [], createdAt: time })
    if (origin === 'durable-canvas') {
      const run = await f.insert('durable-ark-image', 'image', { status: 'succeeded', completedAt: time, configurationSnapshot: { providerProfileId: 'ark-profile', providerConnectionId: 'ark-connection', modelConfigId: 'ark-model', upstreamModel: model } })
      task.request.origin = { kind: 'workflow', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id }
    }
    f.data.imageTasks = [task]; f.data.imageArtifacts = [artifact(0, 1024), artifact(1, 1536)]
    f.data.providerConfigurationV5 = { ...f.data.providerConfigurationV5!, providerConnections: [{ id: 'ark-connection', providerProfileId: 'ark-profile', slotId: 'image-generation', endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: {}, credentialSchemaId: 'credential.openai-bearer.v1', credentialBindingId: 'fixture-credential-binding', enabled: true }] }
    await f.service.initialize()
    const estimated = await f.service.query(query)
    expect(estimated.summary).toMatchObject({ totalAttempts: 1, partialAttempts: 1, estimatedTokens: 0, confirmedTokens: 0 })
    expect(estimated.items[0]?.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: 10240, evidence: { kind: 'estimated', basis: { modelScopeSource: { sourceVersion: '2026-10-09T09:49:07Z' } } } })
    await recordCanonicalUsageReceipt({ kind: 'legacy_image_task', id: task.id }, [usageFixtureMetric('image_count', 3)])
    expect((await f.service.query(query)).items[0]?.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: null, evidence: { reason: 'image_successful_outputs_incomplete' } })
    await recordCanonicalUsageReceipt({ kind: 'legacy_image_task', id: task.id }, [usageFixtureMetric('image_count', 2)])
    expect((await f.service.query(query)).items[0]?.metrics.find(metric => metric.name === 'output_tokens')?.value).toBe(10240)
    // Artifact facts affect projection even without a task revision.
    delete f.data.imageArtifacts[1]!.height; f.changed()
    expect((await f.service.query(query)).items[0]?.metrics.find(metric => metric.name === 'output_tokens')).toMatchObject({ value: null, evidence: { kind: 'unavailable' } })
    f.data.imageArtifacts[1]!.height = 1024; f.changed()
    expect((await f.service.query(query)).items[0]?.metrics.find(metric => metric.name === 'output_tokens')?.value).toBe(10240)
    f.data.providerConfigurationV5 = { ...f.data.providerConfigurationV5!, providerConnections: [] }; f.changed()
    await f.service.dispose()
    const restarted = f.createService(); await restarted.initialize()
    expect((await restarted.query(query)).items[0]?.metrics.find(metric => metric.name === 'output_tokens')?.value).toBe(10240)
    for (let replay = 0; replay < 3; replay++) await recordCanonicalUsageReceipt({ kind: 'legacy_image_task', id: task.id }, [usageFixtureMetric('output_tokens', 0), usageFixtureMetric('total_tokens', 0)])
    const actual = await restarted.query(query)
    expect(actual.summary).toMatchObject({ totalAttempts: 1, reportedAttempts: 1, confirmedTokens: 0, estimatedTokens: 0 })
    expect(actual.items[0]?.metrics.filter(metric => metric.name === 'output_tokens')).toEqual([usageFixtureMetric('output_tokens', 0)])
    await restarted.dispose()
    const again = f.createService(); await again.initialize()
    expect((await again.query(query)).summary).toEqual(actual.summary)
    expect((await again.query(query)).items[0]?.metrics.some(metric => metric.name === 'output_tokens' && metric.evidence.kind === 'estimated')).toBe(false)
  })
  it('does not charge a legacy task linked to imported recovery history, even after a receipt replay', async () => {
    const f = await fixture()
    const imported = await f.insert('imported-recovery-run', 'video', { submittedBy: 'recovery' })
    f.data.tasks = [f.task('imported-legacy-task', { origin: { kind: 'workflow', projectId: 'canvas-A', workflowId: imported.workflowId, nodeId: imported.nodeId, runId: imported.id }, usage: { totalTokens: 999 } })]
    await f.service.initialize()
    await recordCanonicalUsageReceipt({ kind: 'legacy_video_task', id: 'imported-legacy-task' }, [usageFixtureMetric('total_tokens', 999)])
    expect((await f.service.query(query)).summary).toMatchObject({ totalAttempts: 0, confirmedTokens: 0 })
  })
  it('freezes a catalog upstream model for an ID-only run and retains it after configuration deletion', async () => {
    const f = await fixture()
    f.data.providerConfigurationV5 = { ...f.data.providerConfigurationV5!, mediaModelConfigs: [{ id: 'fixture-model', providerConnectionId: 'fixture-connection', mediaKind: 'image', label: 'Custom model label', upstreamModel: 'gpt-image-2', adapterId: 'openai.images', contractVersion: 1, capabilitySchemaId: 'capability.openai.images.v1', capabilityValues: {}, enabled: true }] }
    await f.insert('id-only-history', 'image', { configurationSnapshot: { modelConfigId: 'fixture-model', providerProfileId: 'fixture-provider' } })
    await f.service.initialize()
    expect((await f.service.query(query)).items[0]?.modelLabelSnapshot).toBe('gpt-image-2')
    f.data.providerConfigurationV5 = { ...f.data.providerConfigurationV5!, mediaModelConfigs: [] }; f.changed()
    await f.service.dispose()
    const restarted = f.createService(); await restarted.initialize()
    expect((await restarted.query(query)).items[0]?.modelLabelSnapshot).toBe('gpt-image-2')
  })
  it('persists the reviewed source/inputs then replaces an estimate with a deduplicated real zero through restart', async () => {
    const f = await fixture()
    const video = f.task('estimate-then-report', { model: 'doubao-seedance-2-0-260128',
      tokenEstimateSnapshot: createVideoTokenEstimateSnapshot({ policy: VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY, resolution: '720p', ratio: '16:9', outputDurationSeconds: 5, hasInputVideo: false }),
    })
    delete video.usage
    f.data.tasks = [video]
    await f.service.initialize()
    const estimated = await f.service.query(query)
    expect(estimated.summary).toMatchObject({ totalAttempts: 1, estimatedTokens: 108000, confirmedTokens: 0 })
    expect(estimated.items[0]?.metrics[0]?.evidence).toMatchObject({ kind: 'estimated', policyVersion: '2026-10-10.1', basis: { sourceVersion: '2026-10-08T09:09:03Z', inputs: { width: 1280, height: 720, outputDurationSeconds: 5 } } })
    for (let i = 0; i < 3; i++) await recordCanonicalUsageReceipt({ kind: 'legacy_video_task', id: video.id }, [usageFixtureMetric('total_tokens', 0)], '2026-10-10T00:00:00.000Z')
    const reported = await f.service.query(query)
    expect(reported.summary).toMatchObject({ totalAttempts: 1, estimatedTokens: 0, confirmedTokens: 0, reportedAttempts: 1 })
    expect(reported.items[0]?.metrics.filter(metric => metric.name === 'total_tokens')).toHaveLength(1)
    await f.service.dispose()
    const restarted = f.createService()
    await restarted.initialize()
    expect((await restarted.query(query)).summary).toEqual(reported.summary)
  })
  it.each(['text', 'image', 'video', 'audio'] as const)('keeps total-only/partial/final receipts for %s through duplicate observation and restart', async mediaKind => {
    const f = await fixture()
    await f.insert(`matrix-${mediaKind}`, mediaKind)
    await f.service.initialize()
    const target = { kind: 'run' as const, id: `matrix-${mediaKind}` }
    await recordCanonicalUsageReceipt(target, [usageFixtureMetric('total_tokens', 5, 'partial')])
    expect((await f.service.query(query)).summary).toMatchObject({ partialAttempts: 1, confirmedTokens: 0 })
    for (let i = 0; i < 3; i++) await recordCanonicalUsageReceipt(target, [usageFixtureMetric('total_tokens', 0)])
    const page = await f.service.query(query)
    expect(page.summary).toMatchObject({ totalAttempts: 1, reportedAttempts: 1, confirmedTokens: 0 })
    expect(page.items[0]?.metrics.filter(metric => metric.name.endsWith('_tokens'))).toHaveLength(1)
    await f.service.dispose()
    const restarted = f.createService(); await restarted.initialize()
    expect((await restarted.query(query)).summary).toEqual(page.summary)
  })
  it('retains deleted Canvas attempts when the actual workflow repository reports a missing document', async () => {
    const f = await fixture()
    await f.insert('deleted-canvas-run')
    f.getWorkflow.mockImplementation(() => readStoredWorkflow({ workflowId: f.workflow.id, workflowsDirectory: join(f.root, 'absent-workflows') }))
    const page = await f.service.query(query)
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.sourceAvailability).toBe('deleted')
    expect(page.summary).toMatchObject({ totalAttempts: 1, unavailableAttempts: 1 })
  })
  it('isolates one malformed legacy record, retries it after repair and reports incomplete totals', async () => {
    const f = await fixture()
    f.data.tasks = [f.task('invalid-date', { createdAt: 'invalid-date' }), f.task('valid-task')]
    const page = await f.service.query(query)
    expect(page.items.map(item => item.attemptId)).toEqual([canonicalAttemptId('legacy-video', 'valid-task')])
    expect(page.projection).toMatchObject({ state: 'incomplete', skippedRecords: 1 })
    expect(page.summary.confirmedTokens).toBe(7)
    f.data.tasks[0] = { ...f.data.tasks[0]!, createdAt: time }
    const repaired = await f.service.query(query)
    expect(repaired.projection).toMatchObject({ state: 'complete', skippedRecords: 0 })
    expect(repaired.summary).toMatchObject({ totalAttempts: 2, confirmedTokens: 14 })
  })
  it('keeps valid records readable with a corrupt pending receipt and does not hide global store errors', async () => {
    const f = await fixture()
    f.data.tasks = [f.task('valid-task')]
    await f.service.initialize()
    const receipts = join(f.root, 'canonical-usage', 'receipts')
    await mkdir(receipts, { recursive: true })
    await writeFile(join(receipts, `${'a'.repeat(64)}.json`), '{broken')
    const page = await f.service.query(query)
    expect(page.summary.confirmedTokens).toBe(7)
    expect(page.projection).toMatchObject({ state: 'incomplete' })
    expect(page.projection?.issues.some(issue => issue.stage === 'receipts')).toBe(true)
    await f.store.close()
    await expect(f.service.query(query)).rejects.toThrow()
  })
  it('never projects a transferred result or its replayed receipt as another generation, including restart and old ledger rows', async () => {
    const f = await fixture()
    const transferred = await f.insert('transfer-V1', 'image', {
      purpose: 'result_transfer', status: 'succeeded', completedAt: time,
      transferSource: { sourceCreatedAt: time, sourceIdentity: { runId: 'original-chat-run', artifactId: 'original-chat-output' } },
    })
    await f.insert('real-generation-V2', 'image')
    await f.store.canonicalUsage({ type: 'observe', input: { record: usageFixtureRecord('old-transfer-ledger', { runId: transferred.id }), aliases: [] } })
    await f.service.initialize()
    await recordCanonicalUsageReceipt({ kind: 'run', id: transferred.id }, [usageFixtureMetric('total_tokens', 999)])
    const page = await f.service.query(query)
    expect(page.items.map((row) => row.runId)).toEqual(['real-generation-V2'])
    expect(page.summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 0, estimatedTokens: 0 })
    await expect(f.service.locate(canonicalAttemptId('run', transferred.id))).resolves.toEqual({ available: false, reason: 'unresolved' })
    await f.service.dispose()
    const restarted = f.createService()
    await restarted.initialize()
    expect((await restarted.query(query)).summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 0 })
  })

  it('hides previously persisted non-generation recovery rows without deleting them or genuine retries', async () => {
    const f = await fixture()
    await f.insert('old-recovery', 'audio', { submittedBy: 'recovery' })
    await f.insert('real-retry', 'audio', { submittedBy: 'user', retryMode: 'same_snapshot', retrySourceRunId: 'old-recovery' })
    for (const runId of ['old-recovery', 'real-retry', 'orphan-history']) {
      await f.store.canonicalUsage({ type: 'observe', input: { record: usageFixtureRecord(`ledger-${runId}`, { runId }), aliases: [] } })
    }
    const page = await f.store.canonicalUsage({ type: 'query', input: query })
    expect(page.items.map(row => row.runId).sort()).toEqual(['orphan-history', 'real-retry'])
    expect(page.summary.totalAttempts).toBe(2)
    expect((await f.store.canonicalUsage({ type: 'get', input: { attemptId: 'ledger-old-recovery' } }))?.runId).toBe('old-recovery')
    expect((await f.store.canonicalUsage({ type: 'summary', input: query })).totalAttempts).toBe(2)
  })
  it('preserves an explicit Chat owner without asking a Canvas resolver, including after restart', async () => {
    const f = await fixture()
    const owner = { kind: 'chat' as const, workspaceItemId: 'chat-A', messageId: 'audio-message' }
    const state = await f.store.workbench({ type: 'chatAudioEnsure', input: { workspaceItemId: 'chat-A', proposedExecutionScopeId: 'independent-chat-scope' } })
    await f.insert('chat-audio-run', 'audio', { owner, workflowId: state.scope.id, nodeId: owner.messageId, inputSnapshot: { prompt: '', creation: { intent: 'speech' }, references: [] }, configurationSnapshot: { modelConfigId: null } })
    f.getWorkflow.mockRejectedValue(new Error('Chat must not resolve a Canvas'))
    await f.service.initialize()
    const attemptId = canonicalAttemptId('run', 'chat-audio-run')
    expect(await f.service.locate(attemptId)).toEqual({ available: true, owner, runId: 'chat-audio-run' })
    await recordCanonicalUsageReceipt({ kind: 'run', id: 'chat-audio-run' }, [usageFixtureMetric('characters', 17)])
    await f.service.dispose()
    const restarted = f.createService(); await restarted.initialize()
    expect(await restarted.locate(attemptId)).toEqual({ available: true, owner, runId: 'chat-audio-run' })
    expect(f.getWorkflow).not.toHaveBeenCalled()
    f.data.workspaceItems = f.data.workspaceItems.filter((item) => item.id !== 'chat-A'); f.changed()
    expect(await restarted.locate(attemptId)).toEqual({ available: false, reason: 'deleted' })
    expect(((await restarted.query(query)).summary)).toMatchObject({ totalAttempts: 1, unavailableAttempts: 1 })
  })
  it('rejects credential-bearing snapshots before a generation or usage record can be created', async () => {
    const f = await fixture()
    expect(() => createAcceptedGenerationRun({ type: 'start_generation', commandId: 'unsafe-snapshot', workflowId: f.workflow.id, nodeId: 'video-1', mediaKind: 'video', inputSnapshot: {}, configurationSnapshot: { apiKey: 'test-credential-never-in-ledger' }, submittedBy: 'user', expectedNodeRevision: 0 }, 1, { clock: { now: () => time }, ids: { nextId: () => 'unsafe-run' } })).toThrow('forbidden')
    await f.service.initialize()
    expect((await f.service.query(query)).summary.totalAttempts).toBe(0)
  })
  it('projects four media and captures receipts without leaking private prompts or credentials', async () => {
    const f = await fixture()
    for (const kind of ['text', 'image', 'video', 'audio'] as const) await f.insert(`run-${kind}`, kind)
    await f.service.initialize()
    for (const [kind, value] of [['text', 11], ['image', 12], ['video', 7]] as const) await recordCanonicalUsageReceipt({ kind: 'run', id: `run-${kind}` }, [usageFixtureMetric('total_tokens', value)])
    await recordCanonicalUsageReceipt({ kind: 'run', id: 'run-audio' }, [usageFixtureMetric('characters', 120), usageFixtureMetric('audio_duration_ms', 2000)])
    const page = await f.service.query(query)
    expect(page.summary).toMatchObject({ totalAttempts: 4, confirmedTokens: 30, estimatedTokens: 0, unavailableAttempts: 1 })
    expect(new Set(page.items.map((item) => item.mediaKind)).size).toBe(4)
    expect(JSON.stringify(page)).not.toMatch(/private-fixture-prompt|fixture-credential/)
    await f.service.dispose()
    const restarted = f.createService(); await restarted.initialize()
    expect((await restarted.query(query)).summary).toEqual(page.summary)
  })
  it('locates the originating Chat rather than the currently active Chat and retains deleted usage', async () => {
    const f = await fixture()
    f.data.tasks = [f.task('legacy-chat-video')]
    await f.service.initialize()
    const attemptId = canonicalAttemptId('legacy-video', 'legacy-chat-video')
    expect(await f.service.locate(attemptId)).toEqual({ available: true, owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'legacy-chat-video' }, legacyTaskId: 'legacy-chat-video' })
    expect(f.getWorkflow).not.toHaveBeenCalled()
    f.data.workspaceItems = f.data.workspaceItems.filter((item) => item.id !== 'chat-A')
    f.data.tasks = []; f.changed()
    expect(await f.service.locate(attemptId)).toEqual({ available: false, reason: 'deleted' })
    expect((await f.service.query(query)).summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 7 })
  })
  it('deduplicates the exact durable/legacy canvas lineage and resolves the original node', async () => {
    const f = await fixture()
    const run = await f.insert('run-video')
    f.data.tasks = [f.task('legacy-video', { origin: { kind: 'workflow', projectId: 'canvas-A', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id } })]
    await f.service.initialize()
    const first = await f.service.query(query)
    expect(first.summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 7 })
    const source = await f.service.locate(canonicalAttemptId('run', run.id))
    expect(source).toEqual({ available: true, owner: { kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: run.workflowId, nodeId: 'video-1' }, runId: run.id, legacyTaskId: 'legacy-video' })
    f.workflow.nodes = f.workflow.nodes.filter((node) => node.id !== 'video-1')
    expect(await f.service.locate(first.items[0]!.attemptId)).toEqual({ available: false, reason: 'deleted' })
    expect((await f.service.query(query)).summary.confirmedTokens).toBe(7)
  })
  it('does not bill connection tests or invent accepted records for unknown run IDs', async () => {
    const f = await fixture()
    await f.service.initialize()
    await recordCanonicalUsageReceipt({ kind: 'run', id: 'connection-test-with-no-accepted-run' }, [usageFixtureMetric('total_tokens', 100)])
    expect((await f.service.query(query)).summary.totalAttempts).toBe(0)
  })
  it('refuses unavailable source documents rather than creating hidden workflows or zeroing history', async () => {
    const f = await fixture()
    await f.insert('run-A')
    f.getWorkflow.mockRejectedValueOnce(new Error('fixture source read failure'))
    await f.service.initialize()
    expect((await f.service.query(query)).projection?.state).toBe('complete')
    expect((await f.service.query(query)).summary.totalAttempts).toBe(1)
    expect(f.getWorkflow).toHaveBeenCalledTimes(2)
  })
  it('waits for an in-flight receipt before shutting down the SQLite worker', async () => {
    const f = await fixture()
    await f.insert('run-A'); await f.service.initialize()
    let release!: () => void
    f.setReadGate(new Promise<void>((resolve) => { release = resolve }))
    const capturing = recordCanonicalUsageReceipt({ kind: 'run', id: 'run-A' }, [usageFixtureMetric('total_tokens', 17)])
    let closed = false
    const closing = f.service.dispose().then(() => { closed = true })
    await Promise.resolve(); expect(closed).toBe(false)
    release(); await capturing; await closing
    expect((await f.store.canonicalUsage({ type: 'summary', input: query })).confirmedTokens).toBe(17)
  })
})
