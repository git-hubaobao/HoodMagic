import {
  createPrimaryWorkflow,
  createStoryboardRowEdge,
  type WorkflowStoryboardSourceNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { migrateCanvasStoryboardBindings } from './CanvasStoryboardBindingMigration'

const source: WorkflowStoryboardSourceNode = {
  id: 'source',
  type: 'storyboard_source',
  position: { x: 0, y: 0 },
  data: { bookId: 'book', rowScope: { kind: 'all' } },
}
const node = (modelConfigId?: string): WorkflowVideoGenerationNode => ({
  id: 'video',
  type: 'video_generation',
  position: { x: 400, y: 0 },
  data: {
    label: 'Video',
    prompt: 'original local',
    ratio: '16:9',
    resolution: '720p',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'text_only',
    ...(modelConfigId ? { modelConfigId } : {}),
    storyboardInput: { overrides: {} },
  },
})
const book: StoryboardDocument = {
  book: {
    bookId: 'book',
    title: 'Legacy',
    schemaVersion: 1,
    revision: 1,
    structureRevision: 1,
    defaultsRevision: 1,
    defaults: { configuration: { modelConfigId: 'legacy-model', mode: 'first_frame' } },
    globalContext: '',
    createdAt: 'now',
    updatedAt: 'now',
  },
  rows: [],
  columns: [],
  cells: [],
}
const graph = (video: WorkflowVideoGenerationNode) => ({
  ...createPrimaryWorkflow('canvas'),
  nodes: [source, video],
  edges: [createStoryboardRowEdge(source, 'row', video.id, 'edge')],
})
describe('Main forward storyboard target binding migration', () => {
  it('moves an available legacy model into the visible target once and preserves its original local draft', async () => {
    const original = graph(node()),
      get = vi.fn(async () => book)
    const migrated = await migrateCanvasStoryboardBindings(original, get, (id) => id === 'legacy-model')
    expect(migrated.nodes[1]).toMatchObject({
      data: {
        modelConfigId: 'legacy-model',
        generationMode: 'reference',
        storyboardInput: {
          bindingPolicyVersion: 1,
          localDraft: { prompt: 'original local', generationMode: 'text_only' },
        },
      },
    })
    expect(original.nodes[1]).toEqual(node())
    expect(migrated.edges).toBe(original.edges)
    expect(await migrateCanvasStoryboardBindings(migrated, get, () => true)).toBe(migrated)
    expect(get).toHaveBeenCalledOnce()
  })
  it('keeps an existing target model and never replaces an unavailable model with a different default', async () => {
    const get = vi.fn(async () => book),
      explicit = await migrateCanvasStoryboardBindings(graph(node('chosen')), get, () => true)
    expect(explicit.nodes[1]).toMatchObject({ data: { modelConfigId: 'chosen', generationMode: 'reference' } })
    expect(get).not.toHaveBeenCalled()
    const missing = await migrateCanvasStoryboardBindings(graph(node()), get, () => false)
    expect((missing.nodes[1] as WorkflowVideoGenerationNode).data.modelConfigId).toBeUndefined()
    expect((missing.nodes[1] as WorkflowVideoGenerationNode).data.storyboardInput?.bindingPolicyVersion).toBe(1)
  })
  it('resolves an old row model override and preserves retained historical inputs verbatim', async () => {
    const draft = emptyStoryboardDraft(),
      legacy = {
        ...book,
        columns: [
          {
            columnId: 'model',
            bookId: 'book',
            title: 'Old',
            kind: 'model' as const,
            binding: { kind: 'parameter' as const, parameterKey: 'modelConfigId' as const },
            revision: 1,
            options: [],
            generationDefaults: draft,
          },
        ],
        cells: [
          {
            bookId: 'book',
            rowId: 'row',
            columnId: 'model',
            cellId: 'model-cell',
            value: { kind: 'scalar' as const, value: 'row-model' },
            draft,
            valueRevision: 1,
            draftRevision: 1,
            revision: 1,
          },
        ],
      }
    const migrated = await migrateCanvasStoryboardBindings(
      graph(node()),
      async () => legacy,
      (id) => id === 'row-model',
    )
    expect(migrated.nodes[1]).toMatchObject({ data: { modelConfigId: 'row-model' } })
    const historical = node()
    historical.data.storyboardInput = { overrides: {}, retainedSnapshotId: 'frozen' }
    const frozen = { ...graph(historical), edges: [] }
    expect(await migrateCanvasStoryboardBindings(frozen, vi.fn(), () => true)).toBe(frozen)
  })
  it('migrates only an available effective override and never substitutes the book model for cleared or disabled overrides', async () => {
    const get = vi.fn(async () => book)
    const available = node()
    available.data.storyboardInput = { overrides: { configuration: { modelConfigId: 'override-model' } } }
    const migrated = await migrateCanvasStoryboardBindings(graph(available), get, (id) => id === 'override-model')
    expect(migrated.nodes[1]).toMatchObject({ data: { modelConfigId: 'override-model' } })
    for (const overrides of [
      { configuration: { modelConfigId: 'missing-override' } },
      { configuration: { modelConfigId: null } },
      { disabledParameters: ['modelConfigId'] as const },
    ]) {
      const current = node()
      current.data.storyboardInput = { overrides }
      const result = await migrateCanvasStoryboardBindings(graph(current), get, (id) => id === 'legacy-model')
      expect((result.nodes[1] as WorkflowVideoGenerationNode).data.modelConfigId).toBeUndefined()
      expect((result.nodes[1] as WorkflowVideoGenerationNode).data.storyboardInput?.localDraft?.generationMode).toBe('text_only')
    }
    expect(get).not.toHaveBeenCalled()
  })
  it('reads one shared book once while migrating several bound targets', async () => {
    const first = node(), second = { ...node(), id: 'video-2' }, get = vi.fn(async () => book)
    const workflow = { ...graph(first), nodes: [source, first, second], edges: [
      createStoryboardRowEdge(source, 'row', first.id, 'first-edge'),
      createStoryboardRowEdge(source, 'other-row', second.id, 'second-edge'),
    ] }
    const migrated = await migrateCanvasStoryboardBindings(workflow, get, () => true)
    expect(migrated.nodes.slice(1).every((item) => item.type === 'video_generation' && item.data.modelConfigId === 'legacy-model')).toBe(true)
    expect(get).toHaveBeenCalledOnce()
  })
})
