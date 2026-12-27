import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoryboardCell, StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import {
  StoryboardCellInvocationFactory,
  type StoryboardInvocationDependencies,
} from './StoryboardCellInvocationFactory'

vi.mock('../../features/generation/GenerationCatalogCapabilityResolver', () => ({
  resolveGenerationCatalogCapabilityForIdentity: vi.fn(),
}))
vi.mock('../../images/readBoundedRegularFile', () => ({
  readBoundedRegularFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
}))

function fixture() {
  const makeCell = (cellId: string, rowId: string, columnId: string, text: string): StoryboardCell => ({
    bookId: 'book',
    cellId,
    rowId,
    columnId,
    value: { kind: 'text', text },
    valueRevision: 3,
    draftRevision: 7,
    revision: 8,
    draft: emptyStoryboardDraft(),
  })
  const target = { bookId: 'book', rowId: 'target-row', columnId: 'text', cellId: 'target' }
  const targetCell: StoryboardCell = {
    ...makeCell('target', 'target-row', 'text', 'Original target'),
    draft: {
      ...emptyStoryboardDraft(),
      modelConfigId: 'model',
      prompt: 'Rewrite explicitly',
      contextSelections: ['source'],
    },
  }
  const source = {
    ...makeCell('source', 'source-row', 'text', 'Adopted source'),
    draft: { ...emptyStoryboardDraft(), prompt: 'UNADOPTED SOURCE DRAFT' },
  }
  const image: StoryboardCell = {
    ...makeCell('image-source', 'source-row', 'image', ''),
    value: {
      kind: 'media',
      slots: [
        {
          slotId: 'stable-slot',
          selectedVersionId: 'image-version',
          role: 'reference_image',
          order: 0,
          includedInVideoInput: false,
        },
      ],
    },
  }
  let document: StoryboardDocument = {
    book: {
      bookId: 'book',
      title: 'Book',
      schemaVersion: 1,
      revision: 8,
      structureRevision: 2,
      defaultsRevision: 1,
      defaults: { configuration: {} },
      globalContext: 'Global context',
      createdAt: 'now',
      updatedAt: 'now',
    },
    rows: ['target-row', 'source-row', 'unselected-row'].map((rowId, orderKey) => ({
      rowId,
      bookId: 'book',
      orderKey,
      shotNumber: String(orderKey + 1),
      title: rowId,
      revision: orderKey + 1,
    })),
    columns: ['text', 'image'].map((columnId) => ({
      columnId,
      bookId: 'book',
      kind: columnId === 'text' ? 'text' : 'image',
      title: columnId,
      binding: { kind: 'record_only' },
      revision: 1,
      options: [],
      generationDefaults: emptyStoryboardDraft(),
    })),
    cells: [targetCell, source, image, makeCell('unselected', 'unselected-row', 'text', 'UNSELECTED ROW')],
  }
  const prepareStandalone = vi.fn(
    async (input: { prompt: string; documentText: string; attachments: readonly unknown[] }) => ({
      inputSnapshot: {
        prompt: input.prompt,
        documentText: input.documentText,
        attachmentCount: input.attachments.length,
      },
      configurationSnapshot: { modelConfigId: 'model' },
    }),
  )
  const importInput = vi.fn(async () => ({ kind: 'image', inputId: 'managed-image' }))
  const mediaVersion = {
    cellId: 'image-source',
    versionId: 'image-version',
    mediaSource: {
      contentId: 'managed-image',
      mediaKind: 'image',
      availability: 'available' as 'available' | 'missing' | 'pending',
    },
  }
  const workbench = vi.fn(async (request: { type: string }) =>
    request.type === 'getStoryboardBook'
      ? document
      : mediaVersion,
  )
  const resolveOriginal = vi.fn(async () => ({
    filePath: 'synthetic-original',
    content: {
      id: 'managed-image',
      contentKind: 'image',
      mimeType: 'image/png',
      originalName: 'fixture.png',
      sha256: 'a'.repeat(64),
    },
  }))
  const deps = {
    store: { workbench },
    text: { prepareStandalone, importInput },
    image: {},
    library: {
      initialize: vi.fn(async () => {}),
      managed: {
        resolve: resolveOriginal,
      },
    },
    catalog: async () => ({
      mediaModelConfigs: [
        { id: 'model', mediaKind: 'text', providerConnectionId: 'connection', upstreamModel: 'fixture' },
      ],
      providerConnections: [{ id: 'connection', providerProfileId: 'profile' }],
    }),
  } as unknown as StoryboardInvocationDependencies
  return {
    factory: new StoryboardCellInvocationFactory(deps),
    target,
    prepareStandalone,
    importInput,
    resolveOriginal,
    mediaVersion,
    get document() {
      return document
    },
    update(next: StoryboardDocument) {
      document = next
    },
    setAvailability(next: 'available' | 'missing' | 'pending') {
      mediaVersion.mediaSource.availability = next
    },
  }
}

