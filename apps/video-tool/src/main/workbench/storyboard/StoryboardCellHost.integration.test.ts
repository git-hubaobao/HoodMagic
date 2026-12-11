import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerationArtifact, GenerationExecutor, GenerationRun, SubmitContext } from '@hoodmagic/generation-core'
import { expect, it, vi } from 'vitest'
import type { StoryboardCommandEnvelope } from '../../../shared/workbench/storyboardContracts'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { StoryboardCellGenerationService, type StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import type { StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { allocateStoryboardIdentities, remapPortableStoryboard } from './StoryboardPortable'
import { StoryboardVersionRetryService } from './StoryboardVersionRetryService'

const text = 'isolated generated result'
function artifact(run: GenerationRun): GenerationArtifact {
  return {
    id: 'artifact-' + run.id,
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'text',
    role: 'text',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    origin: 'provider_generation',
    locator: { kind: 'inline_text', text },
    contentIdentity: 'sha256:' + createHash('sha256').update(text).digest('hex'),
    metadata: {},
    createdAt: new Date().toISOString(),
  }
}
it('persists real SQLite/host accepted recipes, exact mock-executor payload, historical retry and restart deduplication', async () => {
  const root = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-host-'))
  let store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  let host: GenerationRuntimeHost | undefined, service: StoryboardCellGenerationService | undefined
  const submitted: GenerationRun[] = []
  const executor: GenerationExecutor<null> = {
    mediaKind: 'text',
    capabilities: {
      mediaKind: 'text',
      asynchronous: false,
      supportsCancellation: true,
      supportsReconciliation: false,
      supportsMultipleOutputs: false,
      supportsIdempotencyKey: false,
      maxOutputs: 1,
      acceptedInputMedia: [],
    },
    prepare: async () => null,
    submit: async (_prepared: null, context: SubmitContext) => {
      submitted.push(context.run)
      return { disposition: 'completed', artifacts: [artifact(context.run)] }
    },
    reconcile: async () => ({ status: 'unknown' }),
    cancel: async () => ({ disposition: 'cancelled' }),
    materialize: async (run) => [artifact(run)],
  }
  try {
    const doc = await store.workbench({
      type: 'createStoryboardBook',
      input: { commandId: 'create', title: 'Isolated storyboard' },
    })
    const cell = doc.cells.find(
      (item) => doc.columns.find((column) => column.columnId === item.columnId)?.kind === 'text',
    )!
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    const frozen: StoryboardPreparedInvocation = {
      mediaKind: 'text',
      inputSnapshot: { prompt: 'original creative recipe', documentText: 'original adopted context' },
      configurationSnapshot: {
        modelConfigId: 'historical-model',
        adapterId: 'openai.chat-completions',
        upstreamModel: 'model',
        providerConnectionId: 'connection',
      },
      dependencyGuard: { cells: [{ cellId: cell.cellId, expectedValueRevision: 0, expectedDraftRevision: 0 }] },
      contextToken: 'initial-context',
      contentIds: [],
      diagnostics: [],
    }
    const currentPrepare = vi.fn(async () => frozen)
    const open = () => {
      host = new GenerationRuntimeHost({
        dataDirectory: directory,
        store,
        getWorkflow: async () => {
          throw new Error('Storyboard must not read a Canvas workflow')
        },
        reconcileDelayMs: 0,
      })
      host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store))
      host.registerExecutor(executor)
      service = new StoryboardCellGenerationService({
        store,
        host,
        prepare: currentPrepare,
        changed: () => {},
        adopted: () => {},
        materialize: async (run, item) => ({
          versionId: 'version-' + run.id,
          cellId: run.nodeId,
          origin: 'generation',
          text,
          createdAt: item.createdAt,
          sourceRunId: run.id,
          sourceArtifactId: item.id,
          frozenInputId: run.commandId,
        }),
      })
      const d = {
        store,
        host,
        library: {
          initialize: async () => {},
          managed: {
            resolve: async () => {
              throw new Error('No media expected')
            },
          },
        },
        catalog: async () => ({
          mediaModelConfigs: [
            {
              id: 'historical-model',
              mediaKind: 'text',
              enabled: true,
              adapterId: 'openai.chat-completions',
              upstreamModel: 'model',
              providerConnectionId: 'connection',
            },
          ],
          providerConnections: [{ id: 'connection', enabled: true, providerProfileId: 'profile' }],
          providerProfiles: [{ id: 'profile', enabled: true }],
        }),
      } as unknown as StoryboardInvocationDependencies & { host: GenerationRuntimeHost }
      return new StoryboardVersionRetryService(d, service)
    }
    let history = open()
    const initial = await service!.start({
      commandId: 'first',
      target,
      expectedValueRevision: 0,
      expectedDraftRevision: 0,
      expectedContextToken: 'initial-context',
    })
    await host!.waitForIdle()
    const completed = await service!.get({ commandId: initial.commandId, target })
    expect(completed?.state).toBe('succeeded')
    expect(completed?.versionIds).toHaveLength(1)
    const generated = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(generated.value).toEqual({ kind: 'text', text })
    expect(generated.valueRevision).toBe(cell.valueRevision + 1)
    expect(generated.draft).toEqual(cell.draft)
    expect(generated.draftRevision).toBe(cell.draftRevision)
    const candidates = await store.workbench({ type: 'listStoryboardCellVersions', input: target })
    // Direct placement stores a cell snapshot alongside the immutable artifact.
    expect(candidates).toHaveLength(2)
    const versionId = completed!.versionIds[0]!
    const candidate = candidates.find(version => version.versionId === versionId)!
    expect(candidate).toMatchObject({
      versionId, cellId: cell.cellId, origin: 'generation', text,
      sourceRunId: initial.runId, sourceArtifactId: 'artifact-' + initial.runId, frozenInputId: initial.commandId,
    })
    expect(candidate.value).toBeUndefined()
    expect(candidates.find(version => version.versionId === generated.currentValueVersionId)).toMatchObject({
      cellId: cell.cellId, origin: 'generation', value: generated.value,
      sourceRunId: initial.runId, frozenInputId: initial.commandId,
    })
    const firstAdoptionRequest: StoryboardCommandEnvelope = {
      commandId: 'adopt-first-candidate',
      clientId: 'test',
      bookId: target.bookId,
      guard: { cells: [{ cellId: target.cellId, expectedValueRevision: generated.valueRevision }] },
      operation: { kind: 'adoptCellVersion', cellId: target.cellId, versionId },
    }
    const firstAdoption = await store.workbench({ type: 'applyStoryboardCommand', input: firstAdoptionRequest })
    const adopted = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(adopted.value).toEqual({ kind: 'text', text })
    expect(adopted.valueRevision).toBe(generated.valueRevision + 1)
    expect(adopted.draft).toEqual(generated.draft)
    expect(adopted.draftRevision).toBe(generated.draftRevision)
    expect(await store.workbench({ type: 'applyStoryboardCommand', input: firstAdoptionRequest })).toEqual(firstAdoption)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(adopted)
    expect(await store.workbench({ type: 'listStoryboardCellVersions', input: target })).toHaveLength(3)
    await store.workbench({
      type: 'applyStoryboardCommand',
      input: {
        commandId: 'new-draft',
        clientId: 'test',
        bookId: cell.bookId,
        guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: 0 }] },
        operation: {
          kind: 'saveCellDraft',
          cellId: cell.cellId,
          draft: {
            prompt: 'changed draft must not execute',
            modelConfigId: 'unrelated-model',
            parameters: {},
            contextSelections: [],
            mediaSelections: [],
          },
        },
      },
    })
    const preview = await history.preview({ target, versionId })
    const retryRequest = {
      commandId: 'historical-retry',
      target,
      versionId,
      expectedValueRevision: adopted.valueRevision,
      expectedDraftRevision: 1,
      expectedContextToken: preview.contextToken,
    }
    const retry = await history.retry(retryRequest)
    await host!.waitForIdle()
    const retryCompleted = await service!.get({ commandId: retry.commandId, target })
    expect(retryCompleted?.state).toBe('succeeded')
    expect(submitted).toHaveLength(2)
    expect(submitted[1]!.inputSnapshot).toEqual(submitted[0]!.inputSnapshot)
    expect(submitted[1]!.configurationSnapshot).toEqual(submitted[0]!.configurationSnapshot)
    expect(submitted[1]!.owner).toEqual({ kind: 'storyboard', ...target })
    expect(currentPrepare).toHaveBeenCalledTimes(1)
    const after = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(after.currentValueVersionId).toBe(adopted.currentValueVersionId)
    expect(after.value).toEqual(adopted.value)
    expect(after.valueRevision).toBe(adopted.valueRevision)
    expect(after.draft.prompt).toBe('changed draft must not execute')
    expect(await store.workbench({ type: 'listStoryboardCellVersions', input: target })).toHaveLength(4)
    const record = await store.workbench({
      type: 'getStoryboardGenerationRecord',
      input: { commandId: retry.commandId, target },
    })
    expect(record?.frozenInput).toMatchObject({
      historySource: { sourceVersionId: versionId, sourceRunId: initial.runId },
    })
    const historyAdoptionRequest: StoryboardCommandEnvelope = {
      commandId: 'adopt-history',
      clientId: 'test',
      bookId: target.bookId,
      guard: { cells: [{ cellId: target.cellId, expectedValueRevision: after.valueRevision }] },
      operation: { kind: 'adoptCellVersion', cellId: target.cellId, versionId: retryCompleted!.versionIds[0]! },
    }
    const historyAdoption = await store.workbench({ type: 'applyStoryboardCommand', input: historyAdoptionRequest })
    const finalAdopted = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(finalAdopted.value).toEqual({ kind: 'text', text })
    expect(finalAdopted.valueRevision).toBe(after.valueRevision + 1)
    expect(finalAdopted.draft).toEqual(after.draft)
    expect(finalAdopted.draftRevision).toBe(after.draftRevision)
    const finalVersions = await store.workbench({ type: 'listStoryboardCellVersions', input: target })
    expect(finalVersions).toHaveLength(5)
    expect(finalVersions.find((version) => version.versionId === finalAdopted.currentValueVersionId)).toMatchObject({
      origin: 'restore', value: finalAdopted.value, sourceRunId: retry.runId, frozenInputId: retry.commandId,
    })
    expect(await store.workbench({ type: 'applyStoryboardCommand', input: historyAdoptionRequest })).toEqual(historyAdoption)
    const exported = await store.workbench({
      type: 'captureStoryboardPortable',
      input: { bookIds: [target.bookId], includeHistory: false },
    })
    expect(exported.books[0]!.versions.some((version) => version.versionId === versionId)).toBe(true)
    const mapped = remapPortableStoryboard(exported, allocateStoryboardIdentities(exported))
    expect(
      mapped.books[0]!.snapshots.some((snapshot) => JSON.stringify(snapshot.snapshot).includes('historySource')),
    ).toBe(true)
    await service!.dispose()
    service = undefined
    await host!.dispose()
    host = undefined
    await store.close()
    store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    history = open()
    const replay = await history.retry(retryRequest)
    await host!.waitForIdle()
    expect(replay.runId).toBe(retry.runId)
    expect(submitted).toHaveLength(2)
    expect(currentPrepare).toHaveBeenCalledTimes(1)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(finalAdopted)
    expect(await store.workbench({ type: 'listStoryboardCellVersions', input: target })).toEqual(finalVersions)
    expect(await store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: retry.commandId, target } })).toEqual(record)
    expect(await store.workbench({ type: 'applyStoryboardCommand', input: firstAdoptionRequest })).toEqual(firstAdoption)
    expect(await store.workbench({ type: 'applyStoryboardCommand', input: historyAdoptionRequest })).toEqual(historyAdoption)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(finalAdopted)
    expect(await store.workbench({ type: 'listStoryboardCellVersions', input: target })).toEqual(finalVersions)
    await expect(history.retry({ ...retryRequest, versionId: 'different-version' })).rejects.toMatchObject({
      code: 'storyboard_command_conflict',
    })
  } finally {
    await service?.dispose()
    await host?.dispose()
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})
