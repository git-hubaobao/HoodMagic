import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createMainProviderGenerationAdapterRegistry } from '../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../bootstrap/MainWorkflowTextGenerationRuntime'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { jsonOnlyHttpClient, listenTextProvider } from '../../features/generation/text/testSupport/LocalTextProvider'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../../media/mediaConfigurationV5Contracts'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import {
  StoryboardCellInvocationFactory,
  type StoryboardInvocationDependencies,
} from './StoryboardCellInvocationFactory'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'

describe('Storyboard actual text adapter transport', () => {
  it.each(
    (['responses', 'chat-completions'] as const).flatMap((protocol) =>
      (['row', 'book'] as const).map((contextScope) => ({ protocol, contextScope, capOrigin: undefined as 'model' | 'connection' | undefined })),
    ).concat([
      { protocol: 'responses', contextScope: 'row', capOrigin: 'connection' },
      { protocol: 'chat-completions', contextScope: 'book', capOrigin: 'model' },
    ]),
  )(
    'serializes $protocol from adopted $contextScope context with $capOrigin ceiling through the real Main executor',
    async ({ protocol, contextScope, capOrigin }) => {
      const savedMaxTokens = capOrigin ? 4096 : 97, expectedTokens = capOrigin ? 1500 : 97
      const submissions: { path: string | undefined; body: Record<string, unknown> }[] = []
      const modelId = 'Fixture/Future-Text-2026'
      const local = await listenTextProvider((incoming, response, body) => {
        submissions.push({ path: incoming.url, body: JSON.parse(body) })
        response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'storyboard-fixture' })
        response.end(
          JSON.stringify(
            protocol === 'responses'
              ? {
                  model: modelId,
                  status: 'completed',
                  output: [
                    {
                      type: 'message',
                      status: 'completed',
                      role: 'assistant',
                      content: [{ type: 'output_text', text: 'generated storyboard text' }],
                    },
                  ],
                  usage: { input_tokens: 4, output_tokens: 5, total_tokens: 9 },
                }
              : {
                  model: modelId,
                  choices: [{ message: { content: 'generated storyboard text' } }],
                  usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
                },
          ),
        )
      })
      const root = join(process.cwd(), 'tmp', 'main-tests')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'storyboard-text-transport-'))
      const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      const identity = {
        modelConfigId: 'text-config',
        providerProfileId: 'text-profile',
        providerConnectionId: 'text-connection',
        adapterId: 'openai.chat-completions' as const,
        contractVersion: 1 as const,
        upstreamModel: modelId,
      }
      const capabilityValues = {
        textToText: true,
        tokenParameter: 'max_completion_tokens' as const,
        supportsTemperature: false,
        supportsImageInput: false,
        ...(capOrigin === 'model' ? { maxOutputTokens: 1500 } : {}),
        ...(capOrigin === 'connection' ? { connectionMaxOutputTokens: 1500 } : {}),
      }
      const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
        version: 5,
        providerProfiles: [
          { id: 'text-profile', providerDefinitionId: 'openai-compatible', name: 'Isolated', enabled: true },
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
            label: 'Isolated',
            upstreamModel: modelId,
            adapterId: 'openai.chat-completions',
            contractVersion: 1,
            capabilitySchemaId: 'capability.openai.chat-completions.v1',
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
      const binding: MainOnlyResolvedProviderRuntimeBinding = {
        ...identity,
        providerDefinitionId: 'openai-compatible',
        mediaKind: 'text',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: local.baseUrl, textProtocol: protocol, chatTokenParameter: 'max_tokens', ...(capOrigin === 'connection' ? { textOutputTokenLimit: '1500' } : {}) },
        credentialBindingId: 'isolated-version',
        credentials: { apiKey: 'test-story-key' },
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues,
      }
      const noCanvas = async (): Promise<never> => {
        throw Error('Storyboard must not invent a Canvas')
      }
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        store,
        getWorkflow: noCanvas,
        getRuntimeCatalog: async () => catalog,
        reconcileDelayMs: 0,
      })
      let service: StoryboardCellGenerationService | undefined
      try {
        host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store))
        const core = {
          getVideoToolDataDir: () => directory,
          getTextProviderHttpClient: () => jsonOnlyHttpClient(),
          getProviderGenerationAdapterRegistry: () => createMainProviderGenerationAdapterRegistry(),
          getMediaConfigurationV5Service: () => ({
            resolveRuntimeBinding: async () => binding,
            listRuntimeCatalog: async () => catalog,
          }),
          getCanvasExecutionWorkflow: noCanvas,
          getWorkflowWithModelConfigMigration: noCanvas,
        } as unknown as Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['core']
        const text = createMainWorkflowTextGenerationRuntime({
          core,
          getGenerationRuntimeHost: () => host,
          getWorkflowRepository: () =>
            ({ commitGeneratedTextDocument: noCanvas }) as unknown as ReturnType<
              Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['getWorkflowRepository']
            >,
        })
        let document = await store.workbench({
          type: 'createStoryboardBook',
          input: { commandId: 'create', title: 'Isolated payload' },
        })
        if (contextScope === 'book') {
          await store.workbench({
            type: 'applyStoryboardCommand',
            input: {
              commandId: 'add-context-row',
              clientId: 'fixture',
              bookId: document.book.bookId,
              guard: { structureRevision: document.book.structureRevision },
              operation: { kind: 'insertRows', count: 1 },
            },
          })
          document = await store.workbench({ type: 'getStoryboardBook', input: { bookId: document.book.bookId } })
        }
        const textCells = document.cells.filter(
          (cell) => document.columns.find((column) => column.columnId === cell.columnId)?.kind === 'text',
        )
        const cell = textCells[0],
          context = contextScope === 'book' ? textCells.find((source) => source.rowId !== cell?.rowId) : textCells[1]
        if (!cell || !context) throw Error('Text/context fixture missing')
        const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'defaults',
            clientId: 'fixture',
            bookId: cell.bookId,
            guard: { defaultsRevision: document.book.defaultsRevision },
            operation: {
              kind: 'setDefaults',
              defaults: { configuration: {}, textModelConfigId: 'text-config' },
              globalContext: 'Global atmosphere: rainy street.',
            },
          },
        })
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'context',
            clientId: 'fixture',
            bookId: cell.bookId,
            guard: { cells: [{ cellId: context.cellId, expectedValueRevision: 0 }] },
            operation: {
              kind: 'setCellValue',
              cellId: context.cellId,
              value: { kind: 'text', text: 'Adopted context: quiet footsteps.' },
            },
          },
        })
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'context-draft',
            clientId: 'fixture',
            bookId: cell.bookId,
            guard: { cells: [{ cellId: context.cellId, expectedDraftRevision: 0 }] },
            operation: {
              kind: 'saveCellDraft',
              cellId: context.cellId,
              draft: {
                prompt: 'UNADOPTED SECRET MUST NOT LEAK',
                parameters: {},
                contextSelections: [],
                mediaSelections: [],
              },
            },
          },
        })
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'draft',
            clientId: 'fixture',
            bookId: cell.bookId,
            guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: 0 }] },
            operation: {
              kind: 'saveCellDraft',
              cellId: cell.cellId,
              draft: {
                modelConfigId: 'text-config',
                prompt: 'Write the next shot.',
                parameters: { maxTokens: savedMaxTokens, temperature: 0.4 },
                contextSelections: [context.cellId],
                mediaSelections: [],
              },
            },
          },
        })
        const dependencies = {
          store,
          text,
          catalog: async () => catalog,
          library: { initialize: async () => {} },
          image: {},
          resolveAudioBinding: async () => {
            throw Error('No audio')
          },
          validateAudioReferences: async () => [],
        } as unknown as StoryboardInvocationDependencies
        const factory = new StoryboardCellInvocationFactory(dependencies)
        const prepared = await factory.prepare(target)
        expect(prepared.dependencyGuard.rows?.map((row) => row.rowId)).toEqual([
          ...new Set([cell.rowId, context.rowId]),
        ])
        const materializer = new StoryboardResultMaterializer({
          host,
          library: dependencies.library,
          audio: {} as ConstructorParameters<typeof StoryboardResultMaterializer>[0]['audio'],
          readImage: async () => {
            throw Error('No image')
          },
        })
        service = new StoryboardCellGenerationService({
          store,
          host,
          prepare: (target) => factory.prepare(target),
          changed: () => {},
          adopted: () => {},
          materialize: (run, artifact) => materializer.materialize(run, artifact),
        })
        const preview = await service.preview(target)
        expect(preview.diagnostics).toEqual([])
        expect(submissions).toHaveLength(0)
        const saved = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        const request = {
          commandId: 'cell-text',
          target,
          expectedValueRevision: saved.valueRevision,
          expectedDraftRevision: saved.draftRevision,
          expectedContextToken: preview.contextToken,
        }
        const view = await service.start(request)
        await host.waitForIdle()
        const result = await service.get({ commandId: request.commandId, target })
        expect(result?.state).toBe('succeeded')
        const run = view.runId ? await host.queries.getRun(view.runId) : undefined
        expect(run?.owner).toEqual({ kind: 'storyboard', ...target })
        expect(run?.configurationSnapshot.modelConfigId).toBe('text-config')
        expect(run?.configurationSnapshot.maxTokens).toBe(expectedTokens)
        expect(run?.configurationSnapshot).not.toHaveProperty('temperature')
        const adopted = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        expect(adopted.draft.parameters).toEqual({ maxTokens: savedMaxTokens, temperature: 0.4 })
        expect(adopted.value).toEqual({ kind: 'text', text: 'generated storyboard text' })
        expect(submissions).toHaveLength(1)
        const submission = submissions[0]
        expect(submission?.path).toBe('/v1/' + (protocol === 'responses' ? 'responses' : 'chat/completions'))
        expect(submission?.body.model).toBe(modelId)
        const serialized = JSON.stringify(submission?.body)
        expect(serialized).toContain('Write the next shot.')
        expect(serialized).toContain('Global atmosphere: rainy street.')
        expect(serialized).toContain('Adopted context: quiet footsteps.')
        expect(serialized).not.toContain('UNADOPTED SECRET')
        expect(submission?.body[protocol === 'responses' ? 'max_output_tokens' : 'max_tokens']).toBe(expectedTokens)
        expect(submission?.body).not.toHaveProperty('temperature')
        await service.start(request)
        await host.waitForIdle()
        expect(submissions).toHaveLength(1)
      } finally {
        await service?.dispose()
        await host.dispose()
        await store.close()
        await local.close()
        await rm(directory, { recursive: true, force: true })
      }
    },
    30000,
  )
})
