import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { AudioGenerationRuntime } from './AudioGenerationRuntime'
import type { AudioAdapterModelConfig } from './AudioProviderAdapter'

const parameterState = {
  schemaId: 'volcengine_seed_audio_v1',
  values: {
    format: 'mp3',
    sampleRate: 44100,
    speechRate: 0,
    loudnessRate: 0,
    pitchRate: 0,
    enableSubtitle: false,
  },
}

const workflowFixture = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('project-audio', '2026-07-28T00:00:00.000Z')
  return {
    ...workflow,
    revision: 5,
    nodes: [
      {
        id: 'audio-node-1',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Audio',
          prompt: 'Compose the saved snapshot.',
          providerId: 'volcengine-profile',
          model: 'Seed Audio 显示名称',
          voice: 'seed-audio',
          responseFormat: 'mp3',
          parameterState,
        },
      },
    ],
    edges: [],
  }
}

const model = (): AudioAdapterModelConfig => ({
  id: 'seed-audio-model',
  providerConnectionId: 'seed-audio-connection',
  adapterId: 'volcengine.seed-audio',
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel: 'seed-audio-1.0',
  enabled: true,
  capabilities: {
    operation: 'audio_generation',
    maxInputChars: 3_000,
    maxOutputDurationSeconds: 120,
    maxImageReferences: 1,
    maxAudioReferences: 3,
    allowsMixedReferences: false,
    parameterSchemaId: 'volcengine_seed_audio_v1',
    referencePolicy: {
      acceptedMedia: ['image', 'audio'],
      maxByMedia: { image: 1, audio: 3 },
      maxBytesPerReference: 10 * 1024 * 1024,
      maxAudioDurationSeconds: 30,
      imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      audioFormats: ['mp3', 'wav', 'opus'],
      allowsMixedMedia: false,
    },
  },
})

const startInput = {
  commandId: 'command-audio-1',
  workflowId: workflowFixture().id,
  nodeId: 'audio-node-1',
  expectedNodeRevision: 5,
  text: 'Compose the saved snapshot.',
  modelConfigId: 'seed-audio-model',
}

const acceptedRun = (
  id: string,
  inputSnapshot: Readonly<Record<string, unknown>>,
  configurationSnapshot: Readonly<Record<string, unknown>>,
): GenerationRun =>
  ({
    id,
    workflowId: workflowFixture().id,
    nodeId: 'audio-node-1',
    mediaKind: 'audio',
    status: 'succeeded',
    submissionSequence: 1,
    inputSnapshot,
    configurationSnapshot,
  }) as GenerationRun

const createRuntime = (options: Readonly<{ runtimeV2Enabled?: boolean; sourceRun?: GenerationRun }> = {}) => {
  const runs: GenerationRun[] = options.sourceRun ? [options.sourceRun] : []
  const artifacts: GenerationArtifact[] = [
    {
      id: 'artifact-1',
      runId: 'run-1',
      workflowId: workflowFixture().id,
      nodeId: 'audio-node-1',
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-1' },
      contentIdentity: 'sha256:artifact',
      metadata: {},
      createdAt: '2026-07-28T00:00:00.000Z',
    },
  ]
  const host = {
    start: vi.fn(async (command: Record<string, unknown>) => {
      const run = acceptedRun(
        'run-1',
        command.inputSnapshot as Readonly<Record<string, unknown>>,
        command.configurationSnapshot as Readonly<Record<string, unknown>>,
      )
      runs.splice(0, runs.length, run)
      return run
    }),
    retry: vi.fn(async (command: Record<string, unknown>) => {
      const source = runs.find((run) => run.id === command.sourceRunId)
      if (!source) throw new Error('missing source')
      const run = acceptedRun('run-2', source.inputSnapshot, source.configurationSnapshot)
      runs.push(run)
      return run
    }),
    cancel: vi.fn(),
    pinArtifact: vi.fn(async () => ({ policy: 'pinned', revision: 2, artifactId: 'artifact-1' })),
    resumeAutoSelection: vi.fn(async () => ({ policy: 'auto_latest_success', revision: 3, runId: 'run-2' })),
    waitForIdle: vi.fn(async () => undefined),
    waitForRun: vi.fn(async () => undefined),
    queries: {
      requireRun: vi.fn(async (runId: string) => {
        const run = runs.find((candidate) => candidate.id === runId)
        if (!run) throw new Error('missing run')
        return run
      }),
      listNodeRuns: vi.fn(async () => ({ items: runs, nextCursor: undefined })),
      getSelection: vi.fn(async () => ({
        policy: 'auto_latest_success',
        revision: 1,
        runId: 'run-1',
        artifactId: 'artifact-1',
      })),
      getArtifacts: vi.fn(async () => artifacts),
      readEvents: vi.fn(async () => []),
    },
  }
  const runtime = new AudioGenerationRuntime({
    host: host as never,
    getWorkflow: async () => workflowFixture(),
    resolveModel: async (modelConfigId) => {
      if (modelConfigId !== model().id) throw new Error('unknown-model')
      return model()
    },
    ...(options.runtimeV2Enabled === undefined ? {} : { runtimeV2Enabled: options.runtimeV2Enabled }),
  })
  return { host, runtime }
}

