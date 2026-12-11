import type { GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardCellGenerationService, StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import { StoryboardVersionRetryService } from './StoryboardVersionRetryService'

const target = { bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' }
function fixture() {
  const frozen: StoryboardPreparedInvocation = {
    mediaKind: 'text',
    inputSnapshot: { prompt: 'original frozen prompt', documentText: 'original adopted context' },
    configurationSnapshot: {
      modelConfigId: 'old-model',
      adapterId: 'old-adapter',
      upstreamModel: 'old-upstream',
      providerConnectionId: 'connection',
    },
    contentIds: ['retained-original'],
    dependencyGuard: {},
    contextToken: 'old-context',
    diagnostics: [],
  }
  const version = {
    versionId: 'version',
    cellId: 'cell',
    origin: 'generation',
    sourceRunId: 'original-run',
    foreignHistory: false,
  }
  const run = {
    id: 'original-run',
    commandId: 'original-command',
    workflowId: 'scope',
    nodeId: 'cell',
    owner: { kind: 'storyboard', ...target },
    mediaKind: 'text',
    status: 'succeeded',
    inputSnapshot: frozen.inputSnapshot,
    configurationSnapshot: frozen.configurationSnapshot,
  } as unknown as GenerationRun
  const cell = {
    ...target,
    valueRevision: 5,
    draftRevision: 7,
    draft: { prompt: 'new draft MUST NOT execute', modelConfigId: 'new-model' },
  }
  const doc = {
    book: { structureRevision: 3 },
    rows: [{ rowId: 'row', revision: 2 }],
    columns: [{ columnId: 'column', kind: 'text' }],
    cells: [cell],
  }
  const model = {
    id: 'old-model',
    enabled: true,
    mediaKind: 'text',
    adapterId: 'old-adapter',
    upstreamModel: 'old-upstream',
    providerConnectionId: 'connection',
  }
  const resolve = vi.fn(async () => ({}))
  const store = {
    workbench: vi.fn(async (call: { type: string }) => {
      if (call.type === 'getStoryboardVersion') return version
      if (call.type === 'getStoryboardGenerationRecord')
        return { view: { runId: run.id }, executionScopeId: 'scope', frozenInput: frozen }
      if (call.type === 'getStoryboardBook') return doc
      throw new Error('unexpected store call')
    }),
  }
  const startPrepared = vi.fn(async (_request: unknown, prepare: () => Promise<StoryboardPreparedInvocation>) =>
    prepare(),
  )
  const d = {
    store,
    host: { queries: { requireRun: async () => run } },
    catalog: async () => ({
      mediaModelConfigs: [model],
      providerConnections: [{ id: 'connection', enabled: true, providerProfileId: 'profile' }],
      providerProfiles: [{ id: 'profile', enabled: true }],
    }),
    library: { initialize: async () => {}, managed: { resolve } },
  } as unknown as ConstructorParameters<typeof StoryboardVersionRetryService>[0]
  const service = new StoryboardVersionRetryService(d, { startPrepared } as unknown as StoryboardCellGenerationService)
  return { service, version, run, frozen, cell, doc, model, resolve, startPrepared }
}
describe('Storyboard explicit historical recipes', () => {
  it('previews original context and executes exactly its frozen recipe, never current drafts', async () => {
    const f = fixture(),
      preview = await f.service.preview({ target, versionId: 'version' })
    expect(preview).toMatchObject({
      sourceRunId: 'original-run',
      promptSummary: 'original frozen prompt',
      mediaKind: 'text',
    })
    expect(f.startPrepared).not.toHaveBeenCalled()
    const result = (await f.service.retry({
      commandId: 'retry',
      target,
      versionId: 'version',
      expectedValueRevision: 5,
      expectedDraftRevision: 7,
      expectedContextToken: preview.contextToken,
    })) as unknown as StoryboardPreparedInvocation
    expect(result.inputSnapshot).toEqual(f.frozen.inputSnapshot)
    expect(result.configurationSnapshot).toEqual(f.frozen.configurationSnapshot)
    expect(result.historySource).toEqual({ sourceVersionId: 'version', sourceRunId: 'original-run' })
    expect(result.dependencyGuard.cells).toEqual([
      { cellId: 'cell', expectedValueRevision: 5, expectedDraftRevision: 7 },
    ])
    expect(f.resolve).toHaveBeenCalledWith('retained-original')
  })
  it('rejects foreign history and cross-cell owner substitution', async () => {
    const f = fixture()
    f.version.foreignHistory = true
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toMatchObject({
      code: 'storyboard_history_unavailable',
    })
    f.version.foreignHistory = false
    Object.assign(f.run, { owner: { kind: 'storyboard', ...target, cellId: 'other' } })
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toMatchObject({
      code: 'storyboard_owner_invalid',
    })
  })
  it('rejects retired/rebound models instead of selecting the current draft model', async () => {
    const f = fixture()
    f.model.enabled = false
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toMatchObject({
      code: 'storyboard_model_unavailable',
    })
    f.model.enabled = true
    f.model.upstreamModel = 'replacement'
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toMatchObject({
      code: 'storyboard_model_unavailable',
    })
    expect(f.startPrepared).not.toHaveBeenCalled()
  })
  it('rejects altered frozen snapshots, missing originals, and changed column kinds', async () => {
    const f = fixture()
    Object.assign(f.run, { inputSnapshot: { prompt: 'forged' } })
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toMatchObject({
      code: 'storyboard_snapshot_mismatch',
    })
    Object.assign(f.run, { inputSnapshot: f.frozen.inputSnapshot })
    f.resolve.mockRejectedValueOnce(new Error('content_missing'))
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toThrow('content_missing')
    f.doc.columns[0]!.kind = 'image'
    await expect(f.service.preview({ target, versionId: 'version' })).rejects.toMatchObject({
      code: 'storyboard_cell_type_mismatch',
    })
  })
  it('changes the acknowledgment token after target edits and rejects renderer snapshots', async () => {
    const f = fixture(),
      first = await f.service.preview({ target, versionId: 'version' })
    f.cell.draftRevision++
    expect((await f.service.preview({ target, versionId: 'version' })).contextToken).not.toBe(first.contextToken)
    await expect(f.service.preview({ target, versionId: 'version', inputSnapshot: {} } as never)).rejects.toThrow()
  })
})
