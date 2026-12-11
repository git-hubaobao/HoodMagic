import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { expect, it } from 'vitest'
import { createAudioGenerationComposition } from '../../features/generation/audio/audioGenerationComposition'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../../media/mediaConfigurationV5Contracts'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import {
  StoryboardCellInvocationFactory,
  type StoryboardInvocationDependencies,
} from './StoryboardCellInvocationFactory'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'

it.each(['qwen-audio-3.1-tts-next'])(
  'SB20 %s failed download survives SQLite/host restart and recovers once without a second generation POST',
  async (upstreamModel) => {
    const root = join(process.cwd(), 'tmp', 'main-tests')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'storyboard-audio-transport-'))
    let store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    const binding: MainOnlyResolvedProviderRuntimeBinding = {
      modelConfigId: 'speech-model',
      providerProfileId: 'speech-profile',
      providerConnectionId: 'storyboard-audio-fixture',
      adapterId: 'bailian.qwen-audio',
      contractVersion: 1,
      mediaKind: 'audio',
      upstreamModel,
      endpointSchemaId: 'endpoint.bailian-audio.v1',
      endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com/api/v1' },
      credentials: { apiKey: 'synthetic-fixture' },
      capabilitySchemaId: 'capability.bailian.qwen-audio.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: 3000,
        maxOutputDurationSeconds: 120,
        maxImageReferences: 0,
        maxAudioReferences: 3,
        allowsMixedReferences: false,
      },
    }
    const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
      version: 5,
      providerProfiles: [
        { id: binding.providerProfileId, providerDefinitionId: 'bailian', name: 'Fixture', enabled: true },
      ],
      providerConnections: [
        {
          id: binding.providerConnectionId,
          providerProfileId: binding.providerProfileId,
          slotId: 'audio-generation',
          enabled: true,
          endpoint: { status: 'configured' },
          credential: { complete: true, usable: true, fields: [] },
          configurationStatus: { state: 'complete' },
        },
      ],
      mediaModelConfigs: [
        {
          id: binding.modelConfigId,
          providerConnectionId: binding.providerConnectionId,
          mediaKind: 'audio',
          label: 'Fixture',
          upstreamModel,
          adapterId: 'bailian.qwen-audio',
          contractVersion: 1,
          capabilitySchemaId: binding.capabilitySchemaId,
          capabilityValues: binding.capabilityValues,
          enabled: true,
          buildStatus: { state: 'supported' },
          configurationStatus: { state: 'complete' },
          runtimeReadiness: { state: 'ready' },
          connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' },
          surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } },
        },
      ],
      retiredModelBindings: [],
      defaults: {},
    }
    const submitted: { url: string; body: Record<string, unknown> }[] = []
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
    let downloads = 0,
      failingDownload = true
    const downloadClient = new FetchProviderHttpClient({
      fetch: async (url) => {
        expect(String(url)).toContain('fixture.oss-cn-beijing.aliyuncs.com/result.mp3')
        downloads++
        return failingDownload
          ? new Response('', { status: 503 })
          : new Response(mp3, { headers: { 'content-type': 'audio/mpeg' } })
      },
      maxRedirects: 0,
    })
    const client = new FetchProviderHttpClient({
      fetch: async (url, init) => {
        submitted.push({ url: String(url), body: JSON.parse(String(init?.body)) })
        return Response.json({
          request_id: 'safe-fixture-1',
          output: {
            finish_reason: 'stop',
            audio: {
              url: 'http://fixture.oss-cn-beijing.aliyuncs.com/result.mp3?signature=fixture',
              expires_at: 4102444800,
            },
          },
        })
      },
    })
    const noCanvas = async (): Promise<never> => {
      throw Error('Storyboard must not invent a Canvas')
    }
    const build = (store: SqliteGenerationRepository) => {
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        store,
        getWorkflow: noCanvas,
        getRuntimeCatalog: async () => catalog,
        reconcileDelayMs: 0,
      })
      const owners = new StoryboardGenerationOwnerGuard(store)
      const composition = createAudioGenerationComposition({
        dataDirectory: directory,
        getHost: () => host,
        getWorkflow: noCanvas,
        resolveActiveText: async () => undefined,
        readLegacyMediaData: async () => ({ tasks: [], assetCache: { items: [] } }),
        resolveRuntimeBinding: async () => binding,
        providerHttpClient: client,
        downloadHttpClient: downloadClient,
        receiptCipher: {
          isEncryptionAvailable: () => true,
          encryptString: (value) => Buffer.from(value),
          decryptString: (value) => value.toString(),
        },
        assertStoryboardRunAvailable: async (run) => {
          const valid = await owners.validateRun(run)
          if (!valid.ok) throw Error('Invalid storyboard owner')
        },
      })
      const audio = composition.getSharedExecutionServices().artifactStore
      const managed = new ManagedContentStore(directory, store)
      const library = {
        managed,
        initialize: async () => {
          await managed.recoverPublications()
        },
      } as StoryboardInvocationDependencies['library']
      return { host, owners, composition, audio, library }
    }
    let { host, owners, composition, audio, library } = build(store)
    let service: StoryboardCellGenerationService | undefined
    try {
      host.registerStoryboardOwnerGuard(owners)
      composition.getRuntime()
      const doc = await store.workbench({
        type: 'createStoryboardBook',
        input: { commandId: 'create', title: 'Audio fixture' },
      })
      const cell = doc.cells.find(
        (item) => doc.columns.find((column) => column.columnId === item.columnId)?.kind === 'audio',
      )
      const context = doc.cells.find(
        (item) => doc.columns.find((column) => column.columnId === item.columnId)?.kind === 'text',
      )
      if (!cell || !context) throw Error('Missing default fixture cells')
      const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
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
            value: { kind: 'text', text: 'Adopted narration context.' },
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
              modelConfigId: binding.modelConfigId,
              mode: 'speech',
              prompt: 'Read this exact line.',
              parameters: { format: 'mp3' },
              contextSelections: [context.cellId],
              mediaSelections: [],
            },
          },
        },
      })
      const buildService = () => {
        const dependencies = {
          store,
          library,
          catalog: async () => catalog,
          resolveAudioBinding: async () => binding,
          validateAudioReferences: async () => [],
          text: {},
          image: {},
        } as unknown as StoryboardInvocationDependencies
        const factory = new StoryboardCellInvocationFactory(dependencies)
        const materializer = new StoryboardResultMaterializer({
          host,
          library,
          audio,
          readImage: async () => {
            throw Error('No image')
          },
        })
        return new StoryboardCellGenerationService({
          store,
          host,
          prepare: (target) => factory.prepare(target),
          changed: () => {},
          adopted: () => {},
          materialize: (run, artifact) => materializer.materialize(run, artifact),
        })
      }
      service = buildService()
      const preview = await service.preview(target)
      expect(preview.diagnostics).toEqual([])
      expect(submitted).toHaveLength(0)
      const saved = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      const request = {
        commandId: 'audio-command',
        target,
        expectedValueRevision: saved.valueRevision,
        expectedDraftRevision: saved.draftRevision,
        expectedContextToken: preview.contextToken,
      }
      const view = await service.start(request)
      await host.waitForIdle()
      const failed = await host.queries.requireRun(view.runId!)
      expect(failed).toMatchObject({
        status: 'failed',
        error: { code: 'audio_result_download_failed', recoveryAvailable: true },
      })
      expect(await service.get({ commandId: request.commandId, target })).toMatchObject({ state: 'failed', recoveryAvailable: true, execution: { localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false } })
      expect(await service.list(target)).toEqual(expect.arrayContaining([expect.objectContaining({ commandId: request.commandId, recoveryAvailable: true, execution: expect.objectContaining({ canRecoverLocal: true }) })]))
      expect(submitted).toHaveLength(1)
      expect(downloads).toBe(1)
      expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual({ kind: 'empty' })
      await service.dispose()
      await host.dispose()
      await store.close()
      store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      ;({ host, owners, composition, audio, library } = build(store))
      host.registerStoryboardOwnerGuard(owners)
      composition.getRuntime()
      service = buildService()
      await host.recoverOnStartup()
      await service.initialize()
      expect(submitted).toHaveLength(1)
      expect(downloads).toBe(1)
      expect(await service.get({ commandId: request.commandId, target })).toMatchObject({ recoveryAvailable: true, execution: { canRecoverLocal: true } })
      expect(await service.list(target)).toEqual(expect.arrayContaining([expect.objectContaining({ commandId: request.commandId, execution: expect.objectContaining({ canRecoverLocal: true }) })]))
      failingDownload = false
      const recovered = await service.recover({ commandId: request.commandId, target })
      await host.waitForIdle()
      const result = await service.get({ commandId: recovered.commandId, target })
      const run = await host.queries.requireRun(recovered.runId!)
      expect(result?.state).toBe('succeeded')
      expect(result?.recoveryAvailable).not.toBe(true)
      expect(result?.execution?.canRecoverLocal).toBe(false)
      const recoveredHistory = await service.list(target)
      expect(recoveredHistory.some((view) => view.recoveryAvailable)).toBe(false)
      expect(recoveredHistory.some((view) => view.execution?.canRecoverLocal)).toBe(false)
      expect(result?.versionIds).toHaveLength(1)
      expect(run.owner).toEqual({ kind: 'storyboard', ...target })
      expect(run.inputSnapshot).toEqual(failed.inputSnapshot)
      expect(run.configurationSnapshot).toEqual(failed.configurationSnapshot)
      expect(run.retrySourceRunId).toBe(failed.id)
      expect(submitted).toHaveLength(1)
      expect(downloads).toBe(2)
      const original = await audio.get((await host.queries.getArtifacts(run.id))[0]!.id)
      expect(await readFile(original!.filePath)).toEqual(mp3)
      expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual({ kind: 'empty' })
      expect((await service.recover({ commandId: request.commandId, target })).runId).toBe(run.id)
      expect((await service.start(request)).runId).toBe(failed.id)
      await host.waitForIdle()
      expect(submitted).toHaveLength(1)
      expect(downloads).toBe(2)
      expect(JSON.stringify(run)).not.toContain('signature=fixture')
      // Publish a valid independent Chat-audio projection through the public repository boundary.
      // No Chat provider request is made; owner isolation must hold for its persisted run and artifact.
      const chatState = await store.workbench({
        type: 'chatAudioEnsure',
        input: { workspaceItemId: 'foreign-chat', proposedExecutionScopeId: 'foreign-chat-scope' },
      })
      await store.workbench({
        type: 'chatAudioSaveDraft',
        input: {
          operationId: 'foreign-chat-draft',
          workspaceItemId: 'foreign-chat',
          expectedRevision: 0,
          draft: {
            ...chatState.draft.draft,
            speech: {
              ...chatState.draft.draft.speech,
              prompt: String(run.inputSnapshot.prompt),
              modelConfigId: binding.modelConfigId,
            },
          },
        },
      })
      const { retrySourceRunId: _retrySourceRunId, retryMode: _retryMode, ...independentRun } = run
      const foreign = {
        ...independentRun,
        id: 'foreign-chat-run',
        workflowId: 'foreign-chat-scope',
        nodeId: 'foreign-chat-message',
        commandId: 'foreign-chat-command',
        commandFingerprint: 'foreign-chat-fingerprint',
        owner: { kind: 'chat' as const, workspaceItemId: 'foreign-chat', messageId: 'foreign-chat-message' },
        submittedBy: 'user' as const,
        expectedNodeRevision: 1,
        artifactIds: ['foreign-chat-artifact'],
      }
      const foreignArtifact = {
        ...(await host.queries.getArtifacts(run.id))[0]!,
        id: 'foreign-chat-artifact',
        runId: foreign.id,
        workflowId: foreign.workflowId,
        nodeId: foreign.nodeId,
      }
      await store.adoptReadOnlyProjection(foreign, [foreignArtifact])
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
            commandId: 'adopt-foreign-chat',
            bookId: target.bookId,
            clientId: 'fixture',
            guard: { cells: [{ cellId: target.cellId, expectedValueRevision: current.valueRevision }] },
            operation: { kind: 'adoptCellVersion', cellId: target.cellId, versionId: foreignArtifact.id },
          },
        }),
      ).rejects.toThrow()
      expect(await host.queries.requireRun(foreign.id)).toEqual(beforeForeign)
      expect(await host.queries.getArtifacts(foreign.id)).toHaveLength(1)
      expect(
        (
          await store.workbench({
            type: 'chatAudioMessage',
            input: { workspaceItemId: 'foreign-chat', messageId: foreign.nodeId },
          })
        )?.latestRunId,
      ).toBe(foreign.id)
      expect(submitted).toHaveLength(1)
      expect(downloads).toBe(2)
    } finally {
      await service?.dispose()
      await host.dispose()
      await store.close()
      await rm(directory, { recursive: true, force: true })
    }
  },
  30000,
)
