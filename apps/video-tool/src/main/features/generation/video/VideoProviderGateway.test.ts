import { VideoProviderError } from '@hoodmagic/provider-adapters'
import type { VideoGenerationRequest, VideoProviderConfig, VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  ContractBackedVideoProviderGateway,
  type VideoProviderGatewayBinding,
  VideoProviderGatewayError,
  type VideoProviderGatewayServiceRoute,
  type VideoProviderGatewayTask,
  type VideoTaskServicePort,
  videoProviderGatewayTaskPath,
} from './VideoProviderGateway'

const request: VideoGenerationRequest = {
  provider: 'volcengine',
  model: 'video-model',
  prompt: 'A lighthouse in fog',
  mode: 'text_only',
  content: [{ type: 'text', text: 'A lighthouse in fog' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
}

const config: VideoProviderConfig & Readonly<{ provider: 'volcengine' }> = {
  provider: 'volcengine',
  baseUrl: 'https://provider.example.test',
  apiKey: 'provider-secret',
  defaultModel: request.model,
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [
    {
      id: request.model,
      provider: 'volcengine',
      supportedResolutions: ['720p'],
      supportedRatios: ['16:9'],
      supports1080p: false,
      supportsAudio: false,
      supportsWebSearch: false,
      supportsReturnLastFrame: true,
      durationMin: 5,
      durationMax: 10,
      allowSmartDuration: false,
    },
  ],
}

const binding: VideoProviderGatewayBinding = {
  provider: 'volcengine',
  accountScope: 'catalog-provider-connection',
  providerProfileId: 'catalog-provider-profile',
  modelConfigId: 'video-model-config',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  contract: 'volcengine.seedance.v1',
  config,
}

const task = (overrides: Partial<VideoTask> = {}): VideoTask => ({
  id: 'provider-task-1',
  providerTaskId: 'provider-task-1',
  provider: 'volcengine',
  status: 'queued',
  model: request.model,
  createdAt: '2026-07-31T00:00:00.000Z',
  updatedAt: '2026-07-31T00:00:00.000Z',
  ...overrides,
})

const boundTask = (overrides: Partial<VideoProviderGatewayTask> = {}): VideoProviderGatewayTask => ({
  provider: 'volcengine',
  providerTaskId: 'provider-task-1',
  status: 'queued',
  model: request.model,
  ...overrides,
})

const service = (overrides: Partial<VideoTaskServicePort> = {}): VideoTaskServicePort => ({
  createTask: vi.fn(async () => task()),
  refreshTask: vi.fn(async () => task()),
  cancelTask: vi.fn(async () => task({ status: 'cancelled' })),
  ...overrides,
})

const gatewayFor = (taskService: VideoTaskServicePort) => {
  const createTaskService = vi.fn((_route: VideoProviderGatewayServiceRoute) => taskService)
  return {
    gateway: new ContractBackedVideoProviderGateway({
      createTaskService,
      now: () => '2026-07-31T00:00:00.000Z',
    }),
    createTaskService,
  }
}

const expectGatewayError = async (
  operation: Promise<unknown>,
  code: VideoProviderGatewayError['code'],
): Promise<VideoProviderGatewayError> => {
  try {
    await operation
  } catch (error) {
    expect(error).toBeInstanceOf(VideoProviderGatewayError)
    expect((error as VideoProviderGatewayError).code).toBe(code)
    return error as VideoProviderGatewayError
  }
  throw new Error(`Expected ${code}.`)
}

describe('ContractBackedVideoProviderGateway', () => {
  it('uses an injected contract task service and strips legacy/raw fields from create results', async () => {
    const taskService = service({
      createTask: vi.fn(async () =>
        task({
          raw: { authorization: 'Bearer provider-secret', signed_url: 'https://secret.example.test/?token=secret' },
          request,
          localFilePath: 'C:\\private\\result.mp4',
          localFileUrl: 'hoodmagic-media://artifact/provider-task-1',
          localSaveStatus: 'saved',
        }),
      ),
    })
    const { gateway, createTaskService } = gatewayFor(taskService)

    await expect(gateway.create({ binding, request })).resolves.toEqual({
      provider: 'volcengine',
      providerTaskId: 'provider-task-1',
      status: 'queued',
      model: request.model,
    })
    const route = createTaskService.mock.calls[0]?.[0]
    if (!route) throw new Error('Expected the gateway to select a task-service route.')
    expect(route).toEqual({
      provider: 'volcengine',
      contract: binding.contract,
      createPath: '/api/v3/contents/generations/tasks',
      reconcilePath: '/api/v3/contents/generations/tasks/{taskId}',
      cancelPath: '/api/v3/contents/generations/tasks/{taskId}',
    })
    expect(route.createPath).not.toBe('')
    expect(route.reconcilePath).not.toBe('')
    expect(route.cancelPath).not.toBe('')
    expect(taskService.createTask).toHaveBeenCalledWith(request, config)
  })

  it('rejects invalid bindings before creating a provider task', async () => {
    const taskService = service()
    const { gateway } = gatewayFor(taskService)

    await expectGatewayError(
      gateway.create({ binding: { ...binding, config: { ...config, apiKey: '  ' } }, request }),
      'video_provider_binding_invalid',
    )
    expect(taskService.createTask).not.toHaveBeenCalled()
  })

  it('marks missing create identity as an unknown submission rather than inventing one', async () => {
    const missingIdentity = task()
    delete missingIdentity.providerTaskId
    const taskService = service({
      createTask: vi.fn(async () => missingIdentity),
    })
    const { gateway } = gatewayFor(taskService)

    const error = await expectGatewayError(gateway.create({ binding, request }), 'video_provider_task_identity_invalid')
    expect(error.submissionOutcomeUnknown).toBe(true)
  })

  it('does not feed previous raw or output fields back into reconciliation', async () => {
    const taskService = service({
      refreshTask: vi.fn(async (previous) => {
        expect(previous).toMatchObject({
          id: 'provider-task-1',
          providerTaskId: 'provider-task-1',
          provider: 'volcengine',
          status: 'queued',
          model: request.model,
        })
        expect(previous).not.toHaveProperty('raw')
        expect(previous).not.toHaveProperty('request')
        expect(previous).not.toHaveProperty('videoUrl')
        return task({
          status: 'succeeded',
          rawStatus: 'succeeded',
          videoUrl: 'https://media.example.test/results/provider-task-1.mp4?signature=short-lived',
          usage: { totalTokens: 12, completionTokens: 4 },
        })
      }),
    })
    const { gateway } = gatewayFor(taskService)
    const staleTask: VideoProviderGatewayTask = {
      ...boundTask(),
      videoUrl: 'https://stale.example.test/old.mp4',
    }

    await expect(
      gateway.reconcile({
        binding,
        task: staleTask,
      }),
    ).resolves.toEqual({
      provider: 'volcengine',
      providerTaskId: 'provider-task-1',
      status: 'succeeded',
      model: request.model,
      rawStatus: 'succeeded',
      videoUrl: 'https://media.example.test/results/provider-task-1.mp4?signature=short-lived',
      usage: { totalTokens: 12, completionTokens: 4 },
    })
  })

  it('rejects succeeded responses without a contract output URL', async () => {
    const taskService = service({
      refreshTask: vi.fn(async () => task({ status: 'succeeded' })),
    })
    const { gateway } = gatewayFor(taskService)

    await expectGatewayError(gateway.reconcile({ binding, task: boundTask() }), 'video_provider_output_missing')
  })

  it('requires a closed catalog-selected contract instead of deriving one from the model', async () => {
    const taskService = service()
    const { gateway } = gatewayFor(taskService)

    await expectGatewayError(
      gateway.create({
        binding: {
          ...binding,
          contract: '' as never,
        },
        request,
      }),
      'video_provider_contract_invalid',
    )
    expect(taskService.createTask).not.toHaveBeenCalled()
  })

  it('fails closed for a request whose provider does not match the durable binding', async () => {
    const taskService = service()
    const { gateway } = gatewayFor(taskService)

    await expectGatewayError(
      gateway.create({ binding, request: { ...request, provider: 'minimax' } }),
      'video_provider_binding_invalid',
    )
    expect(taskService.createTask).not.toHaveBeenCalled()
  })

  it('uses fixed contract templates and encodes provider task IDs in task paths', () => {
    const route: VideoProviderGatewayServiceRoute = {
      provider: 'volcengine',
      contract: 'volcengine.seedance.v1',
      createPath: '/api/v3/contents/generations/tasks',
      reconcilePath: '/api/v3/contents/generations/tasks/{taskId}',
      cancelPath: '/api/v3/contents/generations/tasks/{taskId}',
    }

    expect(videoProviderGatewayTaskPath(route, 'reconcile', 'task/id?with#space %')).toBe(
      '/api/v3/contents/generations/tasks/task%2Fid%3Fwith%23space%20%25',
    )
    expect(videoProviderGatewayTaskPath(route, 'cancel', 'task-id')).toBe('/api/v3/contents/generations/tasks/task-id')
  })

  it('selects the documented MiniMax H3 create, query, and delete routes only for its matching binding', async () => {
    const miniMaxRequest = {
      ...request,
      provider: 'minimax' as const,
      model: 'MiniMax-H3',
      resolution: '768p' as const,
    }
    const miniMaxConfig = {
      ...config,
      provider: 'minimax' as const,
      baseUrl: 'https://api.minimax.cn',
      defaultModel: 'MiniMax-H3',
      defaultResolution: '768p' as const,
      models: [
        {
          id: 'MiniMax-H3',
          provider: 'minimax' as const,
          supportedResolutions: ['768p', '2k'] as Array<'768p' | '2k'>,
          supportedRatios: ['16:9'] as Array<'16:9'>,
          supports1080p: false,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsReturnLastFrame: true,
          durationMin: 4,
          durationMax: 15,
          allowSmartDuration: false,
        },
      ],
    }
    const miniMaxBinding: VideoProviderGatewayBinding = {
      ...binding,
      provider: 'minimax',
      adapterId: 'minimax.h3',
      contract: 'minimax.h3.v1',
      config: miniMaxConfig,
    }
    const taskService = service({
      createTask: vi.fn(async () => task({ provider: 'minimax', model: 'MiniMax-H3' })),
    })
    const { gateway, createTaskService } = gatewayFor(taskService)

    await expect(gateway.create({ binding: miniMaxBinding, request: miniMaxRequest })).resolves.toMatchObject({
      provider: 'minimax',
      model: 'MiniMax-H3',
    })
    expect(createTaskService).toHaveBeenCalledWith({
      provider: 'minimax',
      contract: 'minimax.h3.v1',
      createPath: '/v2/video_generation',
      reconcilePath: '/v2/query/video_generation/{taskId}',
      cancelPath: '/v2/video_generation/{taskId}',
    })
    expect(
      videoProviderGatewayTaskPath(
        {
          provider: 'minimax',
          contract: 'minimax.h3.v1',
          createPath: '/v2/video_generation',
          reconcilePath: '/v2/query/video_generation/{taskId}',
          cancelPath: '/v2/video_generation/{taskId}',
        },
        'cancel',
        'task/id',
      ),
    ).toBe('/v2/video_generation/task%2Fid')
    await expectGatewayError(
      gateway.create({
        binding: { ...miniMaxBinding, contract: 'volcengine.seedance.v1' },
        request: miniMaxRequest,
      }),
      'video_provider_binding_invalid',
    )
  })

  it('fails closed if an adapter route has a missing or empty path', () => {
    const malformedRoute = {
      provider: 'volcengine',
      contract: binding.contract,
      createPath: '',
      reconcilePath: '',
      cancelPath: '',
    } as unknown as VideoProviderGatewayServiceRoute

    expect(() => videoProviderGatewayTaskPath(malformedRoute, 'reconcile', 'task-id')).toThrow(
      VideoProviderGatewayError,
    )
    try {
      videoProviderGatewayTaskPath(malformedRoute, 'reconcile', 'task-id')
    } catch (error) {
      expect((error as VideoProviderGatewayError).code).toBe('video_provider_contract_invalid')
    }
  })

  it('uses a task-only reconcile input and leaves output collision validation to local content hashing', async () => {
    const taskService = service({
      refreshTask: vi.fn(async () =>
        task({ status: 'succeeded', videoUrl: 'https://input.example.test/first-frame.png' }),
      ),
    })
    const { gateway } = gatewayFor(taskService)

    await expect(gateway.reconcile({ binding, task: boundTask() })).resolves.toMatchObject({
      status: 'succeeded',
      videoUrl: 'https://input.example.test/first-frame.png',
    })
    expect(taskService.refreshTask).toHaveBeenCalledWith(
      expect.objectContaining({ providerTaskId: 'provider-task-1', model: request.model }),
      config,
    )
  })

  it('fails closed when a refresh response belongs to a different provider task', async () => {
    const taskService = service({
      refreshTask: vi.fn(async () => task({ providerTaskId: 'provider-task-2' })),
    })
    const { gateway } = gatewayFor(taskService)

    await expectGatewayError(gateway.reconcile({ binding, task: boundTask() }), 'video_provider_task_identity_mismatch')
  })

  it('redacts create transport failures and preserves only a stable error code', async () => {
    const taskService = service({
      createTask: vi.fn(async () => {
        throw new VideoProviderError('provider_503', 'https://signed.example.test/?token=provider-secret', {
          status: 503,
          responseBody: { authorization: 'Bearer provider-secret' },
        })
      }),
    })
    const { gateway } = gatewayFor(taskService)

    const error = await expectGatewayError(gateway.create({ binding, request }), 'video_provider_submission_unknown')
    expect(error.retryable).toBe(true)
    expect(error.submissionOutcomeUnknown).toBe(true)
    expect(error.providerCode).toBe('provider_503')
    expect(error.message).not.toContain('provider-secret')
    expect(error).not.toHaveProperty('responseBody')
  })

  it('projects safe retry metadata from a reconciliation transport failure without its response body', async () => {
    const taskService = service({
      refreshTask: vi.fn(async () => {
        throw new VideoProviderError(
          'hoodmagic_get_task_failed',
          'https://signed.example.test/?token=provider-secret',
          {
            status: 429,
            responseBody: { authorization: 'Bearer provider-secret' },
            transportCode: 'RATE_LIMITED',
            retryable: true,
            correlationId: 'provider-correlation-1',
            providerRequestId: 'provider-request-1',
            retryAfterMs: 2_500,
          },
        )
      }),
    })
    const { gateway } = gatewayFor(taskService)

    const error = await expectGatewayError(
      gateway.reconcile({ binding, task: boundTask() }),
      'video_provider_reconcile_failed',
    )

    expect(error).toMatchObject({
      retryable: true,
      providerCode: 'hoodmagic_get_task_failed',
      status: 429,
      transportCode: 'RATE_LIMITED',
      correlationId: 'provider-correlation-1',
      providerRequestId: 'provider-request-1',
      retryAfterMs: 2_500,
    })
    expect(error).not.toHaveProperty('responseBody')
    expect(error.message).not.toContain('provider-secret')
  })

  it('preserves a safe contract classification for a malformed reconciliation response', async () => {
    const taskService = service({
      refreshTask: vi.fn(async () => {
        throw new VideoProviderError('hoodmagic_contract_decode_failed', 'authorization=Bearer provider-secret', {
          retryable: false,
          contractPath: 'data.task_id',
          contractExpected: 'non-empty string',
        })
      }),
    })
    const { gateway } = gatewayFor(taskService)

    const error = await expectGatewayError(
      gateway.reconcile({ binding, task: boundTask() }),
      'video_provider_contract_invalid',
    )

    expect(error).toMatchObject({
      retryable: false,
      providerCode: 'hoodmagic_contract_decode_failed',
      contractPath: 'data.task_id',
      contractExpected: 'non-empty string',
    })
    expect(error.message).not.toContain('provider-secret')
  })

  it('does not call a provider when the caller has already cancelled', async () => {
    const taskService = service()
    const { gateway } = gatewayFor(taskService)
    const controller = new AbortController()
    controller.abort()

    await expectGatewayError(
      gateway.create({ binding, request }, controller.signal),
      'video_provider_operation_cancelled',
    )
    expect(taskService.createTask).not.toHaveBeenCalled()
  })

  it('forwards active cancellation signals to every provider task operation', async () => {
    const taskService = service()
    const { gateway } = gatewayFor(taskService)
    const controller = new AbortController()

    await gateway.create({ binding, request }, controller.signal)
    await gateway.reconcile({ binding, task: boundTask() }, controller.signal)
    await gateway.cancel({ binding, task: boundTask() }, controller.signal)

    expect(taskService.createTask).toHaveBeenCalledWith(request, config, { signal: controller.signal })
    expect(taskService.refreshTask).toHaveBeenCalledWith(
      expect.objectContaining({ providerTaskId: 'provider-task-1', model: request.model }),
      config,
      { signal: controller.signal },
    )
    expect(taskService.cancelTask).toHaveBeenCalledWith(
      expect.objectContaining({ providerTaskId: 'provider-task-1', model: request.model }),
      config,
      { signal: controller.signal },
    )
  })

  it('returns an undefined cancellation result without projecting a synthetic task', async () => {
    const taskService = service({ cancelTask: vi.fn(async () => undefined) })
    const { gateway } = gatewayFor(taskService)

    await expect(gateway.cancel({ binding, task: boundTask() })).resolves.toBeUndefined()
    expect(taskService.cancelTask).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'provider-task-1',
        providerTaskId: 'provider-task-1',
        status: 'queued',
      }),
      config,
    )
  })

  it('fails closed before a task-only call when the snapshot-bound model no longer matches its closed binding', async () => {
    const taskService = service()
    const { gateway } = gatewayFor(taskService)

    await expectGatewayError(
      gateway.reconcile({ binding, task: boundTask({ model: 'drifted-model' }) }),
      'video_provider_task_model_mismatch',
    )
    expect(taskService.refreshTask).not.toHaveBeenCalled()
  })
})

it.each(['moyu.video.v1', 'hoodmagic.seedance.v1'] as const)('rejects retired route %s before invoking a provider service', async contract => {
  const taskService = service()
  const { gateway } = gatewayFor(taskService)
  await expect(gateway.create({ binding: { ...binding, contract }, request })).rejects.toMatchObject({ code: 'model_protocol_retired' })
  expect(taskService.createTask).not.toHaveBeenCalled()
})
