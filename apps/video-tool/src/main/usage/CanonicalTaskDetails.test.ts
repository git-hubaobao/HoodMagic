import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseCanonicalTaskTarget } from '../../shared/usage/canonicalTaskDetails'
import { usageFixtureRecord } from '../../shared/usage/canonicalUsageFixtures'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import {
  projectCanonicalTaskDetails,
  projectTaskOutputFacts,
  projectTaskParameters,
} from './CanonicalTaskDetailProjection'
import { readCanonicalTaskDetails } from './CanonicalTaskDetailsReader'

const at = '2026-10-04T00:00:00.000Z'
const owner = { kind: 'chat' as const, workspaceItemId: 'chat-A', messageId: 'message-A' }
const run = (id = 'run-A', overrides: Partial<GenerationRun> = {}): GenerationRun => ({
  ...createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id}`,
      workflowId: 'scope-A',
      nodeId: owner.messageId,
      owner,
      mediaKind: 'audio',
      inputSnapshot: {
        prompt: 'Original submitted text',
        creation: { intent: 'speech' },
        references: [],
        parameterState: { values: { speed: 1.25, format: 'mp3', voice: 'voice-A' } },
      },
      configurationSnapshot: { modelConfigId: 'model-A' },
      expectedNodeRevision: 1,
      submittedBy: 'user',
    },
    1,
    { clock: { now: () => at }, ids: { nextId: () => id } },
  ),
  status: 'succeeded',
  completedAt: at,
  artifactIds: ['artifact-A'],
  ...overrides,
})
const artifact = (overrides: Partial<GenerationArtifact> = {}): GenerationArtifact => ({
  id: 'artifact-A',
  runId: 'run-A',
  workflowId: 'scope-A',
  nodeId: owner.messageId,
  mediaKind: 'audio',
  role: 'primary',
  isPrimary: true,
  outputIndex: 0,
  availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-A' },
  contentIdentity: 'private-content-hash',
  metadata: { durationMs: 1234, sampleRate: 24000, channels: 1, mimeType: 'audio/mpeg' },
  createdAt: at,
  ...overrides,
})
const record = usageFixtureRecord('attempt-A', {
  owner,
  runId: 'run-A',
  logicalTaskId: 'logical-A',
  mediaKind: 'audio',
  acceptedAt: at,
  completedAt: at,
})
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture() {
  const parent = fileURLToPath(new URL('../../../../../tmp/chat-task-detail-tests/', import.meta.url))
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'history-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanups.push(() => store.close())
  const initial = await store.workbench({
    type: 'chatAudioEnsure',
    input: { workspaceItemId: 'chat-A', proposedExecutionScopeId: 'scope-A' },
  })
  await store.workbench({
    type: 'chatAudioSaveDraft',
    input: {
      operationId: 'save-A',
      workspaceItemId: 'chat-A',
      expectedRevision: 0,
      draft: {
        ...initial.draft.draft,
        speech: { ...initial.draft.draft.speech, prompt: 'Original submitted text', modelConfigId: 'model-A' },
      },
    },
  })
  await store.transact('scope-A', async (unit) => {
    await unit.insertRun(run())
    await unit.putArtifacts([artifact()])
  })
  await store.canonicalUsage({
    type: 'observe',
    input: {
      record,
      aliases: [
        { kind: 'run', id: 'run-A' },
        { kind: 'legacy_video_task', id: 'task-A' },
      ],
    },
  })
  const data = createDefaultVideoToolData()
  return {
    root,
    store,
    data,
    dependencies: { store, readData: async () => data, getArtifacts: async () => [artifact()] },
  }
}

describe('task history identity and dedicated safe Main projection', () => {
  it('requires an exact identity and rejects URLs, paths, extra fields and empty identities', () => {
    for (const value of [
      null,
      { workspaceItemId: 'chat-A' },
      { workspaceItemId: 'chat-A', runId: '' },
      { workspaceItemId: 'chat-A', runId: 'https://private.example/run' },
      { workspaceItemId: 'chat-A', runId: 'C:\\private\\run' },
      { workspaceItemId: 'chat-A', runId: 'run-A', previewUrl: 'not-authority' },
    ])
      expect(() => parseCanonicalTaskTarget(value)).toThrow()
    expect(parseCanonicalTaskTarget({ workspaceItemId: 'chat-A', taskId: 'task-A', runId: 'run-A' })).toEqual({
      workspaceItemId: 'chat-A',
      taskId: 'task-A',
      runId: 'run-A',
    })
  })
  it('reads the exact old record outside pagination and never falls back to a newer run', async () => {
    const f = await fixture()
    for (let index = 0; index < 35; index++)
      await f.store.canonicalUsage({
        type: 'observe',
        input: {
          record: usageFixtureRecord(`new-${index}`, {
            owner,
            logicalTaskId: `unrelated-${index}`,
            acceptedAt: '2026-10-04T12:00:00.000Z',
            completedAt: '2026-10-04T12:00:01.000Z',
          }),
          aliases: [],
        },
      })
    const page = await f.store.canonicalUsage({ type: 'query', input: { timezone: 'UTC', limit: 30 } })
    expect(page.items.some((item) => item.attemptId === 'attempt-A')).toBe(false)
    const details = await readCanonicalTaskDetails(
      { workspaceItemId: 'chat-A', taskId: 'task-A', runId: 'run-A' },
      f.dependencies,
    )
    expect(details.record.attemptId).toBe('attempt-A')
    expect(details.prompt).toBe('Original submitted text')
    expect(details.parameters).toEqual(
      expect.arrayContaining([
        { key: 'speed', value: 1.25 },
        { key: 'voiceId', value: 'voice-A' },
        { key: 'mode', value: 'speech' },
      ]),
    )
    await expect(
      readCanonicalTaskDetails({ workspaceItemId: 'chat-A', runId: 'deleted-old-run' }, f.dependencies),
    ).rejects.toMatchObject({ code: 'usage_task_unavailable' })
  })
  it('rejects cross-project, cross-run and contradictory task/run identity before showing another source', async () => {
    const f = await fixture()
    for (const target of [
      { workspaceItemId: 'chat-B', runId: 'run-A' },
      { workspaceItemId: 'chat-B', attemptId: 'attempt-A' },
      { workspaceItemId: 'chat-A', attemptId: 'attempt-A', runId: 'different-run' },
      { workspaceItemId: 'chat-A', taskId: 'different-task', runId: 'run-A' },
    ])
      await expect(readCanonicalTaskDetails(target, f.dependencies)).rejects.toMatchObject({
        code: 'usage_source_mismatch',
      })
  })
  it('preserves only same-owner logical attempts and missing-original status', async () => {
    const f = await fixture()
    const older = usageFixtureRecord('older', {
      owner,
      logicalTaskId: 'logical-A',
      acceptedAt: '2026-09-30T00:00:00.000Z',
    })
    const other = usageFixtureRecord('other', {
      owner: { ...owner, messageId: 'another-message' },
      logicalTaskId: 'logical-A',
    })
    for (const row of [older, other])
      await f.store.canonicalUsage({ type: 'observe', input: { record: row, aliases: [] } })
    const details = await readCanonicalTaskDetails(
      { workspaceItemId: 'chat-A', attemptId: 'attempt-A' },
      {
        ...f.dependencies,
        getArtifacts: async () => [artifact({ availability: 'missing' })],
      },
    )
    expect(details.attempts.map((item) => item.attemptId)).toEqual(['attempt-A', 'older'])
    expect(details.outputs[0]?.state).toBe('missing')
  })
  it('projects requested parameters separately from output facts and never exposes source locators or raw errors', () => {
    const unsafeRun = run('run-A', {
      inputSnapshot: {
        prompt: 'Authored content',
        parameterState: {
          values: {
            duration: 5,
            ratio: '9:16',
            seed: 0,
            generateAudio: false,
            speed: 1.2,
            voiceId: 'https://private.example/voice',
          },
        },
        rawResponse: { token: 'private-response-token' },
      },
      error: {
        code: 'audio_result_save_failed',
        retryable: true,
        recoveryAvailable: true,
        message: 'C:\\private\\result.wav Bearer private-error-token',
      },
      outputSummary: { failedOutputCount: 1 },
    })
    const details = projectCanonicalTaskDetails({
      record,
      run: unsafeRun,
      artifacts: [
        artifact({
          metadata: {
            displayWidth: 1080,
            displayHeight: 1920,
            durationSeconds: 4.75,
            filePath: 'C:\\private\\output.wav',
            rawResponse: { token: 'private-metadata-token' },
          },
        }),
        artifact({ id: 'other-run-artifact', runId: 'another-run' }),
        artifact({ id: 'other-node-artifact', nodeId: 'another-node' }),
      ],
      attempts: [record],
    })
    expect(details.parameters).toEqual(
      expect.arrayContaining([
        { key: 'duration', value: 5 },
        { key: 'generateAudio', value: false },
        { key: 'seed', value: 0 },
      ]),
    )
    expect(details.outputs).toEqual([
      { outputIndex: 0, state: 'saved', width: 1080, height: 1920, durationSeconds: 4.75 },
    ])
    expect(details.error).toEqual({ code: 'audio_result_save_failed', recoveryAvailable: true })
    expect(JSON.stringify(details)).not.toMatch(/private-|https:|filePath|contentIdentity|rawResponse|Bearer/u)
  })
  it('rejects nested unsafe parameter values and non-finite or negative actual facts', () => {
    expect(
      projectTaskParameters(
        {
          parameterState: {
            values: { speed: Infinity, format: '{"token":"private"}', pitch: 0, enableSubtitle: false },
          },
        },
        {},
      ),
    ).toEqual([
      { key: 'pitch', value: 0 },
      { key: 'enableSubtitle', value: false },
    ])
    expect(
      projectTaskOutputFacts({ width: -3, height: 10, durationMs: Infinity, sampleRate: -4, channels: NaN }),
    ).toEqual({})
    expect(
      projectTaskOutputFacts({
        videoInputMediaFacts: { displayWidth: 720, displayHeight: 1280, durationSeconds: 2.5 },
      }),
    ).toEqual({ width: 720, height: 1280, durationSeconds: 2.5 })
  })
  it('retains legacy local-saving failure without claiming a saved original', async () => {
    const f = await fixture()
    const legacy = usageFixtureRecord('legacy', { owner: { ...owner, messageId: 'legacy-task' }, mediaKind: 'video' })
    await f.store.canonicalUsage({
      type: 'observe',
      input: { record: legacy, aliases: [{ kind: 'legacy_video_task', id: 'legacy-task' }] },
    })
    f.data.tasks.push({
      id: 'legacy-task',
      provider: 'volcengine',
      model: 'fixture-video',
      conversationId: 'chat-A',
      status: 'succeeded',
      localSaveStatus: 'failed',
      outputDurationSeconds: 3,
      createdAt: at,
      updatedAt: at,
    })
    const details = await readCanonicalTaskDetails({ workspaceItemId: 'chat-A', taskId: 'legacy-task' }, f.dependencies)
    expect(details.outputs).toEqual([{ outputIndex: 0, state: 'save_failed', durationSeconds: 3 }])
  })
  it('reads legacy Chat video actual dimensions through a Main-only probe, not the requested ratio', async () => {
    const f = await fixture(),
      path = join(f.root, 'legacy-original.mp4')
    await writeFile(path, 'isolated fixture bytes')
    const legacy = usageFixtureRecord('legacy-probe', {
      owner: { ...owner, messageId: 'legacy-probe-task' },
      mediaKind: 'video',
    })
    await f.store.canonicalUsage({
      type: 'observe',
      input: { record: legacy, aliases: [{ kind: 'legacy_video_task', id: 'legacy-probe-task' }] },
    })
    f.data.tasks.push({
      id: 'legacy-probe-task',
      provider: 'volcengine',
      model: 'fixture-video',
      conversationId: 'chat-A',
      status: 'succeeded',
      localSaveStatus: 'saved',
      localFilePath: path,
      outputDurationSeconds: 5,
      createdAt: at,
      updatedAt: at,
    })
    const inspectVideoFacts = vi.fn(async () => ({
      mimeType: 'video/mp4',
      sizeBytes: 22,
      displayWidth: 720,
      displayHeight: 1280,
      durationSeconds: 4.75,
      rawResponse: 'must-not-be-projected',
    }))
    const details = await readCanonicalTaskDetails(
      { workspaceItemId: 'chat-A', taskId: 'legacy-probe-task' },
      { ...f.dependencies, inspectVideoFacts },
    )
    expect(inspectVideoFacts).toHaveBeenCalledWith(path)
    expect(details.outputs).toEqual([
      {
        outputIndex: 0,
        state: 'saved',
        width: 720,
        height: 1280,
        durationSeconds: 4.75,
        format: 'video/mp4',
        sizeBytes: 22,
      },
    ])
    expect(details.record.owner).toEqual({ kind: 'chat', workspaceItemId: 'chat-A', messageId: 'legacy-probe-task' })
    expect(
      details.attempts.every((attempt) => attempt.owner?.kind === 'chat' && attempt.owner.workspaceItemId === 'chat-A'),
    ).toBe(true)
    expect(JSON.stringify(details)).not.toMatch(/legacy-original|must-not-be-projected|localFilePath/u)
  })
  it('keeps saved-original status when probing fails and never invents dimensions', async () => {
    const f = await fixture(),
      path = join(f.root, 'unsupported-original.webm')
    await writeFile(path, 'isolated fixture bytes')
    const legacy = usageFixtureRecord('legacy-no-facts', {
      owner: { ...owner, messageId: 'legacy-no-facts-task' },
      mediaKind: 'video',
    })
    await f.store.canonicalUsage({
      type: 'observe',
      input: { record: legacy, aliases: [{ kind: 'legacy_video_task', id: 'legacy-no-facts-task' }] },
    })
    f.data.tasks.push({
      id: 'legacy-no-facts-task',
      provider: 'volcengine',
      model: 'fixture-video',
      conversationId: 'chat-A',
      status: 'succeeded',
      localSaveStatus: 'saved',
      localFilePath: path,
      createdAt: at,
      updatedAt: at,
    })
    const details = await readCanonicalTaskDetails(
      { workspaceItemId: 'chat-A', taskId: 'legacy-no-facts-task' },
      {
        ...f.dependencies,
        inspectVideoFacts: async () => {
          throw new Error('private diagnostic must remain Main-only')
        },
      },
    )
    expect(details.outputs).toEqual([{ outputIndex: 0, state: 'saved' }])
    expect(JSON.stringify(details)).not.toContain('private diagnostic')
  })
})


it('shows saved safe text controls, protocol diagnostics and measured stages without raw provider values', () => {
  const textRun = run('run-A', { mediaKind: 'text', configurationSnapshot: { temperature: 0.4, maxTokens: 512, executionScope: { protocol: 'responses', tokenParameter: 'max_output_tokens', secret: 'private-never-render' } }, error: { code: 'text_submission_unknown', message: 'private response', retryable: false, providerCode: 'responses_stream_unknown_event', textDiagnostic: { protocol: 'responses', stage: 'stream_parse', observedEventType: 'response.fixture_event', eventShape: { type: 'string' } } } })
  const details = projectCanonicalTaskDetails({ record, run: textRun, artifacts: [artifact({ mediaKind: 'text', metadata: { preparationMs: 12, persistMs: 4, effectiveConfiguration: { timings: { firstTextMs: 1600, totalMs: 1602 } } } })], attempts: [record] })
  expect(details.parameters).toEqual(expect.arrayContaining([{ key: 'temperature', value: 0.4 }, { key: 'maxTokens', value: 512 }, { key: 'protocol', value: 'responses' }, { key: 'tokenParameter', value: 'max_output_tokens' }]))
  expect(details.timings).toMatchObject({ preparationMs: 12, persistMs: 4, firstTextMs: 1600, totalMs: 1602 })
  expect(details.textDiagnostic).toMatchObject({ observedEventType: 'response.fixture_event', eventShape: { type: 'string' } })
  expect(JSON.stringify(details)).not.toContain('private-')
})
