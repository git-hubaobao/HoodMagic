import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getWorkflowInputFingerprint,
  type VideoGenerationRequest,
  type VideoProviderConfig,
  type VideoTask,
  type WorkflowInputSnapshot,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { TaskEventBus } from '../taskEventBus'
import { WorkflowRepository } from './workflowRepository'
import { WorkflowRunner } from './workflowRunner'

const snapshot: WorkflowInputSnapshot = {
  promptNodeId: 'prompt-1',
  prompt: 'A quiet sea',
  references: [],
  provider: 'hoodmagic',
  providerProfileFingerprint: '',
  model: 'legacy-placeholder',
  modelConfigId: 'catalog-video-a',
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
  enableWebSearch: false,
  watermark: false,
  returnLastFrame: false,
}

const request = {
  provider: 'hoodmagic' as const,
  modelConfigId: 'catalog-video-a',
  model: 'legacy-placeholder',
  prompt: 'A quiet sea',
  mode: 'text_only' as const,
  content: [{ type: 'text' as const, text: 'A quiet sea' }],
  resolution: '720p' as const,
  ratio: '16:9' as const,
  duration: 5,
  generateAudio: false,
}

const legacyConfig: VideoProviderConfig = {
  provider: 'hoodmagic',
  baseUrl: 'https://legacy.example.test/v1',
  apiKey: 'legacy-secret',
  defaultModel: 'legacy-upstream-model',
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [
    {
      id: 'legacy-upstream-model',
      provider: 'hoodmagic',
      supports1080p: false,
      supportsWebSearch: false,
      supportsReturnLastFrame: false,
      durationMin: 1,
      durationMax: 10,
      allowSmartDuration: false,
    },
  ],
}

