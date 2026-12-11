import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerationOwner, GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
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

describe('Storyboard delayed acceptance and owner isolation with the actual text adapter', () => {
  it.each(['responses', 'chat-completions'] as const)(
    'SB03/15-21 %s: late owned results and unrecoverable unknown outcomes retain original command identity',
    async (protocol) => {
      const submissions: { path: string | undefined; body: Record<string, unknown> }[] = []
      const modelId = 'Fixture/Future-Text-2026'
      let release = () => {}
      const local = await listenTextProvider((incoming, response, body) => {
        submissions.push({ path: incoming.url, body: JSON.parse(body) })
        if (protocol === 'chat-completions') {
          incoming.socket.destroy()
          return
        }
        const send = () => {
          if (response.writableEnded) return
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
        }
        if (submissions.length === 1) release = send
        else send()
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
        endpointConfig: { baseUrl: local.baseUrl, textProtocol: protocol, chatTokenParameter: 'max_tokens' },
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
        const document = await store.workbench({
          type: 'createStoryboardBook',
          input: { commandId: 'create', title: 'Isolated payload' },
        })
        const textCells = document.cells.filter(
          (cell) => document.columns.find((column) => column.columnId === cell.columnId)?.kind === 'text',
        )
        const cell = textCells[0],
          context = textCells[1]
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
                parameters: { maxTokens: 97 },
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
        const [view, replayWhilePending] = await Promise.all([service.start(request), service.start(request)])
        expect(replayWhilePending.runId).toBe(view.runId)
        await vi.waitFor(() => expect(submissions).toHaveLength(1), { timeout: 10000 })
        if (protocol === 'chat-completions') {
          await host.waitForIdle()
          const unknown = await service.get({ commandId: request.commandId, target })
          expect(unknown?.state).toBe('submission_unknown')
          expect(unknown?.versionIds).toEqual([])
          expect(unknown?.execution).toMatchObject({
            localActive: false,
            canCancel: false,
            canRecoverLocal: false,
            canQueryProvider: false,
          })
          expect((await service.start(request)).runId).toBe(view.runId)
          // A disconnected request has no complete output checkpoint. Recovery
          // must not invent a saved result, query capability or another POST.
          await expect(service.recover({ commandId: request.commandId, target })).rejects.toMatchObject({
            code: 'storyboard_result_save_pending',
          })
          await host.waitForIdle()
          expect((await service.get({ commandId: request.commandId, target }))?.runId).toBe(view.runId)
          expect((await host.queries.requireRun(view.runId!)).commandId).toBe(request.commandId)
          expect(await host.queries.getArtifacts(view.runId!)).toEqual([])
          expect(await store.workbench({ type: 'listStoryboardGenerationRecords', input: { target } })).toHaveLength(1)
          expect(submissions).toHaveLength(1)
          expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual(saved.value)
          const disk = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
          try {
            expect(
              (
                await disk.workbench({
                  type: 'getStoryboardGenerationRecord',
                  input: { commandId: request.commandId, target },
                })
              )?.view,
            ).toMatchObject({ state: 'submission_unknown', runId: view.runId })
          } finally {
            await disk.close()
          }
          return
        }
        const originalRun = await host.queries.requireRun(view.runId!)
        const copied = await store.workbench({
          type: 'duplicateStoryboardBook',
          input: { commandId: 'copy-active', bookId: target.bookId, title: 'Independent copy during active run' },
        })
        const copiedCell = copied.cells.find(
          (item) => copied.columns.find((column) => column.columnId === item.columnId)?.kind === 'text',
        )!
        const copiedTarget = {
          bookId: copiedCell.bookId,
          rowId: copiedCell.rowId,
          columnId: copiedCell.columnId,
          cellId: copiedCell.cellId,
        }
        expect(copiedTarget.cellId).not.toBe(target.cellId)
        expect(copiedTarget.bookId).not.toBe(target.bookId)
        expect(copiedTarget.rowId).not.toBe(target.rowId)
        expect(copiedTarget.columnId).not.toBe(target.columnId)
        expect(
          await store.workbench({ type: 'listStoryboardGenerationRecords', input: { target: copiedTarget } }),
        ).toEqual([])
        const copyBefore = await store.workbench({ type: 'getStoryboardCell', input: { target: copiedTarget } })
        const differentCellTarget = {
          bookId: context.bookId,
          rowId: context.rowId,
          columnId: context.columnId,
          cellId: context.cellId,
        }
        const unrelatedBefore = await store.workbench({
          type: 'getStoryboardCell',
          input: { target: differentCellTarget },
        })
        // Reading another book/cell represents the active-view change. Receipt routing is not supplied an active selection.
        await store.workbench({ type: 'getStoryboardBook', input: { bookId: copiedTarget.bookId } })
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'new-value-while-running',
            clientId: 'fixture',
            bookId: target.bookId,
            guard: { cells: [{ cellId: target.cellId, expectedValueRevision: saved.valueRevision }] },
            operation: {
              kind: 'setCellValue',
              cellId: target.cellId,
              value: { kind: 'text', text: 'NEW MANUAL VALUE MUST SURVIVE' },
            },
          },
        })
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'new-draft-while-running',
            clientId: 'fixture',
            bookId: target.bookId,
            guard: { cells: [{ cellId: target.cellId, expectedDraftRevision: saved.draftRevision }] },
            operation: {
              kind: 'saveCellDraft',
              cellId: target.cellId,
              draft: {
                modelConfigId: 'text-config',
                prompt: 'NEXT REQUEST ONLY',
                parameters: { maxTokens: 97 },
                contextSelections: [],
                mediaSelections: [],
              },
            },
          },
        })
        const beforeTrash = await store.workbench({ type: 'getStoryboardBook', input: { bookId: target.bookId } })
        const trashed = await store.workbench({
          type: 'trashStoryboardBook',
          input: {
            commandId: 'trash-active',
            bookId: target.bookId,
            expectedRevision: beforeTrash.book.revision,
            restore: false,
          },
        })
        const restored = await store.workbench({
          type: 'trashStoryboardBook',
          input: {
            commandId: 'restore-active',
            bookId: target.bookId,
            expectedRevision: trashed.revision,
            restore: true,
          },
        })
        expect(restored.bookId).toBe(target.bookId)
        for (const foreignTarget of [copiedTarget, differentCellTarget]) {
          await expect(service.get({ commandId: request.commandId, target: foreignTarget })).rejects.toMatchObject({
            code: 'storyboard_owner_invalid',
          })
          await expect(service.cancel({ commandId: request.commandId, target: foreignTarget })).rejects.toMatchObject({
            code: 'storyboard_owner_invalid',
          })
          await expect(service.recover({ commandId: request.commandId, target: foreignTarget })).rejects.toMatchObject({
            code: 'storyboard_owner_invalid',
          })
        }
        await expect(
          service.start({ ...request, expectedDraftRevision: saved.draftRevision + 1 }),
        ).rejects.toMatchObject({ code: 'storyboard_command_conflict' })
        expect((await service.get({ commandId: request.commandId, target }))?.runId).toBe(view.runId)
        // The caller discards the initial acceptance receipt, then resolves the same durable command.
        release()
        await host.waitForIdle()
        const result = await service.get({ commandId: request.commandId, target })
        expect(result?.state).toBe('succeeded')
        expect(result?.versionIds).toHaveLength(1)
        const afterLate = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        expect(afterLate.value).toEqual({ kind: 'text', text: 'NEW MANUAL VALUE MUST SURVIVE' })
        expect(afterLate.draft.prompt).toBe('NEXT REQUEST ONLY')
        expect(await store.workbench({ type: 'getStoryboardCell', input: { target: copiedTarget } })).toEqual(
          copyBefore,
        )
        expect(await store.workbench({ type: 'getStoryboardCell', input: { target: differentCellTarget } })).toEqual(
          unrelatedBefore,
        )
        expect((await host.queries.requireRun(view.runId!)).inputSnapshot).toEqual(originalRun.inputSnapshot)
        for (const foreignTarget of [copiedTarget, differentCellTarget]) {
          await expect(
            store.workbench({
              type: 'applyStoryboardCommand',
              input: {
                commandId: 'foreign-adopt-' + foreignTarget.cellId,
                clientId: 'fixture',
                bookId: foreignTarget.bookId,
                guard: {
                  cells: [
                    {
                      cellId: foreignTarget.cellId,
                      expectedValueRevision:
                        foreignTarget === copiedTarget ? copyBefore.valueRevision : unrelatedBefore.valueRevision,
                    },
                  ],
                },
                operation: {
                  kind: 'adoptCellVersion',
                  cellId: foreignTarget.cellId,
                  versionId: result!.versionIds[0]!,
                },
              },
            }),
          ).rejects.toThrow()
        }
        await store.workbench({
          type: 'applyStoryboardCommand',
          input: {
            commandId: 'explicit-adopt',
            clientId: 'fixture',
            bookId: target.bookId,
            guard: { cells: [{ cellId: target.cellId, expectedValueRevision: afterLate.valueRevision }] },
            operation: { kind: 'adoptCellVersion', cellId: target.cellId, versionId: result!.versionIds[0]! },
          },
        })
        expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual({
          kind: 'text',
          text: 'generated storyboard text',
        })
        await store.workbench({
          type: 'undoStoryboardCommand',
          input: { commandId: 'undo-adoption', bookId: target.bookId, targetCommandId: 'explicit-adopt' },
        })
        expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual(afterLate.value)
        const run = view.runId ? await host.queries.getRun(view.runId) : undefined
        expect(run?.owner).toEqual({ kind: 'storyboard', ...target })
        expect(run?.configurationSnapshot.modelConfigId).toBe('text-config')
        expect(submissions).toHaveLength(1)
        const submission = submissions[0]
        expect(submission?.path).toBe('/v1/' + (protocol === 'responses' ? 'responses' : 'chat/completions'))
        expect(submission?.body.model).toBe(modelId)
        const serialized = JSON.stringify(submission?.body)
        expect(serialized).toContain('Write the next shot.')
        expect(serialized).toContain('Global atmosphere: rainy street.')
        expect(serialized).toContain('Adopted context: quiet footsteps.')
        expect(serialized).not.toContain('UNADOPTED SECRET')
        expect(submission?.body[protocol === 'responses' ? 'max_output_tokens' : 'max_tokens']).toBe(97)
        expect(submission?.body).not.toHaveProperty('temperature')
        await service.start(request)
        await host.waitForIdle()
        expect(submissions).toHaveLength(1)
        const ownerRun = await host.queries.requireRun(view.runId!)
        const ownerArtifact = (await host.queries.getArtifacts(ownerRun.id))[0]!
        // Persist a real artifact under an independent Canvas fixture identity.
        // This projection tests the public storyboard boundary, not a new Canvas provider request.
        for (const kind of ['canvas'] as const) {
          const workflowId = 'foreign-' + kind,
            nodeId = 'foreign-' + kind + '-node'
          const owner: GenerationOwner = { kind, workspaceItemId: 'foreign-canvas', workflowId, nodeId }
          const foreign: GenerationRun = {
            ...ownerRun,
            id: 'run-' + kind,
            workflowId,
            nodeId,
            commandId: 'command-' + kind,
            commandFingerprint: 'fingerprint-' + kind,
            owner,
            artifactIds: ['artifact-' + kind],
          }
          const artifact = { ...ownerArtifact, id: 'artifact-' + kind, runId: foreign.id, workflowId, nodeId }
          await store.adoptReadOnlyProjection(foreign, [artifact])
          const beforeForeign = await host.queries.requireRun(foreign.id)
          expect(await service.get({ commandId: foreign.commandId, target })).toBeUndefined()
          await expect(service.cancel({ commandId: foreign.commandId, target })).rejects.toMatchObject({
            code: 'storyboard_acceptance_unknown',
          })
          await expect(service.recover({ commandId: foreign.commandId, target })).rejects.toMatchObject({
            code: 'storyboard_acceptance_unknown',
          })
          await expect(
            store.workbench({
              type: 'recordStoryboardCandidates',
              input: {
                commandId: request.commandId,
                target,
                runId: foreign.id,
                versions: [],
                allowAutoAdopt: true,
              },
            }),
          ).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
          const current = await store.workbench({ type: 'getStoryboardCell', input: { target } })
          await expect(
            store.workbench({
              type: 'applyStoryboardCommand',
              input: {
                commandId: 'adopt-foreign-' + kind,
                bookId: target.bookId,
                clientId: 'fixture',
                guard: { cells: [{ cellId: target.cellId, expectedValueRevision: current.valueRevision }] },
                operation: { kind: 'adoptCellVersion', cellId: target.cellId, versionId: artifact.id },
              },
            }),
          ).rejects.toThrow()
          expect(await host.queries.requireRun(foreign.id)).toEqual(beforeForeign)
          expect(await host.queries.getArtifacts(foreign.id)).toHaveLength(1)
        }
        const beforeNext = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        const previewNext = await service.preview(target)
        const nextRequest = {
          commandId: 'nonempty-new-generation',
          target,
          expectedValueRevision: beforeNext.valueRevision,
          expectedDraftRevision: beforeNext.draftRevision,
          expectedContextToken: previewNext.contextToken,
        }
        await service.start(nextRequest)
        await host.waitForIdle()
        const nextResult = await service.get({ commandId: nextRequest.commandId, target })
        expect(nextResult?.state).toBe('succeeded')
        expect(nextResult?.runId).not.toBe(view.runId)
        expect(nextResult?.versionIds).toHaveLength(1)
        const afterNext = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        // This is a new explicit generation against unchanged value/draft guards.
        // Its saved result belongs directly in this existing nonempty cell.
        expect(afterNext.value).toEqual({ kind: 'text', text: 'generated storyboard text' })
        expect(afterNext.valueRevision).toBeGreaterThan(beforeNext.valueRevision)
        expect((await service.start(nextRequest)).runId).toBe(nextResult?.runId)
        await host.waitForIdle()
        expect(submissions).toHaveLength(2)
        expect(JSON.stringify(submissions[1]?.body)).toContain('NEXT REQUEST ONLY')
        const persisted = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
        try {
          expect(
            (
              await persisted.workbench({
                type: 'getStoryboardGenerationRecord',
                input: { commandId: request.commandId, target },
              })
            )?.view.runId,
          ).toBe(view.runId)
          expect((await persisted.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual(
            afterNext.value,
          )
          expect(
            await persisted.workbench({ type: 'listStoryboardGenerationRecords', input: { target: copiedTarget } }),
          ).toEqual([])
        } finally {
          await persisted.close()
        }
      } finally {
        release()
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
