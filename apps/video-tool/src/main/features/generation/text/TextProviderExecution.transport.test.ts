import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createAcceptedGenerationRun, type GenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import type { ProviderHttpRequest } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Contracts'
import type { OpenAiLlmProtocol } from '../../../media/openAiLlm'
import { resolveTextExecutionBinding } from './TextExecutionBinding'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import { FileTextOutputCheckpointStore } from './TextOutputCheckpointStore'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import { listenIsolatedTextProvider as listenTextProvider, type IsolatedLocalTextProvider } from './testSupport/IsolatedLocalTextProvider'

const models = ['gpt-5.5', 'gpt-6-sol', 'doubao-seed-2-1-pro-260628'] as const
const imageBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1X8AAAAASUVORK5CYII=',
  'base64',
)
const imageId = createHash('sha256').update(imageBytes).digest('hex')
const clock = { now: () => '2026-10-15T03:10:30.000Z' }
let sequence = 0
const ids = { nextId: (prefix: string) => `${prefix}-${++sequence}` }
const cancellation = { aborted: false, throwIfAborted() {} }
const context = (run: GenerationRun) => ({ run, clock, ids, cancellation })
const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\r\n\r\n`
const output = '本地供应商完整回答。'

const fixture = async (
  localProvider: IsolatedLocalTextProvider,
  model: (typeof models)[number],
  protocol: OpenAiLlmProtocol,
  image: boolean,
  options: { timeoutMs?: number; relayToken?: 'max_tokens' | 'max_completion_tokens' } = {},
) => {
  const ark = model === 'doubao-seed-2-1-pro-260628'
  const binding: MainOnlyResolvedProviderRuntimeBinding = {
    providerDefinitionId: ark ? 'volcengine' : 'third-party-compatible',
    modelConfigId: 'model',
    providerProfileId: 'profile',
    providerConnectionId: 'connection',
    upstreamModel: model,
    adapterId: ark ? 'volcengine.ark-chat-completions' : 'openai.chat-completions',
    contractVersion: 1,
    mediaKind: 'text',
    endpointSchemaId: ark ? 'endpoint.volcengine-ark.v1' : 'endpoint.openai-compatible.v1',
    endpointConfig: {
      baseUrl: `https://text-fixture.invalid/${ark ? 'api/v3' : 'v1'}`,
      textProtocol: protocol,
      ...(options.relayToken ? { chatTokenParameter: options.relayToken } : {}),
    },
    credentialBindingId: 'synthetic-binding',
    credentials: { apiKey: 'synthetic-only' },
    capabilitySchemaId: ark ? 'capability.volcengine.ark-chat-completions.v1' : 'capability.openai.chat-completions.v1',
    capabilityValues: {
      textToText: true,
      supportsImageInput: true,
      supportsTemperature: false,
      tokenParameter: ark ? 'max_tokens' : 'max_completion_tokens',
    },
  }
  const execution = resolveTextExecutionBinding(binding)
  const run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: ids.nextId('command'),
      workflowId: 'workflow',
      nodeId: 'text-node',
      mediaKind: 'text',
      inputSnapshot: {
        prompt: '请给出一个简短标题。',
        ...(image
          ? {
              documentText: '正文上下文。',
              attachments: [
                {
                  kind: 'image',
                  inputId: imageId,
                  contentHash: imageId,
                  contentIdentity: `sha256:${imageId}`,
                  mimeType: 'image/png',
                  width: 1,
                  height: 1,
                  sizeBytes: imageBytes.length,
                },
              ],
            }
          : {}),
      },
      configurationSnapshot: {
        providerId: binding.providerProfileId,
        model,
        ...execution.snapshot,
        temperature: 0.7,
        maxTokens: 2048,
      },
      submittedBy: 'user',
      expectedNodeRevision: 1,
    },
    1,
    { clock, ids },
  )
  const root = resolve('../../tmp/text-provider-execution-repair')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'case-'))
  const checkpoints = new FileTextOutputCheckpointStore(directory)
  const requests: ProviderHttpRequest[] = []
  const client = new FetchProviderHttpClient({
    compatibleContentTypes: { json: ['text/event-stream'], binary: ['application/json'] },
    fetch: (input, init) => {
      const target = new URL(input instanceof Request ? input.url : String(input))
      if (target.origin !== 'https://text-fixture.invalid') throw new Error('Fixture refuses a real provider target.')
      // Preserve HTTPS binding validation and the exact wire path. Only this
      // explicit fixture maps its synthetic origin to the local HTTP server.
      const local = new URL(localProvider.baseUrl)
      return localProvider.fetch(`${local.origin}${target.pathname}${target.search}`, init)
    },
  })
  const gateway = new OpenAiTextProviderGateway({
    httpClient: {
      request: async (request) => {
        requests.push(request)
        return client.request(request)
      },
      stream: async (request, sink) => {
        requests.push(request)
        return client.stream(request, sink)
      },
    } as import('@hoodmagic/video-core').ProviderStreamingHttpClient,
    ...options,
    resolveBinding: async () => ({
      ...execution.snapshot,
      executionScope: execution.executionScope,
      capabilities: execution.capabilities,
      baseUrl: execution.baseUrl,
      apiKey: 'synthetic-only',
      accountScope: 'synthetic-account',
    }),
  })
  const executor = new TextGenerationExecutor(
    gateway,
    undefined,
    undefined,
    undefined,
    {
      resolve: async () => ({ kind: 'image', mimeType: 'image/png', bytes: imageBytes }),
    },
    checkpoints,
  )
  return { executor, run, checkpoints, requests, execution }
}