describe('WorkflowRunner catalog video routing', () => {
  it('does not require deprecated legacy provider settings for a fresh catalog model', async () => {
    const runner = new WorkflowRunner({
      repository: {} as never,
      dataStore: {
        read: async () => ({ settings: { objectStorage: {}, appearanceTheme: 'dark', interfaceLanguage: 'en' } }),
      } as never,
      coordinator: {} as never,
      taskEventBus: new TaskEventBus(),
      remoteVideoReferenceProbe: async () => undefined,
    })
    const resolveStableInputs = (
      runner as unknown as {
        resolveStableInputs: (
          workflowId: string,
          input: { inputSnapshot: WorkflowInputSnapshot; inputFingerprint: string; request: typeof request },
        ) => Promise<unknown>
      }
    ).resolveStableInputs

    await expect(
      resolveStableInputs.call(runner, 'workflow-1', {
        inputSnapshot: snapshot,
        inputFingerprint: 'fingerprint',
        request,
      }),
    ).resolves.toEqual(
      expect.objectContaining({ request: expect.objectContaining({ modelConfigId: 'catalog-video-a' }) }),
    )
    runner.dispose()
  })

  it('persists only a credential-free routing snapshot returned by the coordinator', async () => {
    const current: WorkflowVideoNodeRun = {
      mediaKind: 'video',
      id: 'run-1',
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      status: 'queued',
      inputSnapshot: snapshot,
      inputFingerprint: 'fingerprint',
      request,
      createdAt: '2026-07-19T00:00:00.000Z',
      updatedAt: '2026-07-19T00:00:00.000Z',
    }
    const runner = new WorkflowRunner({
      repository: {
        updateRun: async (
          _workflowId: string,
          _runId: string,
          update: (run: WorkflowVideoNodeRun) => WorkflowVideoNodeRun,
        ) => update(current),
      } as never,
      dataStore: {} as never,
      coordinator: {} as never,
      taskEventBus: new TaskEventBus(),
    })
    const task: VideoTask = {
      id: 'task-1',
      provider: 'volcengine',
      providerProfileId: 'provider-a',
      providerBaseUrl: 'https://provider-a.example.test/v1',
      protocol: 'volcengine-seedance',
      upstreamModel: 'upstream-video-a',
      modelConfigId: 'catalog-video-a',
      status: 'queued',
      model: 'upstream-video-a',
      createdAt: current.createdAt,
      updatedAt: current.updatedAt,
    }
    const applyTaskToRun = (
      runner as unknown as {
        applyTaskToRun: (workflowId: string, runId: string, task: VideoTask) => Promise<WorkflowVideoNodeRun>
      }
    ).applyTaskToRun

    const updated = await applyTaskToRun.call(runner, 'workflow-1', 'run-1', task)

    expect(updated.inputSnapshot.routingSnapshot).toEqual({
      providerProfileId: 'provider-a',
      providerBaseUrl: 'https://provider-a.example.test/v1',
      protocol: 'volcengine-seedance',
      upstreamModel: 'upstream-video-a',
      legacyProvider: 'volcengine',
    })
    expect(updated.inputFingerprint).toBe(getWorkflowInputFingerprint(updated.inputSnapshot))
    expect(JSON.stringify(updated)).not.toContain('apiKey')
    expect(JSON.stringify(updated)).not.toContain('credentialId')
    runner.dispose()
  })

  it('keeps the retry fingerprint valid after attaching the immutable routing snapshot', async () => {
    const current: WorkflowVideoNodeRun = {
      mediaKind: 'video',
      id: 'run-retry-source',
      commandId: 'command-retry-source',
      workflowId: 'workflow-1',
      nodeId: 'video-1',
      status: 'succeeded',
      inputSnapshot: snapshot,
      inputFingerprint: getWorkflowInputFingerprint(snapshot),
      request,
      createdAt: '2026-07-19T00:00:00.000Z',
      updatedAt: '2026-07-19T00:00:00.000Z',
      completedAt: '2026-07-19T00:00:05.000Z',
    }
    const runner = new WorkflowRunner({
      repository: {
        updateRun: async (
          _workflowId: string,
          _runId: string,
          update: (run: WorkflowVideoNodeRun) => WorkflowVideoNodeRun,
        ) => update(current),
      } as never,
      dataStore: {} as never,
      coordinator: {} as never,
      taskEventBus: new TaskEventBus(),
    })
    const task: VideoTask = {
      id: 'task-retry-source',
      provider: 'hoodmagic',
      providerProfileId: 'provider-a',
      providerBaseUrl: 'https://provider-a.example.test/v1',
      protocol: 'volcengine-seedance',
      upstreamModel: 'upstream-video-a',
      modelConfigId: 'catalog-video-a',
      status: 'succeeded',
      model: 'upstream-video-a',
      createdAt: current.createdAt,
      updatedAt: current.updatedAt,
      completedAt: '2026-07-19T00:00:05.000Z',
    }
    const applyTaskToRun = (
      runner as unknown as {
        applyTaskToRun: (workflowId: string, runId: string, task: VideoTask) => Promise<WorkflowVideoNodeRun>
      }
    ).applyTaskToRun

    const updated = await applyTaskToRun.call(runner, 'workflow-1', 'run-retry-source', task)

    // executeRetryRun performs this exact check before creating the next run.
    expect(getWorkflowInputFingerprint(updated.inputSnapshot)).toBe(updated.inputFingerprint)
    runner.dispose()
  })

  it('persists a fresh catalog workflow with a non-secret provider fingerprint', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-routing-'))
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-07-19T00:00:00.000Z',
    })
    const providerConfig: VideoProviderConfig = {
      provider: 'hoodmagic',
      baseUrl: 'https://provider-a.example.test/v1',
      apiKey: 'catalog-provider-secret',
      defaultModel: 'upstream-video-a',
      defaultResolution: '720p',
      defaultRatio: '16:9',
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [
        {
          id: 'upstream-video-a',
          provider: 'hoodmagic',
          supports1080p: true,
          supportsWebSearch: false,
          supportsReturnLastFrame: true,
          durationMin: 1,
          durationMax: 30,
          allowSmartDuration: false,
        },
      ],
    }
    const resolvedConfig = {
      providerProfileId: 'provider-a',
      providerBaseUrl: providerConfig.baseUrl,
      protocol: 'volcengine-seedance' as const,
      upstreamModel: 'upstream-video-a',
      legacyProvider: 'hoodmagic' as const,
      config: providerConfig,
    }
    let persistedBeforeSubmission: WorkflowVideoNodeRun | undefined
    const createTask = vi.fn(async (submitted: VideoGenerationRequest): Promise<VideoTask> => {
      const persisted = await repository.getRun('workflow-project-routing-primary', 'run-catalog-1')
      if (persisted.mediaKind === 'image') throw new Error('Expected a video workflow run.')
      persistedBeforeSubmission = persisted
      return {
        id: 'task-catalog-1',
        provider: submitted.provider ?? resolvedConfig.legacyProvider,
        providerProfileId: resolvedConfig.providerProfileId,
        providerBaseUrl: resolvedConfig.providerBaseUrl,
        protocol: resolvedConfig.protocol,
        upstreamModel: resolvedConfig.upstreamModel,
        ...(submitted.modelConfigId ? { modelConfigId: submitted.modelConfigId } : {}),
        status: 'queued',
        model: submitted.model,
        prompt: submitted.prompt,
        mode: submitted.mode,
        createdAt: '2026-07-19T00:00:00.000Z',
        updatedAt: '2026-07-19T00:00:00.000Z',
      }
    })
    const dataStore = {
      read: vi.fn(async () => ({
        settings: { objectStorage: {}, appearanceTheme: 'dark', interfaceLanguage: 'en' },
        assetCache: { groups: [], items: [] },
        imageArtifacts: [],
      })),
    } as never
    const runner = new WorkflowRunner({
      repository,
      dataStore,
      coordinator: { createTask, cancelTask: vi.fn() },
      taskEventBus: new TaskEventBus(),
      remoteVideoReferenceProbe: async () => undefined,
      resolveVideoGenerationConfig: vi.fn(async () => resolvedConfig),
      createRunId: () => 'run-catalog-1',
      now: () => '2026-07-19T00:00:00.000Z',
      legacyVideoWritesEnabled: true,
    })

    try {
      const initial = await repository.getPrimaryWorkflow('project-routing')
      const draft = {
        ...initial,
        nodes: initial.nodes.map((node) => {
          if (node.type === 'prompt') {
            return { ...node, data: { ...node.data, text: 'A quiet sea' } }
          }
          if (node.type === 'video_generation') {
            return {
              ...node,
              data: {
                ...node.data,
                provider: 'volcengine' as const,
                model: 'stale-legacy-model',
                modelConfigId: 'catalog-video-a',
              },
            }
          }
          return node
        }),
      }
      const saved = await repository.saveWorkflow({ workflow: draft, expectedRevision: initial.revision })
      const result = await runner.runNode({
        workflowId: saved.id,
        nodeId: 'video-1',
        expectedRevision: saved.revision,
        commandId: 'command-catalog-1',
      })
      if (result.mediaKind !== 'video') {
        throw new Error('Expected a video workflow run.')
      }

      expect(createTask).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: resolvedConfig.legacyProvider,
          modelConfigId: 'catalog-video-a',
          model: resolvedConfig.upstreamModel,
        }),
        expect.anything(),
        expect.anything(),
      )
      expect(result.inputSnapshot.providerProfileFingerprint).toMatch(/^workflow-catalog-provider-v1-/)
      expect(result.inputSnapshot.routingSnapshot).toEqual({
        providerProfileId: resolvedConfig.providerProfileId,
        providerBaseUrl: resolvedConfig.providerBaseUrl,
        protocol: resolvedConfig.protocol,
        upstreamModel: resolvedConfig.upstreamModel,
        legacyProvider: resolvedConfig.legacyProvider,
      })
      expect(persistedBeforeSubmission).toMatchObject({
        status: 'submitting',
        inputSnapshot: { routingSnapshot: result.inputSnapshot.routingSnapshot },
      })
      expect(result.inputFingerprint).toBe(getWorkflowInputFingerprint(result.inputSnapshot))
      expect(JSON.stringify(result)).not.toContain('catalog-provider-secret')
      await expect(repository.getRun(saved.id, result.id)).resolves.toEqual(result)
    } finally {
      runner.dispose()
      await rm(dataDirectory, { recursive: true, force: true })
    }
  })

  it('resolves a capability-only starter node through the configured main-process default', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-capability-routing-'))
    const repository = new WorkflowRepository({ dataDirectory })
    const resolvedConfig = {
      providerProfileId: 'provider-default',
      providerBaseUrl: legacyConfig.baseUrl,
      protocol: 'volcengine-seedance' as const,
      upstreamModel: legacyConfig.defaultModel,
      legacyProvider: 'hoodmagic' as const,
      config: legacyConfig,
    }
    const createTask = vi.fn(
      async (submitted: VideoGenerationRequest): Promise<VideoTask> => ({
        id: 'task-default',
        provider: submitted.provider ?? resolvedConfig.legacyProvider,
        providerProfileId: resolvedConfig.providerProfileId,
        providerBaseUrl: resolvedConfig.providerBaseUrl,
        protocol: resolvedConfig.protocol,
        upstreamModel: resolvedConfig.upstreamModel,
        ...(submitted.modelConfigId ? { modelConfigId: submitted.modelConfigId } : {}),
        status: 'queued',
        model: submitted.model,
        createdAt: '2026-07-19T00:00:00.000Z',
        updatedAt: '2026-07-19T00:00:00.000Z',
      }),
    )
    const resolveDefault = vi.fn(async () => ({
      modelConfigId: 'catalog-video-default',
      config: resolvedConfig,
    }))
    const runner = new WorkflowRunner({
      repository,
      dataStore: {
        read: async () => ({ settings: { objectStorage: {}, appearanceTheme: 'dark', interfaceLanguage: 'en' } }),
      } as never,
      coordinator: { createTask, cancelTask: vi.fn() },
      taskEventBus: new TaskEventBus(),
      resolveDefaultVideoGenerationConfig: resolveDefault,
      createRunId: () => 'run-default',
      now: () => '2026-07-19T00:00:00.000Z',
      legacyVideoWritesEnabled: true,
    })

    try {
      const initial = await repository.getPrimaryWorkflow('project-default')
      const saved = await repository.saveWorkflow({
        workflow: {
          ...initial,
          nodes: initial.nodes.map((node) => {
            if (node.type === 'prompt') {
              return { ...node, data: { ...node.data, text: 'A capability-only route' } }
            }
            if (node.type === 'video_generation') {
              return {
                ...node,
                data: {
                  ...node.data,
                  resolution: '1080p' as const,
                  ratio: '9:16' as const,
                  duration: 99,
                  generateAudio: true,
                  enableWebSearch: true,
                  returnLastFrame: true,
                },
              }
            }
            return node
          }),
        },
        expectedRevision: initial.revision,
      })

      const run = await runner.runNode({
        workflowId: saved.id,
        nodeId: 'video-1',
        expectedRevision: saved.revision,
        commandId: 'command-default',
      })
      if (run.mediaKind !== 'video') throw new Error('Expected a video workflow run.')

      expect(resolveDefault).toHaveBeenCalledWith('text-to-video')
      expect(createTask).toHaveBeenCalledOnce()
      expect(run.request).toMatchObject({
        provider: resolvedConfig.legacyProvider,
        model: resolvedConfig.upstreamModel,
        modelConfigId: 'catalog-video-default',
        resolution: '720p',
        ratio: '16:9',
        duration: 10,
        generateAudio: false,
      })
      expect(run.inputSnapshot).toMatchObject({
        provider: resolvedConfig.legacyProvider,
        model: resolvedConfig.upstreamModel,
        modelConfigId: 'catalog-video-default',
      })
      expect(run.inputFingerprint).toBe(getWorkflowInputFingerprint(run.inputSnapshot))
    } finally {
      runner.dispose()
      await rm(dataDirectory, { recursive: true, force: true })
    }
  })

  it('fails a capability-only node before paid submission when no default is available', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-missing-default-'))
    const repository = new WorkflowRepository({ dataDirectory })
    const createTask = vi.fn()
    const runner = new WorkflowRunner({
      repository,
      dataStore: {} as never,
      coordinator: { createTask, cancelTask: vi.fn() },
      taskEventBus: new TaskEventBus(),
      resolveDefaultVideoGenerationConfig: async () => undefined,
      legacyVideoWritesEnabled: true,
    })

    try {
      const initial = await repository.getPrimaryWorkflow('project-missing-default')
      const saved = await repository.saveWorkflow({
        workflow: {
          ...initial,
          nodes: initial.nodes.map((node) =>
            node.type === 'prompt' ? { ...node, data: { ...node.data, text: 'No default route' } } : node,
          ),
        },
        expectedRevision: initial.revision,
      })

      await expect(
        runner.runNode({
          workflowId: saved.id,
          nodeId: 'video-1',
          expectedRevision: saved.revision,
          commandId: 'command-missing-default',
        }),
      ).rejects.toThrow('Workflow video model configuration is unavailable.')
      expect(createTask).not.toHaveBeenCalled()
      await expect(repository.listRuns(saved.id)).resolves.toEqual([])
    } finally {
      runner.dispose()
      await rm(dataDirectory, { recursive: true, force: true })
    }
  })

  it('uses the main-only legacy fallback for a V4 workflow input without settings.providers', async () => {
    const resolveLegacyVideoConfig = vi.fn(async () => legacyConfig)
    const runner = new WorkflowRunner({
      repository: {} as never,
      dataStore: {
        read: async () => ({ settings: { objectStorage: {}, appearanceTheme: 'dark', interfaceLanguage: 'en' } }),
      } as never,
      coordinator: {} as never,
      taskEventBus: new TaskEventBus(),
      resolveLegacyVideoConfig,
    })
    const resolveStableInputs = (
      runner as unknown as {
        resolveStableInputs: (
          workflowId: string,
          input: { inputSnapshot: WorkflowInputSnapshot; inputFingerprint: string; request: VideoGenerationRequest },
        ) => Promise<unknown>
      }
    ).resolveStableInputs
    const { modelConfigId: _modelConfigId, ...legacyRequest } = { ...request, model: 'legacy-upstream-model' }
    const { modelConfigId: _snapshotModelConfigId, ...legacySnapshot } = { ...snapshot, model: 'legacy-upstream-model' }

    await expect(
      resolveStableInputs.call(runner, 'workflow-1', {
        inputSnapshot: legacySnapshot,
        inputFingerprint: 'fingerprint',
        request: legacyRequest,
      }),
    ).resolves.toEqual(
      expect.objectContaining({ request: expect.objectContaining({ model: 'legacy-upstream-model' }) }),
    )
    expect(resolveLegacyVideoConfig).toHaveBeenCalledWith('hoodmagic', 'legacy-upstream-model')
    runner.dispose()
  })

  it('never resolves an unconfigured MiniMax request through the legacy provider fallback', async () => {
    const resolveLegacyVideoConfig = vi.fn(async () => legacyConfig)
    const runner = new WorkflowRunner({
      repository: {} as never,
      dataStore: {
        read: async () => ({ settings: { objectStorage: {}, appearanceTheme: 'dark', interfaceLanguage: 'en' } }),
      } as never,
      coordinator: {} as never,
      taskEventBus: new TaskEventBus(),
      resolveLegacyVideoConfig,
    })
    const resolveStableInputs = (
      runner as unknown as {
        resolveStableInputs: (
          workflowId: string,
          input: { inputSnapshot: WorkflowInputSnapshot; inputFingerprint: string; request: VideoGenerationRequest },
        ) => Promise<unknown>
      }
    ).resolveStableInputs
    const { modelConfigId: _modelConfigId, ...miniMaxRequest } = {
      ...request,
      provider: 'minimax' as const,
      model: 'MiniMax-H3',
      resolution: '768p' as const,
    }
    const { modelConfigId: _snapshotModelConfigId, ...miniMaxSnapshot } = {
      ...snapshot,
      provider: 'minimax' as const,
      model: 'MiniMax-H3',
      resolution: '768p' as const,
    }

    await expect(
      resolveStableInputs.call(runner, 'workflow-1', {
        inputSnapshot: miniMaxSnapshot,
        inputFingerprint: 'fingerprint',
        request: miniMaxRequest,
      }),
    ).rejects.toThrow('MiniMax workflow runs require a V5 model configuration.')
    expect(resolveLegacyVideoConfig).not.toHaveBeenCalled()
    runner.dispose()
  })
})
