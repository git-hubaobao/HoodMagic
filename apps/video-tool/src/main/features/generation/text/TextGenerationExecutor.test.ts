import { createAcceptedGenerationRun, type GenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'

import { TextGenerationExecutor } from './TextGenerationExecutor'
import { TextMaterializer } from './TextMaterializer'
import type { TextProviderGateway } from './TextProviderGateway'

const clock = { now: () => '2026-07-28T00:00:00.000Z' }
let id = 0
const ids = { nextId: (prefix: string) => `${prefix}-${++id}` }
const cancellation = {
  aborted: false,
  throwIfAborted: () => undefined,
}

const textRun = (
  configurationSnapshot: JsonObject = {},
  inputSnapshot: JsonObject = { prompt: 'Write a durable answer.' },
): GenerationRun =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-${id + 1}`,
      workflowId: 'workflow-1',
      nodeId: 'text-node-1',
      mediaKind: 'text',
      inputSnapshot,
      configurationSnapshot: {
        providerId: 'provider-1',
        model: 'model-1',
        temperature: 0.65,
        maxTokens: 512,
        ...configurationSnapshot,
      },
      submittedBy: 'user',
      expectedNodeRevision: 4,
    },
    2,
    { clock, ids },
  )

const contextFor = (run: GenerationRun) => ({ run, clock, ids, cancellation })
const nativeProtocols = [
  ['minimax.anthropic', 'anthropic-messages', 'anthropic_messages'],
  ['bailian.anthropic', 'anthropic-messages', 'anthropic_messages'],
  ['google.gemini-text', 'gemini-generate-content', 'gemini_generate_content'],
  ['bailian.dashscope', 'dashscope-generation', 'dashscope_generation'],
  // Older frozen scopes used the application parameter protocol. The adapter
  // still determines these native wire paths without relabeling them as Chat.
  ['minimax.anthropic', 'chat-completions', 'anthropic_messages'],
  ['google.gemini-text', 'chat-completions', 'gemini_generate_content'],
  ['bailian.dashscope', 'chat-completions', 'dashscope_generation'],
] as const
const nativeConfiguration = (adapterId: string, protocol: string): JsonObject => ({
  modelConfigId: 'native-config', providerProfileId: 'provider-1', providerConnectionId: 'native-connection',
  adapterId, contractVersion: 1, upstreamModel: 'model-1',
  executionScope: { version: 1, protocol, tokenParameter: 'max_tokens', endpointRevision: 'a'.repeat(64), accountRevision: 'b'.repeat(64), evidenceScope: 'c'.repeat(64) },
})

describe('TextGenerationExecutor', () => {
  it.each(nativeProtocols)('retains the actual %s protocol from scope %s when native input preparation expires', async (adapter, scopeProtocol, protocol) => {
    const generate = vi.fn(async () => ({ text: 'unused', model: 'model-1', warnings: [] }))
    const hash = 'd'.repeat(64)
    const run = textRun(nativeConfiguration(adapter, scopeProtocol), { prompt: 'fixture', attachments: [{ kind: 'markdown', inputId: hash, contentHash: hash, contentIdentity: 'sha256:' + hash, name: 'context.md', sizeBytes: 1, characterCount: 1 }] })
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, undefined, { resolve: async (_attachment, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    }) }, undefined, { preparationMs: 10 })
    await expect(executor.prepare(contextFor(run))).rejects.toMatchObject({ textRunError: { code: 'text_preparation_timeout', textDiagnostic: { stage: 'preparation', protocol, terminal: false } } })
    expect(generate).not.toHaveBeenCalled()
  })

  it.each(nativeProtocols)('retains the actual %s protocol from scope %s when completed output cannot be checkpointed', async (adapter, scopeProtocol, protocol) => {
    const generate = vi.fn(async () => ({ text: 'complete answer', model: 'model-1', warnings: [] }))
    const run = textRun(nativeConfiguration(adapter, scopeProtocol))
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, undefined, undefined, {
      get: async () => undefined, put: async () => { throw new Error('private storage failure') },
    })
    const prepared = await executor.prepare(contextFor(run))
    expect(await executor.submit(prepared, contextFor(run))).toMatchObject({ disposition: 'failed', error: { code: 'text_output_save_failed', recoveryAvailable: true, textDiagnostic: { stage: 'persist', protocol, terminal: true, terminalKind: 'completed' } } })
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it.each(nativeProtocols)('retains the actual %s protocol from scope %s when completed output materialization fails', async (adapter, scopeProtocol, protocol) => {
    const generate = vi.fn(async () => ({ text: 'complete answer', model: 'model-1', warnings: [] }))
    const run = textRun(nativeConfiguration(adapter, scopeProtocol))
    const materializer = new TextMaterializer()
    vi.spyOn(materializer, 'materialize').mockRejectedValue(new Error('private local storage failure'))
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, materializer)
    const result = await executor.submit(await executor.prepare(contextFor(run)), contextFor(run))
    expect(result.disposition).toBe('completed')
    await expect(executor.materialize(run, contextFor(run))).rejects.toMatchObject({ textDiagnostic: { stage: 'persist', protocol, terminal: true, terminalKind: 'completed' } })
    expect(await executor.hasLocalOutput(run)).toBe(true)
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['native_text_provider_error', 'failed'], ['native_text_incomplete', 'incomplete'],
    ['native_text_output_unsupported', 'unsupported'], ['native_text_no_visible_content', 'refused'],
  ])('retains a closed native terminal failure %s without copying the provider body', async (code, terminalKind) => {
    const run = textRun()
    const executor = new TextGenerationExecutor({ generate: async () => { throw Object.assign(new Error('private provider body'), {
      code, textExecutionOutcome: 'failed', textDiagnostic: { protocol: 'anthropic_messages', stage: 'protocol', terminal: true, terminalKind, sawResponse: true, httpStatus: 200, rawBody: 'private body', authorization: 'private key' },
    }) } })
    const prepared = await executor.prepare(contextFor(run))
    const result = await executor.submit(prepared, contextFor(run))
    expect(result).toMatchObject({ disposition: 'failed', error: { providerCode: code, textDiagnostic: { protocol: 'anthropic_messages', stage: 'protocol', terminal: true, terminalKind, httpStatus: 200 } } })
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it.each(['anthropic_messages', 'gemini_generate_content', 'dashscope_generation'])('keeps native %s invalid payload and 503 outcome uncertain with safe diagnostic facts', async protocol => {
    for (const [code, status] of [['native_text_payload_invalid', 200], ['http', 503]] as const) {
      const run = textRun()
      const generate = vi.fn(async () => { throw Object.assign(new Error('private response'), { code, status,
        textDiagnostic: { protocol, stage: 'protocol', terminal: false, sawResponse: true, httpStatus: status, receivedBytes: 32, rawBody: 'private body' },
      }) })
      const executor = new TextGenerationExecutor({ generate })
      const result = await executor.submit(await executor.prepare(contextFor(run)), contextFor(run))
      expect(result).toMatchObject({ disposition: 'submission_unknown', error: { code: 'text_submission_unknown', textDiagnostic: { protocol, stage: 'protocol', terminal: false, httpStatus: status, receivedBytes: 32 } } })
      expect(JSON.stringify(result)).not.toContain('private')
      expect(generate).toHaveBeenCalledTimes(1)
    }
  })

  it.each([null, 'private rejected value', { code: 'private-code', detail: 'private body' }])('keeps a non-Error provider rejection unknown and safe', async rejected => {
    const run = textRun()
    const executor = new TextGenerationExecutor({ generate: async () => { throw rejected } })
    const result = await executor.submit(await executor.prepare(contextFor(run)), contextFor(run))
    expect(result).toMatchObject({ disposition: 'submission_unknown', error: { code: 'text_submission_unknown' } })
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it.each([
    { code: 'http', stage: 'http_response', httpStatus: 503 },
    { code: 'responses_stream_unknown_event', stage: 'stream_parse', httpStatus: 200, eventType: 'unknown_event' },
    { code: 'responses_stream_incomplete', stage: 'stream_terminal', httpStatus: 200, eventType: 'response.output_text.delta' },
  ])('preserves the $stage provider code and bounded event diagnostic in the durable error', async ({ code, ...diagnostic }) => {
    const run = textRun()
    const generate = vi.fn(async () => { throw Object.assign(new Error('private provider payload'), {
      code, textExecutionOutcome: 'unknown', textDiagnostic: { protocol: 'responses', ...diagnostic, rawBody: 'private body' },
    }) })
    const executor = new TextGenerationExecutor({ generate })
    const result = await executor.submit(await executor.prepare(contextFor(run)), contextFor(run))
    expect(result).toMatchObject({ disposition: 'submission_unknown', error: { providerCode: code, textDiagnostic: { protocol: 'responses', ...diagnostic } } })
    expect(JSON.stringify(result)).not.toContain('private')
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('bounds input preparation independently and aborts the resolver before any provider request', async () => {
    const generate = vi.fn(async () => ({ text: 'unused', model: 'model-1', warnings: [] }))
    let preparationAborted = false
    const hash = 'a'.repeat(64)
    const run = textRun({ executionScope: { protocol: 'responses' } }, { prompt: 'fixture', attachments: [{ kind: 'markdown', inputId: hash, contentHash: hash, contentIdentity: 'sha256:' + hash, name: 'context.md', sizeBytes: 1, characterCount: 1 }] })
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, undefined, { resolve: async (_attachment, signal) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => { preparationAborted = true; reject(signal.reason) }, { once: true })
    }) }, undefined, { preparationMs: 10 })
    await expect(executor.prepare(contextFor(run))).rejects.toMatchObject({ code: 'text_preparation_timeout', textRunError: { textDiagnostic: { stage: 'preparation', protocol: 'responses', terminal: false } } })
    expect(preparationAborted).toBe(true)
    expect(generate).not.toHaveBeenCalled()
  })

  it('bounds checkpoint persistence after a completed provider result and exposes only local recovery', async () => {
    const generate = vi.fn(async () => ({ text: 'complete answer', model: 'model-1', warnings: [] }))
    const run = textRun({ executionScope: { protocol: 'responses' } })
    let saveAborted = false
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, undefined, undefined, {
      get: async () => undefined,
      put: async (_run, _output, signal) => new Promise((_resolve, reject) => signal.signal?.addEventListener('abort', () => { saveAborted = true; reject(signal.signal?.reason) }, { once: true })),
    }, { persistMs: 10 })
    const prepared = await executor.prepare(contextFor(run))
    await expect(executor.submit(prepared, contextFor(run))).resolves.toMatchObject({ disposition: 'failed', error: { code: 'text_output_save_failed', recoveryAvailable: true, textDiagnostic: { stage: 'persist', terminal: true, terminalKind: 'completed' } } })
    expect(saveAborted).toBe(true)
    expect(await executor.hasLocalOutput(run)).toBe(true)
    expect(await executor.recoverLocalOutput(run, contextFor(run))).toMatchObject({ status: 'provider_succeeded', output: { text: 'complete answer' } })
    expect(generate).toHaveBeenCalledTimes(1)
  })
  it.each(['responses_private_key', 'text_protocol_private_key'])(
    'rejects an arbitrary %s code instead of saving a prefixed upstream secret',
    async (code) => {
      const run = textRun()
      const executor = new TextGenerationExecutor({
        generate: async () => {
          throw Object.assign(new Error('private response'), { code })
        },
      })
      const prepared = await executor.prepare(contextFor(run))
      const result = await executor.submit(prepared, contextFor(run))
      expect(result).toMatchObject({ disposition: 'failed', error: { retryable: false } })
      expect(JSON.stringify(result)).not.toContain('private')
    },
  )
  it('keeps upstream messages, arbitrary codes and unsafe request identifiers out of durable errors', async () => {
    const run = textRun()
    const executor = new TextGenerationExecutor({
      generate: async () => {
        throw Object.assign(new Error('private prompt and credential'), {
          code: 'secret-key-as-code',
          requestId: 'https://private.example/?key=credential',
          status: 503,
        })
      },
    })
    const prepared = await executor.prepare(contextFor(run))
    const result = await executor.submit(prepared, contextFor(run))
    expect(result).toMatchObject({ disposition: 'failed', error: { retryable: true } })
    expect(JSON.stringify(result)).not.toContain('private')
    expect(JSON.stringify(result)).not.toContain('credential')
    expect(JSON.stringify(result)).not.toContain('secret-key-as-code')
  })
  it('rejects snapshots that exceed Text attachment and total-context limits before provider preparation', async () => {
    const attachment = (ordinal: number) => {
      const inputId = ordinal.toString(16).padStart(64, '0')
      return {
        kind: 'image',
        inputId,
        contentHash: inputId,
        contentIdentity: `sha256:${inputId}`,
        mimeType: 'image/png',
        width: 1,
        height: 1,
        sizeBytes: 1,
      }
    }
    const markdown = (ordinal: number, characterCount: number) => {
      const inputId = ordinal.toString(16).padStart(64, '0')
      return {
        kind: 'markdown',
        inputId,
        contentHash: inputId,
        contentIdentity: `sha256:${inputId}`,
        name: `context-${ordinal}.md`,
        sizeBytes: 1,
        characterCount,
      }
    }
    const executor = new TextGenerationExecutor({
      generate: async () => ({ text: 'unused', model: 'unused', warnings: [] }),
    })

    await expect(
      executor.prepare(
        contextFor(
          textRun(
            {},
            { prompt: 'context', attachments: Array.from({ length: 17 }, (_value, index) => attachment(index + 1)) },
          ),
        ),
      ),
    ).rejects.toThrow('Text attachments must contain at most 16 entries.')
    await expect(
      executor.prepare(
        contextFor(
          textRun(
            {},
            { prompt: 'context', attachments: Array.from({ length: 5 }, (_value, index) => markdown(index + 1, 1)) },
          ),
        ),
      ),
    ).rejects.toThrow('Text Markdown attachments exceed the allowed context limits.')
    await expect(
      executor.prepare(contextFor(textRun({}, { prompt: 'context', attachments: [markdown(30, 1_000_000)] }))),
    ).rejects.toThrow('Text input exceeds 1000000 characters.')
  })

  it('compiles the effective configuration and materializes one immutable text artifact', async () => {
    const run = textRun()
    const gateway: TextProviderGateway = {
      generate: vi.fn(async (request) => ({
        text: 'The durable result.',
        model: request.model,
        requestId: 'request-safe-1',
        warnings: [],
        usage: { inputTokens: 5, outputTokens: 4 },
      })),
    }
    const executor = new TextGenerationExecutor(gateway)

    const prepared = await executor.prepare(contextFor(run))
    expect(prepared.request).toMatchObject({
      runId: run.id,
      providerId: 'provider-1',
      model: 'model-1',
      temperature: 0.65,
      maxTokens: 512,
      effectiveConfiguration: {
        providerId: 'provider-1',
        model: 'model-1',
        temperature: 0.65,
        maxTokens: 512,
      },
    })

    const submitted = await executor.submit(prepared, contextFor(run))
    expect(submitted.disposition).toBe('completed')
    expect(submitted.output).toBeDefined()
    const artifacts = await executor.materialize(run, {
      ...contextFor(run),
      output: submitted.output as JsonObject,
    })

    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]).toMatchObject({
      runId: run.id,
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      mediaKind: 'text',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      locator: { kind: 'inline_text', text: 'The durable result.' },
      metadata: {
        storage: 'inline',
        mimeType: 'text/plain',
        charCount: 19,
        model: 'model-1',
        requestId: 'request-safe-1',
        usage: { inputTokens: 5, outputTokens: 4 },
      },
    })
    expect(artifacts[0]?.contentIdentity).toMatch(/^sha256:[\da-f]{64}$/u)
  })

  it('routes oversized output into the durable content store', async () => {
    const putText = vi.fn(async () => ({
      blobId: 'blob-1',
      controlledUrl: 'hoodmagic-text://blob-1',
    }))
    const run = textRun()
    const materializer = new TextMaterializer({
      inlineCharacterLimit: 4,
      contentStore: { putText },
      mimeType: 'text/markdown',
    })
    const executor = new TextGenerationExecutor(
      {
        generate: async () => ({ text: 'long text', model: 'model-1', warnings: [] }),
      },
      undefined,
      undefined,
      materializer,
    )
    const prepared = await executor.prepare(contextFor(run))
    const submitted = await executor.submit(prepared, contextFor(run))
    expect(submitted.output).toBeDefined()
    const artifacts = await executor.materialize(run, {
      ...contextFor(run),
      output: submitted.output as JsonObject,
    })

    expect(putText).toHaveBeenCalledWith({
      runId: run.id,
      sha256: expect.stringMatching(/^[\da-f]{64}$/u),
      text: 'long text',
    })
    expect(artifacts[0]).toMatchObject({
      locator: { kind: 'controlled_local', url: 'hoodmagic-text://blob-1' },
      metadata: { storage: 'blob', blobId: 'blob-1', mimeType: 'text/markdown' },
    })
  })

  it('distinguishes an active cancellation from an unknown completed request', async () => {
    const run = textRun()
    let observedSignal: AbortSignal | undefined
    const executor = new TextGenerationExecutor({
      generate: (_request, signal) =>
        new Promise((_resolve, reject) => {
          observedSignal = signal
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    })
    const prepared = await executor.prepare(contextFor(run))
    const submitting = executor.submit(prepared, contextFor(run))

    await vi.waitFor(() => expect(observedSignal).toBeDefined())
    await expect(executor.cancel(run, contextFor(run))).resolves.toEqual({ disposition: 'cancelled' })
    expect(observedSignal?.aborted).toBe(true)
    await expect(submitting).resolves.toEqual({
      disposition: 'cancelled',
      cancellationReason: 'user',
    })
    await expect(executor.cancel({ ...run, status: 'succeeded' }, contextFor(run))).resolves.toEqual({
      disposition: 'unknown',
    })
  })

  it('distinguishes known provider rejection and timeout outcomes', async () => {
    const run = textRun()
    const rejected = new TextGenerationExecutor({
      generate: async () => {
        throw Object.assign(new Error('Provider rejected the request.'), { code: 'http', status: 400 })
      },
    })
    const rejectedRequest = await rejected.prepare(contextFor(run))
    await expect(rejected.submit(rejectedRequest, contextFor(run))).resolves.toEqual({
      disposition: 'failed',
      error: {
        code: 'provider_http_400',
        message: 'Text request was rejected. Check the selected model contract and supported parameters.',
        retryable: false,
        providerCode: 'http',
      },
    })

    const timedOut = new TextGenerationExecutor({
      generate: async () => {
        throw Object.assign(new Error('Timed out.'), { code: 'timeout' })
      },
    })
    const timedOutRequest = await timedOut.prepare(contextFor(run))
    await expect(timedOut.submit(timedOutRequest, contextFor(run))).resolves.toMatchObject({
      disposition: 'submission_unknown',
      error: { code: 'text_submission_unknown', providerCode: 'timeout', retryable: false },
    })
  })

  it('rejects invalid effective temperature and never accepts credentials in snapshots', async () => {
    const invalidTemperature = textRun({ temperature: 3 })
    const executor = new TextGenerationExecutor({
      generate: async () => ({ text: 'unused', model: 'unused', warnings: [] }),
    })
    await expect(executor.prepare(contextFor(invalidTemperature))).rejects.toThrow(
      'configurationSnapshot.temperature must be between 0 and 2',
    )

    expect(() =>
      textRun({
        apiKey: 'must-never-be-durable',
      }),
    ).toThrow('Snapshot field $.apiKey is forbidden')
  })
})
