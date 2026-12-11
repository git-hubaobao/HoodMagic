import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { StoryboardChangedEvent, StoryboardShotPreview } from '../../../shared/workbench/storyboardContracts'
import { StoryboardDependencyIndex } from './StoryboardDependencyIndex'

const graph = (id = 'graph', count = 100, revision = 1): WorkflowDocument =>
  ({
    id,
    revision,
    nodes: [
      { id: 'source', type: 'storyboard_source', data: { bookId: 'book', rowScope: { kind: 'all' } } },
      ...Array.from({ length: count }, (_, i) => ({
        id: 'target' + i,
        type: 'video_generation',
        data: {
          storyboardInput: {
            overrides:
              i === 0 ? { configuration: { generateAudio: false, seed: 0 }, disabledParameters: ['aspectRatio'] } : {},
          },
        },
      })),
    ],
    edges: Array.from({ length: count }, (_, i) => ({
      id: 'edge' + i,
      sourceNodeId: 'source',
      sourceHandle: 'shot:row' + i,
      targetNodeId: 'target' + i,
      targetHandle: 'shotInput',
      binding: { mode: 'storyboard_row', bookId: 'book', rowId: 'row' + i, policy: 'follow_latest' },
    })),
  }) as unknown as WorkflowDocument
const event = (sequence: number, patch: Partial<StoryboardChangedEvent> = {}): StoryboardChangedEvent => ({
  bookId: 'book',
  sequence,
  operationId: 'op' + sequence,
  changedRowIds: ['row8'],
  changedColumnIds: [],
  changedCellIds: [],
  structureChanged: false,
  effectiveInputsMayHaveChanged: true,
  ...patch,
})
const projection = (rowId = 'row8'): StoryboardShotPreview => ({
  bookId: 'book',
  rowId,
  state: 'ready',
  prompt: 'frozen',
  configuration: {},
  references: [],
  segments: [],
  diagnostics: [],
  contextToken: 'token',
  semanticHash: 'hash',
})
describe('Main storyboard reverse dependencies', () => {
  it('rebuilds multiple graphs and invalidates only one row without mutating graphs or other projections', () => {
    const index = new StoryboardDependencyIndex(),
      a = graph(),
      b = graph('second', 10),
      before = JSON.stringify(a)
    index.updateWorkflow(a)
    index.updateWorkflow(b)
    expect(index.project('graph', 'target8', index.capture('graph', 'target8'), projection())).toBe(true)
    expect(index.project('graph', 'target9', index.capture('graph', 'target9'), projection('row9'))).toBe(true)
    expect(index.invalidate(event(1))).toEqual([
      { workflowId: 'graph', nodeId: 'target8', bookId: 'book', rowId: 'row8' },
      { workflowId: 'second', nodeId: 'target8', bookId: 'book', rowId: 'row8' },
    ])
    expect(index.projection('graph', 'target8')).toBeUndefined()
    expect(index.projection('graph', 'target9')?.semanticHash).toBe('hash')
    expect(JSON.stringify(a)).toBe(before)
  })
  it('preserves explicit false, zero and disabled overrides for exact default-only changes', () => {
    const index = new StoryboardDependencyIndex()
    index.updateWorkflow(graph())
    const changed = index.invalidate(
      event(1, {
        changedRowIds: [],
        defaultChanges: { configurationKeys: ['generateAudio', 'seed', 'aspectRatio'], globalContextChanged: false },
      }),
    )
    expect(changed).toHaveLength(99)
    expect(changed.some((t) => t.nodeId === 'target0')).toBe(false)
    expect(
      index.invalidate(
        event(2, { changedRowIds: [], defaultChanges: { configurationKeys: [], globalContextChanged: false } }),
      ),
    ).toEqual([])
    expect(
      index.invalidate(
        event(3, { changedRowIds: [], defaultChanges: { configurationKeys: [], globalContextChanged: true } }),
      ),
    ).toHaveLength(100)
  })
  it('gap refreshes the book despite default precision and ignores late and duplicate events', () => {
    const index = new StoryboardDependencyIndex()
    index.updateWorkflow(graph())
    expect(index.invalidate(event(20))).toHaveLength(1)
    expect(
      index.invalidate(
        event(22, {
          effectiveInputsMayHaveChanged: false,
          defaultChanges: { configurationKeys: [], globalContextChanged: false },
        }),
      ),
    ).toHaveLength(100)
    expect(index.invalidate(event(21))).toEqual([])
    expect(index.invalidate(event(22))).toEqual([])
    expect(index.invalidate(event(23, { effectiveInputsMayHaveChanged: false }))).toEqual([])
  })
  it('removes deleted graph references, rejects old graph reads and late projection results', () => {
    const index = new StoryboardDependencyIndex(),
      a = graph()
    index.updateWorkflow(a)
    const old = index.capture('graph', 'target8')
    index.invalidate(event(1))
    expect(index.project('graph', 'target8', old, projection())).toBe(false)
    index.updateWorkflow({ ...a, revision: 2, edges: [] })
    index.updateWorkflow(a)
    expect(index.capture('graph', 'target8')).toBeUndefined()
    index.updateWorkflow({ ...a, revision: 3 })
    expect(index.project('graph', 'target8', old, projection())).toBe(false)
    index.removeWorkflow('graph')
    expect(index.invalidate(event(2))).toEqual([])
  })
  it('rebuilds from persisted graph data after restart without persisting derived projections', () => {
    const first = new StoryboardDependencyIndex(),
      saved = graph()
    first.updateWorkflow(saved)
    first.project('graph', 'target8', first.capture('graph', 'target8'), projection())
    const restarted = new StoryboardDependencyIndex()
    restarted.updateWorkflow(JSON.parse(JSON.stringify(saved)))
    expect(restarted.projection('graph', 'target8')).toBeUndefined()
    expect(restarted.invalidate(event(1))).toHaveLength(1)
  })
})
