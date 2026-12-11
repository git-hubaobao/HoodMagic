import {
  createPrimaryWorkflow,
  createStoryboardRowEdge,
  type WorkflowDocument,
  type WorkflowStoryboardSourceNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { StoryboardChangedEvent } from '../../../../../shared/workbench/storyboardContracts'
import {
  affectedStoryboardTargetIds,
  createStoryboardEventSequence,
  storyboardEventAffectsRow,
} from './storyboardEventInvalidation'

const source: WorkflowStoryboardSourceNode = {
  id: 'source',
  type: 'storyboard_source',
  position: { x: 0, y: 0 },
  data: { bookId: 'book', rowScope: { kind: 'all' } },
}
const graph: WorkflowDocument = {
  ...createPrimaryWorkflow('canvas'),
  nodes: [source],
  edges: Array.from({ length: 100 }, (_, i) => createStoryboardRowEdge(source, 'row-' + i, 'video-' + i, 'edge-' + i)),
}
const event = (patch: Partial<StoryboardChangedEvent> = {}): StoryboardChangedEvent => ({
  bookId: 'book',
  sequence: 1,
  operationId: 'event',
  changedRowIds: ['row-37'],
  changedColumnIds: [],
  changedCellIds: [],
  structureChanged: false,
  effectiveInputsMayHaveChanged: true,
  ...patch,
})
describe('row-scoped storyboard invalidation', () => {
  it('resynchronizes on sequence gaps and ignores duplicates or late events', () => {
    const accept = createStoryboardEventSequence()
    expect(accept(event({ sequence: 5 }))?.changedRowIds).toEqual(['row-37'])
    expect(accept(event({ sequence: 7, effectiveInputsMayHaveChanged: false }))?.changedRowIds).toEqual([])
    expect(accept(event({ sequence: 7 }))).toBeUndefined()
    expect(accept(event({ sequence: 6 }))).toBeUndefined()
    expect(accept(event({ sequence: 8 }))?.changedRowIds).toEqual(['row-37'])
  })
  it('invalidates only exact row consumers among 100 targets, with fan-out deduplicated', () => {
    expect(affectedStoryboardTargetIds(graph, event())).toEqual(['video-37'])
    const fanout = { ...graph, edges: [...graph.edges, createStoryboardRowEdge(source, 'row-37', 'second', 'fanout')] }
    expect(affectedStoryboardTargetIds(fanout, event())).toEqual(['video-37', 'second'])
  })
  it('does not recompile presentation-only, unrelated-book or unrelated-row updates', () => {
    expect(affectedStoryboardTargetIds(graph, event({ effectiveInputsMayHaveChanged: false }))).toEqual([])
    expect(affectedStoryboardTargetIds(graph, event({ bookId: 'other' }))).toEqual([])
    expect(storyboardEventAffectsRow(event(), 'book', 'row-1')).toBe(false)
  })
  it('ignores overwritten default fields without confusing false, zero, null or disabled with inheritance', () => {
    const changes = event({
      changedRowIds: [],
      defaultChanges: { configurationKeys: ['generateAudio', 'seed', 'durationSeconds'], globalContextChanged: false },
    })
    expect(
      storyboardEventAffectsRow(changes, 'book', 'row', {
        configuration: { generateAudio: false, seed: 0, durationSeconds: null },
      }),
    ).toBe(false)
    expect(
      storyboardEventAffectsRow(changes, 'book', 'row', {
        disabledParameters: ['generateAudio', 'seed', 'durationSeconds'],
      }),
    ).toBe(false)
    expect(
      storyboardEventAffectsRow(changes, 'book', 'row', { configuration: { generateAudio: false, seed: 0 } }),
    ).toBe(true)
    expect(storyboardEventAffectsRow(changes, 'book', 'row')).toBe(true)
  })
  it('refreshes inherited global text but not an explicitly replaced prompt', () => {
    const changes = event({ changedRowIds: [], defaultChanges: { configurationKeys: [], globalContextChanged: true } })
    expect(storyboardEventAffectsRow(changes, 'book', 'row', { prompt: { mode: 'replace', text: '' } })).toBe(false)
    expect(storyboardEventAffectsRow(changes, 'book', 'row', { prompt: { mode: 'append', text: '' } })).toBe(true)
    expect(
      storyboardEventAffectsRow(
        event({ changedRowIds: [], defaultChanges: { configurationKeys: [], globalContextChanged: false } }),
        'book',
        'row',
      ),
    ).toBe(false)
  })
  it('uses exact Main owner projections for targets without suppressing source summaries', () => {
    const precise = event({ affectedCanvasTargets: [] })
    expect(affectedStoryboardTargetIds(graph, precise)).toEqual([])
    expect(storyboardEventAffectsRow(precise, 'book', 'row-37')).toBe(true)
    expect(
      affectedStoryboardTargetIds(
        graph,
        event({ affectedCanvasTargets: [{ workflowId: 'other', nodeId: 'video-37' }] }),
      ),
    ).toEqual([])
    expect(
      affectedStoryboardTargetIds(
        graph,
        event({ affectedCanvasTargets: [{ workflowId: graph.id, nodeId: 'video-37' }] }),
      ),
    ).toEqual(['video-37'])
  })
  it('discards both precise projections on a gap so missing events cannot be filtered out', () => {
    const accept = createStoryboardEventSequence()
    accept(event({ sequence: 10 }))
    const recovered = accept(
      event({
        sequence: 12,
        affectedCanvasTargets: [],
        defaultChanges: { configurationKeys: [], globalContextChanged: false },
      }),
    )!
    expect(recovered).not.toHaveProperty('affectedCanvasTargets')
    expect(recovered).not.toHaveProperty('defaultChanges')
    expect(affectedStoryboardTargetIds(graph, recovered)).toHaveLength(100)
  })
  it('refreshes every row after column rebinding even if only some cell values changed', () => {
    const converted = event({ structureChanged: true, changedColumnIds: ['column'], changedRowIds: ['row-37'] })
    expect(affectedStoryboardTargetIds(graph, converted)).toHaveLength(100)
    expect(affectedStoryboardTargetIds(graph, { ...converted, bookId: 'other' })).toEqual([])
    expect(affectedStoryboardTargetIds(graph, { ...converted, affectedCanvasTargets: [{ workflowId: graph.id, nodeId: 'video-2' }] })).toEqual(['video-2'])
  })
  it('invalidates all matching rows for global semantic/default changes', () => {
    expect(affectedStoryboardTargetIds(graph, event({ changedRowIds: [], structureChanged: true }))).toHaveLength(100)
  })
})
