import {
  createPrimaryWorkflow,
  createStoryboardRowEdge,
  type WorkflowStoryboardSourceNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardDocument } from '../../../../../shared/workbench/storyboardContracts'
import { connectStoryboardCanvasRow } from '../../../workflow/storyboardCanvasConnections'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import { StoryboardSourceWorkflowNode, storyboardRowsForNode } from './StoryboardSourceWorkflowNode'

const state = vi.hoisted(() => ({
  document: undefined as unknown,
  error: undefined as string | undefined,
  workflow: undefined as unknown,
}))
vi.mock('./CanvasStoryboardContext', () => ({
  useCanvasStoryboard: () => ({ workflow: state.workflow, language: 'en', disabled: false }),
  useStoryboardDocument: () => ({ document: state.document, error: state.error, revision: 1 }),
}))
vi.mock('@xyflow/react', async () => ({
  Position: { Right: 'right' },
  useStoreApi: () => ({ getState: () => ({ updateNodeInternals: vi.fn() }) }),
  Handle: ({ id, isConnectable }: { id: string; isConnectable: boolean }) => {
    const { createElement } = awaitImportReact
    return createElement('span', { 'data-handle': id, 'data-connectable': String(isConnectable) })
  },
}))

import * as awaitImportReact from 'react'

const source: WorkflowStoryboardSourceNode = {
  id: 'source',
  type: 'storyboard_source',
  position: { x: 0, y: 0 },
  data: { bookId: 'book', rowScope: { kind: 'all' } },
}
const video: WorkflowVideoGenerationNode = {
  id: 'video',
  type: 'video_generation',
  position: { x: 400, y: 0 },
  data: {
    label: 'Local',
    prompt: 'Keep this draft',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'text_only',
  },
}
const document = (count: number): StoryboardDocument => ({
  book: {
    bookId: 'book',
    title: 'Source book',
    schemaVersion: 1,
    revision: 1,
    structureRevision: 1,
    defaultsRevision: 1,
    defaults: { configuration: {} },
    globalContext: '',
    createdAt: 'now',
    updatedAt: 'now',
  },
  rows: Array.from({ length: count }, (_, index) => ({
    rowId: 'row-' + index,
    bookId: 'book',
    orderKey: index,
    title: 'Shot ' + index,
    shotNumber: String(index + 1),
    revision: 1,
  })),
  columns: [],
  cells: [],
})
const graph = () => ({ ...createPrimaryWorkflow('canvas'), nodes: [source, video], edges: [] })
describe('Storyboard Canvas source presentation and editing', () => {
  it('renders all 100 stable handles together, including the last row, without virtualization', () => {
    state.document = document(100)
    state.workflow = graph()
    state.error = undefined
    const html = renderToStaticMarkup(
      createElement(StoryboardSourceWorkflowNode, { id: source.id, data: source.data, selected: true } as never),
    )
    expect(html.match(/data-handle="shot:/g) ?? []).toHaveLength(100)
    expect(html).toContain('data-handle="shot:row-99"')
    expect(html.match(/data-row-id=/g) ?? []).toHaveLength(100)
  })
  it('keeps connected missing handles mounted and restores the same identity after undelete', () => {
    const edge = createStoryboardRowEdge(source, 'row-99', 'video', 'edge'),
      doc = document(100)
    const missing = storyboardRowsForNode(source, { ...doc, rows: doc.rows.filter((row) => row.rowId !== 'row-99') }, [
      edge,
    ])
    expect(missing.find((row) => row.rowId === 'row-99')).toMatchObject({ missing: true })
    state.document = undefined
    state.error = 'deleted'
    state.workflow = { ...graph(), edges: [edge] }
    const html = renderToStaticMarkup(
      createElement(StoryboardSourceWorkflowNode, { id: source.id, data: source.data } as never),
    )
    expect(html).toContain('data-handle="shot:row-99"')
    expect(html).toContain('data-connectable="false"')
    expect(storyboardRowsForNode(source, doc, [edge]).filter((row) => row.rowId === 'row-99')).toEqual([
      { ...doc.rows[99], missing: false },
    ])
  })
  it('uses stable selected identities, not renamed or reordered titles', () => {
    const doc = document(3),
      selected = { ...source, data: { ...source.data, rowScope: { kind: 'selected' as const, rowIds: ['row-2'] } } }
    expect(
      storyboardRowsForNode(
        selected,
        { ...doc, rows: doc.rows.map((row) => ({ ...row, title: 'Renamed', orderKey: 100 - row.orderKey })) },
        [],
      ).map((row) => row.rowId),
    ).toEqual(['row-2'])
  })
  it('creates the stable row edge and ordinary reference binding without a local draft in one semantic batch', () => {
    const current = graph(),
      next = connectStoryboardCanvasRow(current, 'source', 'row-0', 'video', 'edge')
    const node = next.nodes.find((node) => node.id === 'video') as WorkflowVideoGenerationNode
    expect(node.data.storyboardInput).toEqual({
      overrides: {},
      bindingPolicyVersion: 1,
      source: { bookId: 'book', rowId: 'row-0' },
    })
    expect(Object.hasOwn(node.data.storyboardInput!, 'localDraft')).toBe(false)
    expect(node.data.prompt).toBe('Keep this draft')
    expect(node.data.generationMode).toBe('reference')
    expect(next.edges[0]).toEqual(createStoryboardRowEdge(source, 'row-0', 'video', 'edge'))
    const operations = deriveCanvasOperations(current, next)
    expect(operations.some((operation) => operation.type === 'connect_edges')).toBe(true)
    expect(operations.some((operation) => operation.type === 'replace_nodes')).toBe(true)
    expect(current.nodes[1]).toEqual(video)
  })
  it('does not transfer an obsolete local draft or old recipe overrides into a new row binding', () => {
    const current = {
      ...graph(),
      nodes: [source, { ...video, data: { ...video.data, storyboardInput: {
        source: { bookId: 'old-book', rowId: 'old-row' },
        overrides: { prompt: { mode: 'replace' as const, text: 'Old recipe' } },
        localDraft: { ...video.data, prompt: 'Historical local draft' },
      } } }],
    }
    const next = connectStoryboardCanvasRow(current, 'source', 'row-2', 'video', 'edge')
    const target = next.nodes.find((node) => node.id === 'video') as WorkflowVideoGenerationNode
    expect(target.data.storyboardInput).toEqual({
      overrides: {},
      bindingPolicyVersion: 1,
      source: { bookId: 'book', rowId: 'row-2' },
    })
    expect(target.data.prompt).toBe('Keep this draft')
    expect((current.nodes[1] as WorkflowVideoGenerationNode).data.storyboardInput?.localDraft?.prompt).toBe('Historical local draft')
  })
  it('rejects another shot, ordinary input mixing and specialized edit targets without partial mutation', () => {
    const first = connectStoryboardCanvasRow(graph(), 'source', 'row-0', 'video', 'edge')
    expect(() => connectStoryboardCanvasRow(first, 'source', 'row-1', 'video', 'another')).toThrow()
    const editing = {
      ...graph(),
      nodes: [source, { ...video, data: { ...video.data, generationMode: 'edit' as const } }],
    }
    expect(() => connectStoryboardCanvasRow(editing, 'source', 'row-0', 'video', 'edge')).toThrow()
    expect(editing.edges).toHaveLength(0)
  })
})