describe('AudioGenerationRuntime', () => {
  it('builds a V5 Seed Audio snapshot from generic audio_generation node state', async () => {
    const { host, runtime } = createRuntime()
    const accepted = await runtime.start(startInput)
    const command = host.start.mock.calls[0]?.[0]

    expect(accepted.mediaKind).toBe('audio')
    expect(command).toMatchObject({
      mediaKind: 'audio',
      inputSnapshot: {
        version: 3,
        creation: { intent: 'speech' },
        modelConfigId: 'seed-audio-model',
        providerConnectionId: 'seed-audio-connection',
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
      },
      configurationSnapshot: {
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        parameterSchemaId: 'volcengine_seed_audio_v1',
      },
    })
    expect(JSON.stringify(command)).not.toContain('https://')
    expect(JSON.stringify(command)).not.toContain('credential')
    expect(JSON.stringify(command)).not.toContain('test-secret')

    await expect(runtime.getNodeView(workflowFixture().id, 'audio-node-1')).resolves.toMatchObject({
      runs: [expect.objectContaining({ id: 'run-1' })],
      activeArtifact: expect.objectContaining({ id: 'artifact-1', mediaKind: 'audio' }),
    })
  })

  it('retries through current Main Canvas preparation and refuses retired or ambiguous snapshots', async () => {
    const source = acceptedRun(
      'run-1',
      {
        version: 2,
        prompt: startInput.text,
        modelConfigId: 'seed-audio-model',
        providerConnectionId: 'seed-audio-connection',
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        upstreamModel: 'seed-audio-1.0',
        capabilityFingerprint: 'a'.repeat(64),
        parameterState,
        references: [],
      },
      {
        modelConfigId: 'seed-audio-model',
        providerConnectionId: 'seed-audio-connection',
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        upstreamModel: 'seed-audio-1.0',
        capabilityFingerprint: 'a'.repeat(64),
        parameterSchemaId: 'volcengine_seed_audio_v1',
        parameterState,
        capabilities: model().capabilities,
      },
    )
    const { host, runtime } = createRuntime({ sourceRun: source })
    const canvasStart = vi.fn(async () => acceptedRun('new-run', { version: 2, refreshed: true }, {}))
    runtime.registerCanvasStart(canvasStart)
    await expect(runtime.retrySameSnapshot('run-1', 'retry-command')).resolves.toMatchObject({ id: 'new-run' })
    expect(canvasStart).toHaveBeenCalledWith({
      commandId: 'retry-command',
      workflowId: source.workflowId,
      nodeId: source.nodeId,
      expectedWorkflowRevision: 5,
    })
    expect(host.retry).not.toHaveBeenCalled()
    expect(source.inputSnapshot.capabilityFingerprint).toBe('a'.repeat(64))
    const unknown = createRuntime({ sourceRun: { ...source, status: 'submission_unknown' } })
    unknown.runtime.registerCanvasStart(canvasStart)
    await expect(unknown.runtime.retrySameSnapshot('run-1', 'unsafe-retry')).rejects.toMatchObject({
      code: 'submission_unknown',
    })
    expect(canvasStart).toHaveBeenCalledTimes(1)

    const retired = acceptedRun('run-retired', { text: 'old' }, { protocol: 'openai-speech' })
    const retiredRuntime = createRuntime({ sourceRun: retired })
    await expect(retiredRuntime.runtime.retrySameSnapshot('run-retired', 'retry-retired')).rejects.toMatchObject({
      code: 'model_protocol_retired',
    })
    expect(retiredRuntime.host.retry).not.toHaveBeenCalled()
  })

  it('validates V5 model identity and Main-authored parameter state before accepting a run', async () => {
    const { host, runtime } = createRuntime()

    await expect(runtime.start({ ...startInput, expectedNodeRevision: 4 })).rejects.toThrow('configuration changed')
    await expect(
      runtime.start({ ...startInput, commandId: 'wrong-model', modelConfigId: 'other-model' }),
    ).rejects.toThrow('unknown-model')
    await expect(runtime.start({ ...startInput, commandId: 'bad-text', text: 'changed text' })).rejects.toThrow(
      'configuration changed',
    )
    expect(host.start).not.toHaveBeenCalled()
  })

  it('keeps audio views readable in rollback mode while refusing new generation', async () => {
    const source = acceptedRun('run-1', { version: 2 }, { adapterId: 'volcengine.seed-audio' })
    const { runtime } = createRuntime({ runtimeV2Enabled: false, sourceRun: source })
    await expect(runtime.getAvailability()).resolves.toEqual({
      available: false,
      runtimeV2Enabled: false,
      reason: 'feature_disabled',
    })
    const view = await runtime.getNodeView(workflowFixture().id, 'audio-node-1')
    expect(view.runtimeV2Enabled).toBe(false)
    expect(view.runs).toEqual([expect.objectContaining({ status: 'succeeded' })])
    expect(view.activeArtifact?.locator.kind).toBe('controlled_local')
    await expect(runtime.start({ ...startInput, commandId: 'disabled-start' })).rejects.toThrow(
      'Audio generation V2 is disabled',
    )
  })
})
