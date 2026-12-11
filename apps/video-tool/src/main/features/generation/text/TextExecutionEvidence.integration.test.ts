import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { TextExecutionEvidenceStore } from './TextExecutionEvidenceStore'
import type { TextExecutionScope } from './TextExecutionScope'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import { jsonOnlyHttpClient, listenTextProvider } from './testSupport/LocalTextProvider'

const scope: TextExecutionScope = {
  version: 1,
  protocol: 'responses',
  tokenParameter: 'max_output_tokens',
  endpointRevision: 'a'.repeat(64),
  accountRevision: 'b'.repeat(64),
  evidenceScope: 'c'.repeat(64),
}
const request = {
  runId: 'evidence-fixture-run',
  providerId: 'fixture-profile',
  model: 'Fixture/Future-Text',
  runtimeBinding: {
    modelConfigId: 'fixture-model',
    providerProfileId: 'fixture-profile',
    providerConnectionId: 'fixture-connection',
    adapterId: 'openai.chat-completions' as const,
    contractVersion: 1 as const,
    upstreamModel: 'Fixture/Future-Text',
    executionScope: scope,
  },
  messages: [{ role: 'user' as const, content: 'Local fixture only' }],
  maxTokens: 71,
  effectiveConfiguration: {},
}
const withStore = async (test: (store: TextExecutionEvidenceStore, directory: string) => Promise<void>) => {
  const root = resolve(process.cwd(), '../../tmp/text-evidence-fixtures')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'gateway-'))
  const cleanupFixture = async () => {
    if (!resolve(directory).startsWith(`${root}${sep}`)) throw new Error('Unsafe fixture cleanup')
    await rm(directory, { recursive: true, force: true })
  }
  try {
    await test(new TextExecutionEvidenceStore(directory), directory)
  } finally {
    await cleanupFixture()
  }
}
const gatewayFor = (
  baseUrl: string,
  httpClient: ProviderHttpClient,
  store: TextExecutionEvidenceStore,
  options: { timeoutMs?: number; executionScope?: TextExecutionScope } = {},
) =>
  new OpenAiTextProviderGateway({
    httpClient,
    timeoutMs: options.timeoutMs ?? 2_000,
    recordExecution: (target, result) => store.record(target, result),
    resolveBinding: async () => ({
      baseUrl,
      apiKey: 'fixture-only-key',
      accountScope: 'fixture-account',
      executionScope: options.executionScope ?? scope,
      capabilities: { protocol: 'responses', tokenParameter: 'max_output_tokens', supportsTemperature: false },
    }),
  })

