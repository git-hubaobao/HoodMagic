import { describe, expect, it } from 'vitest'
import { invertCanvasOperations, rebaseCanvasOperations, reduceCanvasOperations } from './canvasOperations'
import type { WorkflowDocument, WorkflowVideoGenerationNode } from './shared/types/workflow'
import { createPrimaryWorkflow, sanitizeWorkflowDocument, validateWorkflowConnection } from './workflow'
import { sanitizeWorkflowEdge } from './workflowEdge'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'
import {
  createStoryboardRowEdge,
  createStoryboardVideosOperations,
  sanitizeStoryboardOverrides,
  sanitizeStoryboardSourceData,
  storyboardRowIdFromHandle,
  storyboardShotHandle,
  type WorkflowStoryboardSourceNode,
} from './workflowStoryboard'

const source: WorkflowStoryboardSourceNode = {
  id: 'storyboard-source',
  type: 'storyboard_source',
  position: { x: 0, y: 0 },
  data: { bookId: 'book', rowScope: { kind: 'all' } },
}
const video = (id = 'video'): WorkflowVideoGenerationNode => ({
  id,
  type: 'video_generation',
  position: { x: 400, y: 0 },
  data: {
    label: 'Video',
    labelMode: 'default',
    prompt: 'local draft',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'text_only',
  },
})
const base = (): WorkflowDocument => ({ ...createPrimaryWorkflow('canvas'), nodes: [source, video()], edges: [] })
describe('storyboard graph contract', () => {
  it('uses strict stable row handles and never derives them from position/title', () => {
    expect(storyboardShotHandle('row:one')).toBe('shot:row:one')
    expect(storyboardRowIdFromHandle('shot:row:one')).toBe('row:one')
    for (const value of ['shot:', 'shot: x', 'shot:x\n', 'image', null])
      expect(storyboardRowIdFromHandle(value)).toBeUndefined()
  })
  it('validates source scopes and refuses copied book/cell/cache authorities', () => {
    expect(sanitizeStoryboardSourceData(source.data)).toEqual(source.data)
    expect(sanitizeStoryboardSourceData({ ...source.data, rows: [] })).toBeUndefined()
    expect(
      sanitizeStoryboardSourceData({ bookId: 'book', rowScope: { kind: 'selected', rowIds: ['r', 'r'] } }),
    ).toBeUndefined()
    expect(sanitizeWorkflowNodeValue(source)).toEqual({ node: source })
  })
  it('round-trips source, target local draft and exact edge without synthetic media aliases', () => {
    const operations = createStoryboardVideosOperations(source, [{ rowId: 'r1', node: video('new'), edgeId: 'edge' }])
    const workflow = reduceCanvasOperations({ ...base(), nodes: [source] }, operations).workflow
    const parsed = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(workflow)))
    expect(parsed?.nodes.find((node) => node.id === 'storyboard-source')).toEqual(source)
    expect(parsed?.edges[0]).toEqual(createStoryboardRowEdge(source, 'r1', 'new', 'edge'))
    const node = parsed?.nodes.find((node) => node.id === 'new')
    expect(node?.type === 'video_generation' && node.data.storyboardInput?.source).toEqual({bookId:'book',rowId:'r1'})
    expect(node?.type === 'video_generation' && node.data.generationMode).toBe('reference')
    expect(node?.type === 'video_generation' && node.data.storyboardInput?.localDraft).toBeUndefined()
    expect(JSON.stringify(parsed)).not.toContain('generation_artifact')
  })
  it('requires all three shot discriminants and rejects input roles, order or foreign book', () => {
    const edge = createStoryboardRowEdge(source, 'r1', 'video', 'edge')
    expect(sanitizeWorkflowEdge(edge)).toEqual(edge)
    for (const patch of [
      { sourceHandle: 'image' },
      { targetHandle: 'referenceImages' },
      { order: 1 },
      { inputRole: 'first_frame' },
      { binding: { ...edge.binding, rowId: 'r2' } },
    ])
      expect(sanitizeWorkflowEdge({ ...edge, ...patch })).toBeUndefined()
    expect(
      validateWorkflowConnection(base(), {
        ...edge,
        binding: {
          mode: 'storyboard_row',
          sourceNodeId: source.id,
          bookId: 'foreign',
          rowId: 'r1',
          policy: 'follow_latest',
        },
      }).ok,
    ).toBe(false)
  })
  it('permits one row to drive many targets but never two rows into one target', () => {
    const workflow = {
      ...base(),
      nodes: [source, video(), video('other')],
      edges: [createStoryboardRowEdge(source, 'r1', 'video', 'first')],
    }
    expect(validateWorkflowConnection(workflow, createStoryboardRowEdge(source, 'r1', 'other', 'second')).ok).toBe(true)
    expect(validateWorkflowConnection(workflow, createStoryboardRowEdge(source, 'r2', 'video', 'second')).ok).toBe(
      false,
    )
  })
  it('accepts ordinary prompt context while rejecting frame inputs, edit/extend and retained recipes', () => {
    const edge = createStoryboardRowEdge(source, 'r1', 'video', 'edge')
    for (const data of [
      { generationMode: 'edit' },
      { generationMode: 'extend' },
      { frameInputs: { version: 1, slots: [{ role: 'first_frame' }] } },
      { storyboardInput: { overrides: {}, retainedSnapshotId: 'saved' } },
    ]) {
      const workflow = {
        ...base(),
        nodes: [source, { ...video(), data: { ...video().data, ...data } }],
      } as WorkflowDocument
      expect(validateWorkflowConnection(workflow, edge).ok).toBe(false)
    }
    const withPrompt = {
      ...base(),
      nodes: [
        ...base().nodes,
        { id: 'p', type: 'prompt' as const, position: { x: 0, y: 0 }, data: { label: 'P', text: 'text' } },
      ],
      edges: [
        {
          id: 'text',
          sourceNodeId: 'p',
          sourceHandle: 'text' as const,
          targetNodeId: 'video',
          targetHandle: 'prompt' as const,
          order: 0,
        },
      ],
    }
    expect(validateWorkflowConnection(withPrompt, edge).ok).toBe(true)
  })
  it('accepts ordinary media references alongside one live shot without changing source identity',()=>{
    const workflow={...base(),nodes:[source,{...video(),data:{...video().data,generationMode:'reference'}},{id:'image',type:'image_asset' as const,position:{x:0,y:0},data:{name:'Image',assetId:'asset',assetUrl:'local://image',namespace:'hoodmagic',status:'Active'}}],edges:[createStoryboardRowEdge(source,'r1','video','shot')] } as WorkflowDocument
    const media={id:'extra',sourceNodeId:'image',sourceHandle:'image' as const,targetNodeId:'video',targetHandle:'referenceImages' as const,order:0,binding:{mode:'asset' as const,sourceNodeId:'image',assetId:'asset'}}
    expect(validateWorkflowConnection(workflow,media).ok).toBe(true)
    expect(validateWorkflowConnection({...workflow,edges:[...workflow.edges,media]},workflow.edges[0]!).ok).toBe(true)
    expect(workflow.edges[0]!.binding).toMatchObject({bookId:'book',rowId:'r1'})
  })
  it('allows the empty frame container created by the ordinary video factory', () => {
    const workflow = {
      ...base(),
      nodes: [source, { ...video(), data: { ...video().data, frameInputs: { version: 1 as const, slots: [] } } }],
    }
    expect(validateWorkflowConnection(workflow, createStoryboardRowEdge(source, 'r1', 'video', 'edge')).ok).toBe(true)
  })
  it('creates a whole row batch in one reversible command with no partial graph', () => {
    const workflow = { ...base(), nodes: [source] }
    const operations = createStoryboardVideosOperations(source, [
      { rowId: 'r1', node: video('v1'), edgeId: 'e1' },
      { rowId: 'r2', node: video('v2'), edgeId: 'e2' },
    ])
    const result = reduceCanvasOperations(workflow, operations)
    expect(result.workflow.nodes).toHaveLength(3)
    expect(result.workflow.edges).toHaveLength(2)
    const inverse = rebaseCanvasOperations(result.workflow, workflow, invertCanvasOperations(workflow, operations))
    expect(reduceCanvasOperations(result.workflow, inverse).workflow).toEqual(workflow)
    const redo = rebaseCanvasOperations(workflow, result.workflow, invertCanvasOperations(result.workflow, inverse))
    expect(reduceCanvasOperations(workflow, redo).workflow).toEqual(result.workflow)
    expect(reduceCanvasOperations(result.workflow, invertCanvasOperations(workflow, operations)).workflow).toEqual(
      workflow,
    )
    expect(() =>
      createStoryboardVideosOperations(source, [
        { rowId: 'r', node: video('v1'), edgeId: 'e1' },
        { rowId: 'r', node: video('v2'), edgeId: 'e2' },
      ]),
    ).toThrow()
    expect(workflow.nodes).toHaveLength(1)
  })
  it('clears source inputs on deletion and permits an exact undo', () => {
    const draft = video()
    const target = {
      ...draft,
      data: {
        ...draft.data,
        storyboardInput: { overrides: { configuration: { generateAudio: false, seed: 0 } }, localDraft: draft.data },
      },
    }
    const original = {
      ...base(),
      nodes: [source, target],
      edges: [createStoryboardRowEdge(source, 'r1', target.id, 'edge')],
    }
    const operations = [{ type: 'remove_nodes' as const, nodeIds: [source.id] }]
    const deleted = reduceCanvasOperations(original, operations)
    expect(deleted.workflow.edges).toEqual([])
    const surviving = deleted.workflow.nodes[0] as WorkflowVideoGenerationNode
    expect(surviving.data.storyboardInput).toBeUndefined()
    expect(surviving.data.prompt).toBe('')
    expect(sanitizeWorkflowDocument(JSON.parse(JSON.stringify(deleted.workflow)))?.nodes).toEqual(
      deleted.workflow.nodes,
    )
    expect(reduceCanvasOperations(deleted.workflow, invertCanvasOperations(original, operations)).workflow).toEqual(
      original,
    )
    expect(
      sanitizeWorkflowNodeValue({
        ...surviving,
        data: {
          ...surviving.data,
          storyboardInput: {
            ...surviving.data.storyboardInput,
            source: { bookId: 'book', rowId: 'r1', path: 'C:/private' },
          },
        },
      }),
    ).toEqual({ code: 'invalid_node' })
  })
  it('whitelists override semantics and preserves explicit disabled/replace/append', () => {
    const override = {
      configuration: { durationSeconds: 8, generateAudio: false },
      disabledParameters: ['seed'],
      prompt: { mode: 'append', text: 'extra' },
    }
    expect(sanitizeStoryboardOverrides(override)).toEqual(override)
    expect(sanitizeStoryboardOverrides({ configuration: { providerUrl: 'https://example.test' } })).toBeUndefined()
    expect(sanitizeStoryboardOverrides({ references: [] })).toBeUndefined()
    expect(sanitizeStoryboardOverrides({ prompt: { mode: 'merge', text: 'x' } })).toBeUndefined()
  })
})