describe.each(models)('%s actual local HTTP execution', (model) => {
  it.each([
    ['chat-completions', 'json', false],
    ['chat-completions', 'sse', false],
    ['chat-completions', 'json', true],
    ['chat-completions', 'sse', true],
    ['responses', 'json', false],
    ['responses', 'sse', false],
    ['responses', 'json', true],
    ['responses', 'sse', true],
  ] as const)('saves %s/%s output with image=%s and one submission', async (protocol, format, image) => {
    const submissions: { path: string | undefined; body: Record<string, unknown> }[] = []
    const local = await listenTextProvider((request, response, body) => {
      submissions.push({ path: request.url, body: JSON.parse(body) })
      response.writeHead(200, { 'content-type': format === 'json' ? 'application/json' : 'text/event-stream' })
      if (format === 'json') {
        response.end(
          JSON.stringify(
            protocol === 'responses'
              ? {
                  model,
                  status: 'completed',
                  output: [
                    {
                      type: 'message',
                      role: 'assistant',
                      status: 'completed',
                      content: [{ type: 'output_text', text: output }],
                    },
                  ],
                }
              : {
                  model,
                  choices: [{ index: 0, message: { role: 'assistant', content: output }, finish_reason: 'stop' }],
                },
          ),
        )
      } else {
        const bytes = Buffer.from(
          protocol === 'responses'
            ? sse({ type: 'response.created', response: { model, status: 'in_progress' } }) +
                sse({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: output }) +
                sse({ type: 'response.completed', response: { model, status: 'completed' } })
            : sse({ model, choices: [{ index: 0, delta: { reasoning_content: 'private reasoning' } }] }) +
                sse({ model, choices: [{ index: 0, delta: { content: output } }] }) +
                sse({ model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
                'data: [DONE]\r\n\r\n',
        )
        const split = bytes.indexOf(Buffer.from('本')) + 1
        response.write(bytes.subarray(0, split))
        response.end(bytes.subarray(split))
      }
    })
    try {
      const test = await fixture(local, model, protocol, image)
      const prepared = await test.executor.prepare(context(test.run))
      const result = await test.executor.submit(prepared, context(test.run))
      expect(result).toMatchObject({ disposition: 'completed', output: { text: output, model } })
      expect(test.requests).toHaveLength(1)
      expect(test.requests[0]?.timeoutMs).toBe(600_000)
      expect(test.requests[0]?.timeouts).toEqual({ responseHeadersMs: 120_000, firstEventMs: 120_000, streamIdleMs: 120_000, totalMs: 600_000 })
      expect(submissions).toHaveLength(1)
      const submitted = submissions[0]
      if (!submitted) throw new Error('Expected the local provider to receive exactly one request.')
      expect(submitted.path).toBe(
        `${model.startsWith('doubao') ? '/api/v3' : '/v1'}/${protocol === 'responses' ? 'responses' : 'chat/completions'}`,
      )
      const parameter =
        protocol === 'responses'
          ? 'max_output_tokens'
          : model.startsWith('doubao')
            ? 'max_tokens'
            : 'max_completion_tokens'
      expect(submitted.body).toMatchObject({ model, [parameter]: 2048, stream: true })
      expect(submitted.body).not.toHaveProperty('temperature')
      for (const other of ['max_tokens', 'max_completion_tokens', 'max_output_tokens'].filter(
        (key) => key !== parameter,
      )) {
        expect(submitted.body).not.toHaveProperty(other)
      }
      if (image) {
        const expectedImage = `data:image/png;base64,${imageBytes.toString('base64')}`
        if (protocol === 'responses') {
          expect(submitted.body.input).toEqual([
            expect.objectContaining({
              content: expect.arrayContaining([
                { type: 'input_image', image_url: expectedImage },
                expect.objectContaining({ type: 'input_text', text: expect.stringContaining('正文上下文。') }),
              ]),
            }),
          ])
        } else {
          expect(submitted.body.messages).toEqual([
            expect.objectContaining({
              content: expect.arrayContaining([{ type: 'image_url', image_url: { url: expectedImage } }]),
            }),
          ])
        }
      }
      // Reopen the actual durable checkpoint, not an in-memory callback mock.
      expect(
        await new FileTextOutputCheckpointStore(resolve(test.checkpoints.directory, '../../')).get(test.run),
      ).toMatchObject({ text: output, model })
      const artifacts = await test.executor.materialize(test.run, {
        ...context(test.run),
        output: result.output as JsonObject,
      })
      expect(artifacts).toHaveLength(1)
      expect(artifacts[0]).toMatchObject({ mediaKind: 'text', locator: { kind: 'inline_text', text: output } })
      expect(JSON.stringify(result)).not.toContain('private reasoning')
      expect(JSON.stringify(result)).not.toContain('synthetic-only')
    } finally {
      await local.close()
    }
  })

  it.each(['chat-completions', 'responses'] as const)(
    'settles %s HTTP 400 as failure, not submission_unknown',
    async (protocol) => {
      let submissions = 0
      const parameter =
        protocol === 'responses'
          ? 'max_output_tokens'
          : model.startsWith('doubao')
            ? 'max_tokens'
            : 'max_completion_tokens'
      const local = await listenTextProvider((_request, response) => {
        submissions++
        response.writeHead(400, { 'content-type': 'application/json', 'x-request-id': 'safe-400-id' })
        response.end(
          JSON.stringify({
            error: {
              type: 'invalid_request_error',
              code: 'unsupported_parameter',
              param: parameter,
              message: 'private prompt and secret upstream detail',
            },
          }),
        )
      })
      try {
        const test = await fixture(local, model, protocol, false)
        const result = await test.executor.submit(await test.executor.prepare(context(test.run)), context(test.run))
        expect(result).toMatchObject({
          disposition: 'failed',
          error: {
            code: 'provider_http_400',
            retryable: false,
            requestId: 'safe-400-id',
            message: expect.stringContaining('output token parameter'),
          },
        })
        expect(JSON.stringify(result)).not.toContain('private')
        expect(submissions).toBe(1)
        expect(await test.checkpoints.get(test.run)).toBeUndefined()
      } finally {
        await local.close()
      }
    },
  )
})

it.each(['chat-completions', 'responses'] as const)(
  'uses a saved relay Chat token choice only, without automatic protocol fallback (%s)',
  async (protocol) => {
    const bodies: Record<string, unknown>[] = []
    const local = await listenTextProvider((_request, response, body) => {
      bodies.push(JSON.parse(body))
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify(
          protocol === 'responses'
            ? { status: 'completed', output_text: output }
            : { choices: [{ message: { content: output } }] },
        ),
      )
    })
    try {
      const test = await fixture(local, 'gpt-5.5', protocol, false, { relayToken: 'max_tokens' })
      expect(
        (await test.executor.submit(await test.executor.prepare(context(test.run)), context(test.run))).disposition,
      ).toBe('completed')
      expect(bodies).toHaveLength(1)
      expect(bodies[0]).toHaveProperty(protocol === 'responses' ? 'max_output_tokens' : 'max_tokens', 2048)
      expect(bodies[0]).not.toHaveProperty('max_completion_tokens')
    } finally {
      await local.close()
    }
  },
)

it.each([
  ['chat-completions', 'cancel'],
  ['responses', 'cancel'],
  ['chat-completions', 'timeout'],
  ['responses', 'timeout'],
] as const)('settles %s partial %s without publishing or resubmitting', async (protocol, action) => {
  let entered!: () => void
  const received = new Promise<void>((done) => {
    entered = done
  })
  let submissions = 0
  const local = await listenTextProvider((_request, response) => {
    submissions++
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(
      sse(
        protocol === 'responses'
          ? { type: 'response.output_text.delta', delta: 'private partial' }
          : { choices: [{ delta: { content: 'private partial' } }] },
      ),
    )
    entered()
  })
  try {
    const test = await fixture(local, 'gpt-6-sol', protocol, false, {
      timeoutMs: action === 'timeout' ? 300 : 2_000,
    })
    const result = test.executor.submit(await test.executor.prepare(context(test.run)), context(test.run))
    await received
    if (action === 'cancel') await test.executor.cancel(test.run, context(test.run))
    await expect(result).resolves.toMatchObject({
      disposition: action === 'cancel' ? 'cancelled' : 'submission_unknown',
    })
    expect(submissions).toBe(1)
    expect(await test.checkpoints.get(test.run)).toBeUndefined()
  } finally {
    await local.close()
  }
})

it.each([
  ['responses', { type: 'error', message: 'private details' }, 'responses_stream_provider_error'],
  ['chat-completions', { error: { message: 'private details' } }, 'text_stream_provider_error'],
  ['chat-completions', { choices: [{ index: 0, delta: {}, finish_reason: 'length' }] }, 'chat_finish_incomplete'],
] as const)(
  'settles %s terminal %j without waiting for EOF or losing its decoder error',
  async (protocol, terminal, providerCode) => {
    let submissions = 0
    const local = await listenTextProvider((_request, response) => {
      submissions++
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'safe-terminal-id' })
      response.write(
        sse(
          protocol === 'responses'
            ? { type: 'response.output_text.delta', delta: 'private partial' }
            : { choices: [{ index: 0, delta: { content: 'private partial' } }] },
        ),
      )
      // Deliberately leave the response open. The authoritative error must abort
      // only its internal transport and preserve the decoder's terminal error.
      response.write(sse(terminal))
    })
    try {
      const test = await fixture(local, 'gpt-6-sol', protocol, false, { timeoutMs: 10_000 })
      const settled = test.executor.submit(await test.executor.prepare(context(test.run)), context(test.run))
      await expect(settled).resolves.toMatchObject({
        disposition: 'failed',
        error: {
          providerCode,
          requestId: 'safe-terminal-id',
          retryable: false,
        },
      })
      expect(submissions).toBe(1)
      expect(test.requests).toHaveLength(1)
      expect(await test.checkpoints.get(test.run)).toBeUndefined()
    } finally {
      await local.close()
    }
  },
  2_000,
)
