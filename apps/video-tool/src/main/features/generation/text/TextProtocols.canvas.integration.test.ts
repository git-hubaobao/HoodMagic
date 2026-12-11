import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { createPrimaryWorkflow, type ProviderStreamingHttpClient, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createMainProviderGenerationAdapterRegistry } from '../../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../../bootstrap/MainWorkflowTextGenerationRuntime'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../../../media/mediaConfigurationV5Contracts'
import { builtInAdapterDefinitions } from '../../../media/registry/builtInProviderDefinitions'
import { ProviderProtocolAvailabilityMatrix } from '../../../media/runtime/ProviderProtocolAvailabilityMatrix'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { resolveGenerationCatalogCapability } from '../GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { resolveTextExecutionBinding } from './TextExecutionBinding'
import { TextExecutionEvidenceStore } from './TextExecutionEvidenceStore'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import { TextGenerationRuntime } from './TextGenerationRuntime'
import type { TextRuntimeAdapterId } from './TextRequestMapper'
import { jsonOnlyHttpClient, listenTextProvider } from './testSupport/LocalTextProvider'

const modelId = 'Fixture/Future-Text-2026'
const cleanupFixture = async (directory: string, temporaryRoot: string): Promise<void> => {
  const target = resolve(directory)
  if (!target.startsWith(`${resolve(temporaryRoot)}${sep}`)) {
    throw new Error('Refusing fixture cleanup outside its root.')
  }
  await rm(target, { recursive: true, force: true })
}
const fixture = (adapterId: TextRuntimeAdapterId, maxTokens = 97, capOrigin?: 'model' | 'connection') => {
  const runtimeBinding = {
    modelConfigId: 'text-config',
    providerProfileId: 'text-profile',
    providerConnectionId: 'text-connection',
    adapterId,
    contractVersion: 1 as const,
    upstreamModel: modelId,
  }
  const capabilityValues = {
    textToText: true,
    tokenParameter:
      adapterId === 'openai.chat-completions' ? ('max_completion_tokens' as const) : ('max_tokens' as const),
    supportsTemperature: false,
    supportsImageInput: false,
    ...(capOrigin === 'model' ? { maxOutputTokens: 1500 } : {}),
    ...(capOrigin === 'connection' ? { connectionMaxOutputTokens: 1500 } : {}),
  }
  const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5,
    providerProfiles: [
      { id: 'text-profile', providerDefinitionId: 'openai-compatible', name: 'Fixture', enabled: true },
    ],
    providerConnections: [
      {
        id: 'text-connection',
        providerProfileId: 'text-profile',
        slotId: 'text-generation',
        enabled: true,
        endpoint: { status: 'configured' },
        credential: { complete: true, usable: true, fields: [] },
        configurationStatus: { state: 'complete' },
      },
    ],
    mediaModelConfigs: [
      {
        id: 'text-config',
        providerConnectionId: 'text-connection',
        mediaKind: 'text',
        label: 'Fixture text',
        upstreamModel: modelId,
        adapterId,
        contractVersion: 1,
        capabilitySchemaId: `capability.${adapterId}.v1`,
        capabilityValues,
        enabled: true,
        buildStatus: { state: 'supported' },
        configurationStatus: { state: 'complete' },
        runtimeReadiness: { state: 'ready' },
        connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' },
        surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
      },
    ],
    retiredModelBindings: [],
    defaults: { defaultTextModelId: 'text-config' },
  }
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('text-protocol-fixture', '2026-10-14T00:00:00.000Z'),
    revision: 1,
    nodes: [
      {
        id: 'text-node',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Text fixture',
          prompt: 'Write a fixture title.',
          generationPrompt: 'Write a fixture title.',
          modelConfigId: 'text-config',
          providerId: 'text-profile',
          model: modelId,
          maxTokens,
          temperature: 0.3,
          documentText: 'Existing document remains on failure.',
        },
      },
    ],
    edges: [],
  }
  return { runtimeBinding, capabilityValues, catalog, workflow }
}

