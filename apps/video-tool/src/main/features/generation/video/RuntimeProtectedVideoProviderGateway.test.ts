import type { ProviderRuntimePolicy, VideoGenerationRequest, VideoTaskStatus } from '@hoodmagic/video-core'
import { ProviderTransportError } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeProtectedVideoProviderGateway } from './RuntimeProtectedVideoProviderGateway'
import type {
  VideoProviderGateway,
  VideoProviderGatewayBinding,
  VideoProviderGatewayCreateInput,
  VideoProviderGatewayTask,
  VideoProviderGatewayTaskInput,
} from './VideoProviderGateway'
import { VideoProviderGatewayError } from './VideoProviderGateway'
import { VideoProviderRuntimeController } from './VideoProviderRuntimeController'

const policy: ProviderRuntimePolicy = Object.freeze({
  maxConcurrent: 1,
  queueTimeoutMs: 1_000,
  failureThreshold: 1,
  circuitOpenMs: 1_000,
})

const readRetryPolicy = Object.freeze({
  maxAttempts: 3,
  baseDelayMs: 0,
  maxDelayMs: 0,
  maxRetryAfterMs: 0,
  jitterRatio: 0,
})

const binding = Object.freeze({
  provider: 'hoodmagic' as const,
  accountScope: 'profile-1',
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  adapterId: 'hoodmagic.seedance' as const,
  contractVersion: 1 as const,
  contract: 'hoodmagic.seedance.v1' as const,
  config: {},
}) as VideoProviderGatewayBinding

const request = Object.freeze({ provider: 'hoodmagic', model: 'model-1' }) as VideoGenerationRequest
const task = Object.freeze({
  provider: 'hoodmagic' as const,
  providerTaskId: 'task-1',
  status: 'queued' as VideoTaskStatus,
  model: 'model-1',
}) as VideoProviderGatewayTask
const createInput = Object.freeze({ binding, request }) as VideoProviderGatewayCreateInput
const taskInput = Object.freeze({ binding, task }) as VideoProviderGatewayTaskInput

const providerTimeout = (correlationId: string): ProviderTransportError =>
  new ProviderTransportError({
    code: 'PROVIDER_TIMEOUT',
    messageKey: 'provider.timeout',
    retryable: true,
    correlationId,
  })

describe('RuntimeProtectedVideoProviderGateway', () => {
  it('does not invoke or replay a paid create while the shared circuit is open', async () => {
    const delegate: VideoProviderGateway = {
      create: vi.fn(async () => task),
      reconcile: vi.fn(async () => Promise.reject(providerTimeout('provider-read'))),
      cancel: vi.fn(async () => undefined),
    }
    const gateway = new RuntimeProtectedVideoProviderGateway({
      delegate,
      controller: new VideoProviderRuntimeController({ policy }),
      nextCorrelationId: (operation) => `wrapper-${operation}`,
      retryPolicy: { ...readRetryPolicy, maxAttempts: 1 },
    })

    await expect(gateway.reconcile(taskInput)).rejects.toMatchObject({ code: 'video_provider_reconcile_failed' })
    await expect(gateway.create(createInput)).rejects.toMatchObject({
      code: 'video_provider_create_rejected',
      retryable: true,
      submissionOutcomeUnknown: false,
      providerCode: 'PROVIDER_UNAVAILABLE',
    })
    expect(delegate.create).not.toHaveBeenCalled()
  })

  it('forwards a caller cancellation signal into the delegated gateway', async () => {
    const signal = new AbortController().signal
    const delegate: VideoProviderGateway = {
      create: vi.fn(async () => task),
      reconcile: vi.fn(async () => task),
      cancel: vi.fn(async () => undefined),
    }
    const gateway = new RuntimeProtectedVideoProviderGateway({
      delegate,
      controller: new VideoProviderRuntimeController({ policy }),
    })

    await expect(gateway.create(createInput, signal)).resolves.toEqual(task)
    expect(delegate.create).toHaveBeenCalledWith(createInput, signal)
  })

  it('retries a safe reconcile through admission but never retries a paid create', async () => {
    const retryableReadError = new VideoProviderGatewayError('video_provider_reconcile_failed', 'retryable', {
      retryable: true,
      providerCode: 'PROVIDER_TIMEOUT',
      transportCode: 'PROVIDER_TIMEOUT',
    })
    const retryableCreateError = new VideoProviderGatewayError('video_provider_submission_unknown', 'unknown', {
      retryable: true,
      submissionOutcomeUnknown: true,
      providerCode: 'PROVIDER_TIMEOUT',
      transportCode: 'PROVIDER_TIMEOUT',
    })
    const retryableCancelError = new VideoProviderGatewayError('video_provider_cancel_failed', 'retryable', {
      retryable: true,
      providerCode: 'PROVIDER_TIMEOUT',
      transportCode: 'PROVIDER_TIMEOUT',
    })
    const delegate: VideoProviderGateway = {
      create: vi.fn(async () => Promise.reject(retryableCreateError)),
      reconcile: vi
        .fn<VideoProviderGateway['reconcile']>()
        .mockRejectedValueOnce(retryableReadError)
        .mockRejectedValueOnce(retryableReadError)
        .mockResolvedValueOnce(task),
      cancel: vi.fn(async () => Promise.reject(retryableCancelError)),
    }
    const delay = vi.fn(async () => undefined)
    const gateway = new RuntimeProtectedVideoProviderGateway({
      delegate,
      controller: new VideoProviderRuntimeController({
        policy: { ...policy, failureThreshold: 3 },
      }),
      retryPolicy: readRetryPolicy,
      delay,
    })

    await expect(gateway.reconcile(taskInput)).resolves.toEqual(task)
    expect(delegate.reconcile).toHaveBeenCalledTimes(3)
    expect(delay).toHaveBeenCalledTimes(2)

    await expect(gateway.create(createInput)).rejects.toBe(retryableCreateError)
    expect(delegate.create).toHaveBeenCalledOnce()
    await expect(gateway.cancel(taskInput)).rejects.toBe(retryableCancelError)
    expect(delegate.cancel).toHaveBeenCalledOnce()
  })

  it('honors a safe retry-after hint only while retrying reconciliation', async () => {
    const rateLimitedReadError = new VideoProviderGatewayError('video_provider_reconcile_failed', 'rate limited', {
      retryable: true,
      status: 429,
      transportCode: 'RATE_LIMITED',
      retryAfterMs: 400,
    })
    const delegate: VideoProviderGateway = {
      create: vi.fn(async () => task),
      reconcile: vi
        .fn<VideoProviderGateway['reconcile']>()
        .mockRejectedValueOnce(rateLimitedReadError)
        .mockResolvedValueOnce(task),
      cancel: vi.fn(async () => undefined),
    }
    const delay = vi.fn(async () => undefined)
    const gateway = new RuntimeProtectedVideoProviderGateway({
      delegate,
      controller: new VideoProviderRuntimeController({
        policy: { ...policy, failureThreshold: 3 },
      }),
      retryPolicy: { ...readRetryPolicy, maxAttempts: 2, maxRetryAfterMs: 500 },
      delay,
    })

    await expect(gateway.reconcile(taskInput)).resolves.toEqual(task)

    expect(delegate.reconcile).toHaveBeenCalledTimes(2)
    expect(delay).toHaveBeenCalledExactlyOnceWith(400, undefined)
  })
})
