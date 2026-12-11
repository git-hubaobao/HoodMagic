import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { GenerationRunDetails, maskProviderIdentity } from './GenerationRunDetails'

const run = {
  id: 'run-image-1',
  mediaKind: 'image',
  status: 'succeeded',
  configurationSnapshot: { model: 'configured-model', size: '1024x1024' },
  providerBinding: {
    provider: 'provider-safe',
    accountScope: 'account-safe',
    providerTaskId: 'provider-task-safe',
    boundAt: '2026-07-29T00:00:00.100Z',
  },
  acceptedAt: '2026-07-29T00:00:00.000Z',
  completedAt: '2026-07-29T00:00:01.250Z',
} as unknown as GenerationRun

const artifact = {
  id: 'artifact-image-1',
  runId: run.id,
  isPrimary: true,
  metadata: {
    effectiveConfiguration: { model: 'effective-model', quality: 'high' },
    usage: { images: 1 },
    providerRequestId: 'request-safe',
  },
} as unknown as GenerationArtifact

describe('GenerationRunDetails', () => {
  it('shows safe stream diagnostics and separate body adoption in history', () => {
    const markup = renderToStaticMarkup(createElement(GenerationRunDetails, { artifacts: [], language: 'zh', run: {
      ...run, textAdoption: 'storage_pending', error: { code: 'text_submission_unknown', providerCode: 'responses_stream_unknown_event', message: 'Safe error', retryable: false,
        textDiagnostic: { stage: 'stream_parse', protocol: 'responses', eventType: 'unknown_event', httpStatus: 200 } },
    } as GenerationRun }))
    expect(markup).toContain('解析响应流')
    expect(markup).toContain('unknown_event')
    expect(markup).toContain('responses_stream_unknown_event')
    expect(markup).toContain('等待本地保存恢复')
  })
  it.each([
    ['anthropic_messages', 'Anthropic Messages'],
    ['gemini_generate_content', 'Gemini generateContent'],
    ['dashscope_generation', 'DashScope Generation'],
  ] as const)('labels buffered %s diagnostics as their actual protocol and first body byte', (protocol, label) => {
    const markup = renderToStaticMarkup(createElement(GenerationRunDetails, { artifacts: [], language: 'zh', run: {
      ...run, error: { code: 'text_submission_unknown', message: 'Local waiting ended.', retryable: false,
        textDiagnostic: { stage: 'first_event', protocol, httpStatus: 503 } },
    } as GenerationRun }))
    expect(markup).toContain(label)
    expect(markup).toContain('等待响应正文首字节')
    expect(markup).toContain('503')
    expect(markup).not.toContain('Chat Completions')
  })

  it('renders effective configuration, provider identity, elapsed time, usage and request identity', () => {
    const markup = renderToStaticMarkup(
      createElement(GenerationRunDetails, {
        artifacts: [artifact],
        language: 'en',
        run,
      }),
    )

    expect(markup).toContain('effective-model')
    expect(markup).toContain('provider-safe')
    expect(markup).not.toContain('provider-task-safe')
    expect(markup).toContain('••••safe')
    expect(markup).toContain('1,250 ms')
    expect(markup).toContain('&quot;images&quot;:1')
    expect(markup).toContain('request-safe')
    expect(markup).toContain('Effective configuration')
  })

  it('falls back to the immutable run configuration and structured error request id', () => {
    const failed = {
      ...run,
      status: 'failed',
      completedAt: undefined,
      error: {
        code: 'provider_http_500',
        message: 'Provider failed.',
        retryable: true,
        requestId: 'request-from-error',
        contractPath: 'data.task_id',
        contractExpected: 'non-empty string',
      },
    } as unknown as GenerationRun
    const markup = renderToStaticMarkup(
      createElement(GenerationRunDetails, {
        artifacts: [],
        language: 'en',
        run: failed,
      }),
    )

    expect(markup).toContain('configured-model')
    expect(markup).toContain('request-from-error')
    expect(markup).toContain('Provider task ID')
    expect(markup).toContain('Response field')
    expect(markup).toContain('data.task_id')
    expect(markup).toContain('Expected type')
    expect(markup).toContain('non-empty string')
  })

  it('reveals only a short provider task suffix', () => {
    expect(maskProviderIdentity('provider-task-safe')).toBe('••••safe')
    expect(maskProviderIdentity('abc')).toBe('••••abc')
    expect(maskProviderIdentity(undefined)).toBe('-')
  })
  it('shows safe text failure stage without rendering extra provider payloads', () => {
    const markup = renderToStaticMarkup(createElement(GenerationRunDetails, { artifacts: [], language: 'zh', run: {
      ...run, error: { code: 'provider_timeout', message: 'Timed out', retryable: false,
        textDiagnostic: { stage: 'first_event', protocol: 'responses', diagnosticId: 'safe-diagnostic', raw: 'PRIVATE_PROVIDER_PAYLOAD' } },
    } as unknown as GenerationRun }))
    expect(markup).toContain('等待首个有效事件')
    expect(markup).toContain('Responses')
    expect(markup).toContain('safe-diagnostic')
    expect(markup).not.toContain('PRIVATE_PROVIDER_PAYLOAD')
  })
})