beforeEach(() => {
  vi.mocked(resolveGenerationCatalogCapabilityForIdentity).mockReturnValue({
    providerId: 'profile',
    modelId: 'fixture',
    outputMediaKind: 'text',
    acceptedInputMediaKinds: ['image'],
  })
})

describe('Storyboard explicitly selected cross-row context', () => {
  it('uses only adopted selected content, guards its row/value and keeps unselected rows out', async () => {
    const f = fixture()
    const prepared = await f.factory.prepare(f.target)
    expect(prepared.inputSnapshot.documentText).toBe('Global context\n\nAdopted source')
    expect(JSON.stringify(prepared)).not.toContain('UNADOPTED')
    expect(JSON.stringify(prepared)).not.toContain('UNSELECTED')
    expect(prepared.dependencyGuard.rows).toEqual([
      { rowId: 'target-row', expectedRevision: 1 },
      { rowId: 'source-row', expectedRevision: 2 },
    ])
    expect(prepared.dependencyGuard.cells).toEqual([
      { cellId: 'target', expectedValueRevision: 3, expectedDraftRevision: 7 },
      { cellId: 'source', expectedValueRevision: 3 },
    ])
    f.update({ ...f.document, rows: [...f.document.rows].reverse(), columns: [...f.document.columns].reverse() })
    expect((await f.factory.prepare(f.target)).inputSnapshot).toEqual(prepared.inputSnapshot)
  })

  it('uses the explicitly adopted cross-row media slot without enabling unrelated video inputs', async () => {
    const f = fixture()
    f.update({
      ...f.document,
      cells: f.document.cells.map((cell) =>
        cell.cellId === 'target' ? { ...cell, draft: { ...cell.draft, mediaSelections: ['stable-slot'] } } : cell,
      ),
    })
    const prepared = await f.factory.prepare(f.target)
    expect(prepared.contentIds).toEqual(['managed-image'])
    expect(prepared.inputSnapshot.attachmentCount).toBe(1)
    expect(f.importInput).toHaveBeenCalledTimes(1)
    expect(prepared.dependencyGuard.cells).toContainEqual({ cellId: 'image-source', expectedValueRevision: 3 })
    expect(prepared.dependencyGuard.rows).toHaveLength(2)
  })

  it.each(['deleted-row', 'deleted-column', 'missing-cell', 'blank-value'] as const)(
    'rejects %s before requesting a runtime or resolving unrelated originals',
    async (scenario) => {
      const f = fixture()
      f.update({
        ...f.document,
        rows: f.document.rows.map((row) =>
          scenario === 'deleted-row' && row.rowId === 'source-row' ? { ...row, deletedAt: 'now' } : row,
        ),
        columns: f.document.columns.map((column) =>
          scenario === 'deleted-column' && column.columnId === 'text' ? { ...column, deletedAt: 'now' } : column,
        ),
        cells: f.document.cells
          .filter((cell) => scenario !== 'missing-cell' || cell.cellId !== 'source')
          .map((cell) =>
            scenario === 'blank-value' && cell.cellId === 'source'
              ? { ...cell, value: { kind: 'text' as const, text: '  ' } }
              : cell,
          ),
      })
      await expect(f.factory.prepare(f.target)).rejects.toMatchObject({
        code: scenario === 'deleted-column' ? 'storyboard_deleted' : 'storyboard_reference_missing',
      })
      expect(f.prepareStandalone).not.toHaveBeenCalled()
      expect(f.importInput).not.toHaveBeenCalled()
    },
  )

  it('rejects a slot identity claimed by two cells instead of selecting whichever is encountered first', async () => {
    const f = fixture()
    const original = f.document.cells.find((cell) => cell.cellId === 'image-source')
    if (!original) throw new Error('The media source fixture is missing.')
    f.update({
      ...f.document,
      cells: [
        ...f.document.cells.map((cell) =>
          cell.cellId === 'target' ? { ...cell, draft: { ...cell.draft, mediaSelections: ['stable-slot'] } } : cell,
        ),
        { ...original, cellId: 'ambiguous-source', rowId: 'unselected-row' },
      ],
    })
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_reference_missing' })
    expect(f.importInput).not.toHaveBeenCalled()
  })

  it.each(['missing', 'pending'] as const)(
    'uses a restored current original while preserving historical %s availability',
    async (availability) => {
      const f = fixture()
      f.setAvailability(availability)
      f.update({
        ...f.document,
        cells: f.document.cells.map((cell) =>
          cell.cellId === 'target' ? { ...cell, draft: { ...cell.draft, mediaSelections: ['stable-slot'] } } : cell,
        ),
      })
      const historicalVersion = structuredClone(f.mediaVersion)
      const originalDocument = structuredClone(f.document)
      const prepared = await f.factory.prepare(f.target)
      expect(prepared.contentIds).toEqual(['managed-image'])
      expect(prepared.inputSnapshot.attachmentCount).toBe(1)
      expect(f.resolveOriginal).toHaveBeenCalledWith('managed-image')
      expect(f.importInput).toHaveBeenCalledTimes(1)
      expect(prepared.dependencyGuard.cells).toContainEqual({ cellId: 'image-source', expectedValueRevision: 3 })
      expect(prepared.dependencyGuard.rows).toContainEqual({ rowId: 'source-row', expectedRevision: 2 })
      expect(f.mediaVersion).toEqual(historicalVersion)
      expect(f.document).toEqual(originalDocument)
    },
  )

  it.each(['available', 'missing', 'pending'] as const)(
    'rejects a missing current original without rewriting historical %s availability',
    async (availability) => {
      const f = fixture()
      f.setAvailability(availability)
      f.update({
        ...f.document,
        cells: f.document.cells.map((cell) =>
          cell.cellId === 'target' ? { ...cell, draft: { ...cell.draft, mediaSelections: ['stable-slot'] } } : cell,
        ),
      })
      const historicalVersion = structuredClone(f.mediaVersion)
      const originalDocument = structuredClone(f.document)
      f.resolveOriginal.mockRejectedValueOnce(Object.assign(new Error('Synthetic missing current original'), { code: 'content_missing' }))
      await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'content_missing' })
      expect(f.resolveOriginal).toHaveBeenCalledWith('managed-image')
      expect(f.importInput).not.toHaveBeenCalled()
      expect(f.prepareStandalone).not.toHaveBeenCalled()
      expect(f.mediaVersion).toEqual(historicalVersion)
      expect(f.document).toEqual(originalDocument)
    },
  )

  it('does not resolve an unscoped external cell ID or replace it with a similarly positioned local cell', async () => {
    const f = fixture()
    f.update({
      ...f.document,
      cells: f.document.cells.map((cell) =>
        cell.cellId === 'target'
          ? { ...cell, draft: { ...cell.draft, contextSelections: ['foreign-book-cell'] } }
          : cell,
      ),
    })
    await expect(f.factory.prepare(f.target)).rejects.toMatchObject({ code: 'storyboard_reference_missing' })
    expect(f.prepareStandalone).not.toHaveBeenCalled()
  })
})
