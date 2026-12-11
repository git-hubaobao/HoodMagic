import { describe, expect, it } from 'vitest'
import { createPrimaryWorkflow } from './workflowDocument'
import { hasSameWorkflowPersistedContent, sourceJsonValueEqual } from './workflowGraph'

describe('shared source JSON equality', () => {
  it('ignores nested object key order, not array order', () => {
    expect(sourceJsonValueEqual(
      { nodes: [{ id: 'V1', data: { enabled: false, seed: 0 } }], version: 1 },
      { version: 1, nodes: [{ data: { seed: 0, enabled: false }, id: 'V1' }] },
    )).toBe(true)
    expect(sourceJsonValueEqual(['V1', 'V2'], ['V2', 'V1'])).toBe(false)
  })
  it.each([
    [{ seed: 0 }, { seed: -1 }],
    [{ enabled: false }, { enabled: true }],
    [{ value: 0 }, {}],
    [{ value: null }, {}],
    [{ value: '' }, {}],
    [[1, 2], [1]],
    [[1], { 0: 1 }],
    [new Array(1), [undefined]],
    [{ value: 1 }, { value: '1' }],
  ])('retains explicit fields, values, types and array positions (%#)', (left, right) => {
    expect(sourceJsonValueEqual(left, right)).toBe(false)
  })
  it('matches JSON omission of undefined object properties, without conflating explicit values or array slots', () => {
    const draft = { data: { seed: undefined, enabled: false, count: 0, randomSeed: -1, source: null } }
    const saved: unknown = JSON.parse(JSON.stringify(draft))
    expect(sourceJsonValueEqual(draft, saved)).toBe(true)
    expect(sourceJsonValueEqual(saved, draft)).toBe(true)
    expect(sourceJsonValueEqual({ seed: 0 }, { seed: undefined })).toBe(false)
    expect(sourceJsonValueEqual({ source: null }, { source: undefined })).toBe(false)
    expect(sourceJsonValueEqual([undefined], [null])).toBe(false)
    expect(sourceJsonValueEqual([undefined], [])).toBe(false)
  })
})

describe('one persisted-content rule for Main recovery and Renderer autosave', () => {
  it('includes disconnected archive records in content equality and therefore recovery confirmation', () => {
    const saved = createPrimaryWorkflow('archive-recovery')
    const newer = { ...saved, archivedEdges: [{ ...saved.edges[0]!, id: 'retained-gap', sourceNodeId: 'missing-source' }] }
    expect(hasSameWorkflowPersistedContent(saved, newer, { includeViewport: true })).toBe(false)
    expect(hasSameWorkflowPersistedContent(newer, JSON.parse(JSON.stringify(newer)), { includeViewport: true })).toBe(true)
  })
  it('ignores only Main-managed metadata; recovery additionally retains viewport intent', () => {
    const draft = createPrimaryWorkflow('shared-recovery', '2026-10-05T07:58:40.836Z')
    const current = {
      ...structuredClone(draft), revision: 6, updatedAt: '2026-10-05T07:58:43.662Z',
      appliedCanvasCommands: [{
        commandId: 'main-ack', graphRevision: 6, changedNodeIds: [], changedEdgeIds: [], appliedAt: draft.updatedAt,
      }],
    }
    expect(hasSameWorkflowPersistedContent(current, draft)).toBe(true)
    expect(hasSameWorkflowPersistedContent(current, draft, { includeViewport: true })).toBe(true)
    current.viewport.zoom = 2
    expect(hasSameWorkflowPersistedContent(current, draft)).toBe(true)
    expect(hasSameWorkflowPersistedContent(current, draft, { includeViewport: true })).toBe(false)
  })
  it('does not treat JSON-omitted optional draft properties as another unsaved Canvas intent', () => {
    const draft = createPrimaryWorkflow('shared-optional-draft', '2026-10-05T07:58:40.836Z')
    const node = draft.nodes.find((item) => item.type === 'video_generation')
    if (node?.type !== 'video_generation') throw new Error('Video fixture is missing.')
    node.data.seed = undefined
    const saved: typeof draft = JSON.parse(JSON.stringify(draft))
    expect(hasSameWorkflowPersistedContent(draft, saved)).toBe(true)
    expect(hasSameWorkflowPersistedContent(draft, saved, { includeViewport: true })).toBe(true)
  })
})