describe('Canvas actual text entry with controlled protocol transport', () => {
  it.each([
    ['responses-json', 'responses', 'openai.chat-completions', false, 'success', 97, undefined],
    ['responses-sse', 'responses', 'openai.chat-completions', true, 'success', 97, undefined],
    ['chat-json', 'chat-completions', 'openai.chat-completions', false, 'success', 97, undefined],
    ['chat-openai-sse', 'chat-completions', 'openai.chat-completions', true, 'success', 97, undefined],
    ['chat-minimax-sse', 'chat-completions', 'minimax.chat-completions', true, 'success', 97, undefined],
    ['responses-partial', 'responses', 'openai.chat-completions', true, 'partial', 97, undefined],
    ['responses-failed', 'responses', 'openai.chat-completions', true, 'failed', 97, undefined],
    ['responses-timeout', 'responses', 'openai.chat-completions', true, 'timeout', 97, undefined],
    ['responses-connection-cap', 'responses', 'openai.chat-completions', false, 'success', 4096, 'connection'],
    ['chat-model-cap', 'chat-completions', 'openai.chat-completions', false, 'success', 4096, 'model'],
    ['responses-small-explicit', 'responses', 'openai.chat-completions', false, 'success', 1024, 'connection'],
  ] as const)(
    'runs %s through real Canvas preflight, runtime, HTTP and persistent artifacts',
    async (_name, protocol, adapterId, streaming, outcome, savedMaxTokens = 97, capOrigin) => {
      const expectedTokens = Math.min(savedMaxTokens, capOrigin ? 1500 : 32768)
      const { workflow, catalog, runtimeBinding: identityBinding, capabilityValues } = fixture(adapterId, savedMaxTokens, capOrigin)
      const submissions: { path: string | undefined; body: Record<string, unknown> }[] = []
      const local = await listenTextProvider((incoming, response, body) => {
        submissions.push({ path: incoming.url, body: JSON.parse(body) as Record<string, unknown> })
        response.writeHead(200, {
          'content-type': streaming ? 'text/event-stream' : 'application/json',
          'x-request-id': 'fixture-request-1',
        })
        if (outcome !== 'success') {
          response.write('data: {"type":"response.output_text.delta","delta":"private partial output"}\n\n')
          if (outcome === 'timeout') return
          response.end(outcome === 'failed' ? 'data: {"type":"error","message":"private fixture error"}\n\n' : '')
          return
        }
        const output = 'Canvas fixture title'
        if (protocol === 'responses') {
          const payload = {
            model: modelId,
            status: 'completed',
            output: [
              { type: 'reasoning', summary: [{ text: 'private reasoning' }] },
              {
                type: 'message',
                status: 'completed',
                role: 'assistant',
                content: [{ type: 'output_text', text: output }],
              },
            ],
            usage: { input_tokens: 4, output_tokens: 5, total_tokens: 9 },
          }
          response.end(
            streaming
              ? `data: ${JSON.stringify({ type: 'response.output_text.delta', output_index: 1, content_index: 0, delta: output })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: payload })}\n\n`
              : JSON.stringify(payload),
          )
        } else {
          response.end(
            streaming
              ? `data: ${JSON.stringify({ model: modelId, choices: [{ index: 0, delta: { content: output, reasoning_content: 'private reasoning' } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 } })}\n\ndata: [DONE]\n\n`
              : JSON.stringify({
                  model: modelId,
                  choices: [{ message: { content: output } }],
                  usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
                }),
          )
        }
      })
      const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp', 'text-protocol-fixtures')
      await mkdir(temporaryRoot, { recursive: true })
      const directory = await mkdtemp(join(temporaryRoot, 'canvas-'))
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        getWorkflow: async () => workflow,
        getRuntimeCatalog: async () => catalog,
        reconcileDelayMs: 0,
      })
      const runtimes = createMainProviderGenerationAdapterRegistry()
      const mainBinding: MainOnlyResolvedProviderRuntimeBinding = {
        ...identityBinding,
        providerDefinitionId: 'openai-compatible',
        mediaKind: 'text',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: local.baseUrl, textProtocol: protocol, chatTokenParameter: 'max_tokens', ...(capOrigin === 'connection' ? { textOutputTokenLimit: '1500' } : {}) },
        credentialBindingId: 'fixture-version-1',
        credentials: { apiKey: 'fixture-only-key' },
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues,
      }
      const runtimeBinding = resolveTextExecutionBinding(mainBinding).snapshot
      const client = new FetchProviderHttpClient({
        compatibleContentTypes: { json: ['text/event-stream'], binary: ['application/json'] },
      })
      const budget = outcome === 'timeout' ? 350 : 2_000
      const timeouts = { responseHeadersMs: budget, firstEventMs: budget, streamIdleMs: budget, totalMs: budget }
      const streamingClient: ProviderStreamingHttpClient = {
        request: (request) => client.request({ ...request, timeoutMs: budget, timeouts }),
        stream: (request, sink) => client.stream({ ...request, timeoutMs: budget, timeouts }, sink),
      }
      const commitGeneratedDocumentText = vi.fn(async () => undefined)
      const core = {
        getVideoToolDataDir: () => directory,
        getTextProviderHttpClient: () => (streaming ? streamingClient : jsonOnlyHttpClient()),
        getProviderGenerationAdapterRegistry: () => runtimes,
        getMediaConfigurationV5Service: () => ({
          resolveRuntimeBinding: async () => mainBinding,
          listRuntimeCatalog: async () => catalog,
        }),
        getCanvasExecutionWorkflow: async () => workflow,
        getWorkflowWithModelConfigMigration: async () => workflow,
      } as unknown as Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['core']
      const runtime = createMainWorkflowTextGenerationRuntime({
        core,
        getGenerationRuntimeHost: () => host,
        getWorkflowRepository: () =>
          ({ commitGeneratedTextDocument: commitGeneratedDocumentText }) as unknown as ReturnType<
            Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['getWorkflowRepository']
          >,
      })
      const matrix = new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes)
      const service = new CanvasGenerationApplicationService({
        preflight: new CanvasGenerationPreflightService({
          getWorkflow: async () => workflow,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
          resolveCatalogCapability: async (node) => resolveGenerationCatalogCapability(node, catalog),
        }),
        generationHost: {
          startCanvas: async () => {
            throw new Error('Text must dispatch through its dedicated Canvas runtime.')
          },
        },
        textRuntime: runtime,
      })
      let reopened: GenerationRuntimeHost | undefined
      try {
        expect(matrix.supportsProtocol(adapterId, 1, protocol)).toBe(true)
        expect(matrix.require(adapterId, 1).surfaces.chat).toEqual({ state: 'not_applicable' })
        const identity = {
          commandId: 'canvas-text-protocol',
          workflowId: workflow.id,
          nodeId: 'text-node',
          expectedWorkflowRevision: workflow.revision,
        }
        const run = await service.start(identity)
        expect(run.configurationSnapshot.maxTokens).toBe(expectedTokens)
        expect(run.graphSnapshot?.configuration).toHaveProperty('maxTokens', expectedTokens)
        expect(run.configurationSnapshot).not.toHaveProperty('temperature')
        expect(run.graphSnapshot?.configuration).not.toHaveProperty('temperature')
        expect(workflow.nodes.find(node => node.id === 'text-node')?.data).toHaveProperty('temperature', 0.3)
        expect(workflow.nodes.find(node => node.id === 'text-node')?.data).toHaveProperty('maxTokens', savedMaxTokens)
        await runtime.waitForIdle()
        expect(await service.start(identity)).toEqual(run)
        const view = await runtime.getNodeView(workflow.id, 'text-node')
        const evidenceStore = new TextExecutionEvidenceStore(directory)
        const scope = runtimeBinding.executionScope
        if (!scope) throw new Error('Canvas fixture must freeze its execution scope.')
        expect(await evidenceStore.project(scope)).toMatchObject({
          protocol,
          verification: outcome === 'success' ? 'succeeded' : outcome === 'failed' ? 'failed' : 'unknown',
        })
        const otherBinding = resolveTextExecutionBinding({ ...mainBinding, providerConnectionId: 'other-connection' })
        expect(await evidenceStore.project(otherBinding.executionScope)).toMatchObject({ verification: 'unverified' })
        const changedBinding = resolveTextExecutionBinding({ ...mainBinding, credentialBindingId: 'fixture-version-2' })
        expect(await evidenceStore.project(changedBinding.executionScope)).toMatchObject({ verification: 'unverified' })
        expect(await new TextExecutionEvidenceStore(directory).project(scope)).toEqual(
          await evidenceStore.project(scope),
        )
        if (outcome !== 'success') {
          expect(view.runs).toContainEqual(
            expect.objectContaining({
              id: run.id,
              status: outcome === 'failed' ? 'failed' : 'submission_unknown',
              configurationSnapshot: expect.objectContaining(runtimeBinding),
            }),
          )
          if (outcome === 'failed') {
            expect(view.runs[0]?.error).toMatchObject({
              providerCode: 'responses_stream_provider_error',
              retryable: false,
            })
          }
          expect(view.activeText).toBe('Existing document remains on failure.')
          expect(view.artifacts).toHaveLength(0)
          expect(commitGeneratedDocumentText).not.toHaveBeenCalled()
          expect(submissions).toHaveLength(1)
          const saved = await readFile(
            join(directory, 'generation-v2', `${encodeURIComponent(workflow.id)}.json`),
            'utf8',
          )
          expect(saved).not.toContain('private partial')
          expect(saved).not.toContain('private fixture')
          expect(saved).not.toContain('fixture-only-key')
          await host.dispose()
          reopened = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
          reopened.registerExecutor(
            new TextGenerationExecutor({
              generate: async () => {
                throw new Error('Failure/unknown recovery must not resubmit.')
              },
            }),
          )
          await reopened.recoverOnStartup()
          const restored = new TextGenerationRuntime({ host: reopened, getWorkflow: async () => workflow })
          const restoredView = await restored.getNodeView(workflow.id, 'text-node')
          expect(restoredView.artifacts).toHaveLength(0)
          expect(restoredView.activeText).toBe('Existing document remains on failure.')
          expect(restoredView.runs).toContainEqual(
            expect.objectContaining({
              id: run.id,
              status: outcome === 'failed' ? 'failed' : 'submission_unknown',
            }),
          )
          expect(submissions).toHaveLength(1)
          return
        }
        expect(view.runs).toContainEqual(
          expect.objectContaining({
            id: run.id,
            status: 'succeeded',
            configurationSnapshot: expect.objectContaining(runtimeBinding),
          }),
        )
        expect(view.activeText).toBe('Canvas fixture title')
        expect(view.artifacts).toHaveLength(1)
        expect(view.artifacts[0]?.metadata).toMatchObject({
          model: modelId,
          requestId: 'fixture-request-1',
          effectiveConfiguration: {
            executionScope: runtimeBinding.executionScope,
            tokenParameter: protocol === 'responses' ? 'max_output_tokens' : 'max_tokens',
            maxTokens: expectedTokens,
            temperatureApplied: false,
          },
          usageCompleteness: 'complete',
        })
        expect(commitGeneratedDocumentText).toHaveBeenCalledOnce()
        expect(submissions).toHaveLength(1)
        expect(submissions[0]?.path).toBe(`/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`)
        expect(submissions[0]?.body.model).toBe(modelId)
        if (streaming) {
          expect(submissions[0]?.body).toHaveProperty('stream', true)
        } else {
          expect(submissions[0]?.body).not.toHaveProperty('stream')
        }
        expect(submissions[0]?.body).not.toHaveProperty('temperature')
        expect(submissions[0]?.body).not.toHaveProperty('max_completion_tokens')
        if (protocol === 'responses') {
          expect(submissions[0]?.body).toMatchObject({ max_output_tokens: expectedTokens, store: false })
          expect(submissions[0]?.body).not.toHaveProperty('max_tokens')
        } else {
          expect(submissions[0]?.body).toMatchObject({ max_tokens: expectedTokens })
          expect(submissions[0]?.body).not.toHaveProperty('max_output_tokens')
        }
        const saved = await readFile(
          join(directory, 'generation-v2', `${encodeURIComponent(workflow.id)}.json`),
          'utf8',
        )
        expect(saved).not.toContain('fixture-only-key')
        expect(saved).not.toContain('fixture-version-1')
        expect(saved).not.toContain(local.baseUrl)
        expect(saved).not.toContain('private reasoning')
        await host.dispose()
        reopened = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: async () => workflow })
        reopened.registerExecutor(
          new TextGenerationExecutor({
            generate: async () => {
              throw new Error('Reading/recovering persisted outputs must never resubmit.')
            },
          }),
        )
        await reopened.recoverOnStartup()
        const restored = new TextGenerationRuntime({ host: reopened, getWorkflow: async () => workflow })
        expect((await restored.getNodeView(workflow.id, 'text-node')).activeText).toBe('Canvas fixture title')
        expect(submissions).toHaveLength(1)
      } finally {
        await reopened?.dispose()
        await host.dispose()
        await local.close()
        await cleanupFixture(directory, temporaryRoot)
      }
    },
  )
})