describe('actual execution evidence classification and scope isolation', () => {
  it.each([
    [
      'missing completion',
      200,
      'text/event-stream',
      'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
      'unknown',
    ],
    ['incomplete response', 200, 'application/json', '{"status":"incomplete","output_text":"partial"}', 'failed'],
    ['pending result', 200, 'application/json', '{"status":"in_progress","output_text":"partial"}', 'unknown'],
    [
      'malformed partial',
      200,
      'text/event-stream',
      'data: {"type":"response.output_text.delta","delta":"partial"}\n\ndata: broken\n\n',
      'unknown',
    ],
    ['HTTP 401', 401, 'application/json', '{"error":{"message":"private"}}', 'failed'],
    ['HTTP 400', 400, 'application/json', '{"error":{"message":"private"}}', 'failed'],
    ['explicit failed JSON', 200, 'application/json', '{"status":"failed","error":{"message":"private"}}', 'failed'],
    [
      'explicit failed SSE',
      200,
      'text/event-stream',
      'data: {"type":"response.failed","response":{"status":"failed"}}\n\n',
      'failed',
    ],
  ] as const)(
    'records %s conservatively without changing another target or retrying',
    async (_name, status, mime, body, state) => {
      await withStore(async (store, directory) => {
        const otherScope = { ...scope, evidenceScope: 'd'.repeat(64) }
        await store.record(otherScope, { state: 'succeeded', completedAt: '2026-10-14T00:00:00.000Z' })
        let submissions = 0
        const local = await listenTextProvider((_incoming, response) => {
          submissions++
          response.writeHead(status, { 'content-type': mime })
          response.end(body)
        })
        try {
          await expect(
            gatewayFor(local.baseUrl, jsonOnlyHttpClient(), store).generate(request, new AbortController().signal),
          ).rejects.toBeInstanceOf(Error)
          const restarted = new TextExecutionEvidenceStore(directory)
          expect(await restarted.project(scope)).toMatchObject({ verification: state, lastExecution: { state } })
          expect(await restarted.project(otherScope)).toMatchObject({ verification: 'succeeded' })
          expect(submissions).toBe(1)
        } finally {
          await local.close()
        }
      })
    },
  )

  it('treats the Main network_connection protocol error as an unknown submitted result', async () => {
    await withStore(async (store) => {
      const invoke = vi.fn(async () => {
        throw new ProviderTransportError({
          code: 'PROVIDER_PROTOCOL_ERROR',
          messageKey: 'network_connection',
          retryable: false,
          correlationId: request.runId,
          details: { networkStage: 'request' },
        })
      })
      await expect(
        gatewayFor('https://fixture.example/v1', { request: invoke }, store).generate(
          request,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ messageKey: 'network_connection' })
      expect(await store.project(scope)).toMatchObject({ verification: 'unknown' })
      expect(invoke).toHaveBeenCalledOnce()
    })
  })

  it.each(['timeout', 'abort', 'disconnect'] as const)(
    'records actual partial SSE %s without resubmission',
    async (action) => {
      await withStore(async (store) => {
        let entered!: () => void
        const received = new Promise<void>((resolve) => {
          entered = resolve
        })
        let submissions = 0
        const local = await listenTextProvider((_incoming, response) => {
          submissions++
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write('data: {"type":"response.output_text.delta","delta":"partial"}\n\n')
          entered()
          if (action === 'disconnect') setTimeout(() => response.destroy(), 30)
        })
        try {
          const controller = new AbortController()
          const generated = expect(
            gatewayFor(local.baseUrl, new FetchProviderHttpClient(), store, {
              timeoutMs: action === 'timeout' ? 300 : 2_000,
            }).generate(request, controller.signal),
          ).rejects.toBeInstanceOf(Error)
          await received
          if (action === 'abort') controller.abort()
          await generated
          expect(await store.project(scope)).toMatchObject({
            verification: action === 'abort' ? 'cancelled' : 'unknown',
          })
          expect(submissions).toBe(1)
        } finally {
          await local.close()
        }
      })
    },
  )

  it('does not record or submit a binding that changed before dispatch', async () => {
    await withStore(async (store) => {
      const invoke = vi.fn()
      const record = vi.spyOn(store, 'record')
      await expect(
        gatewayFor('https://fixture.example/v1', { request: invoke }, store, {
          executionScope: { ...scope, accountRevision: 'e'.repeat(64) },
        }).generate(request, new AbortController().signal),
      ).rejects.toMatchObject({ code: 'text_binding_scope_changed' })
      expect(record).not.toHaveBeenCalled()
      expect(invoke).not.toHaveBeenCalled()
      expect(await store.project(scope)).toMatchObject({ verification: 'unverified' })
    })
  })

  it('does not discard or resend a generated result when the evidence index write fails', async () => {
    await withStore(async (store) => {
      vi.spyOn(store, 'record').mockRejectedValue(new Error('private index failure'))
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      let submissions = 0
      const local = await listenTextProvider((_incoming, response) => {
        submissions++
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end('{"status":"completed","output_text":"completed result"}')
      })
      try {
        await expect(
          gatewayFor(local.baseUrl, jsonOnlyHttpClient(), store).generate(request, new AbortController().signal),
        ).resolves.toMatchObject({ text: 'completed result' })
        expect(submissions).toBe(1)
        expect(warning).toHaveBeenCalledWith('Text execution evidence index could not be saved.')
        expect(JSON.stringify(warning.mock.calls)).not.toContain('private')
      } finally {
        warning.mockRestore()
        await local.close()
      }
    })
  })
})
