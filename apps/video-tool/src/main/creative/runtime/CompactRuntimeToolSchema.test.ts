import { createHash } from 'node:crypto'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { describe, expect, it } from 'vitest'
import { creativeGoalProposalSchema } from '../../../shared/nativeTools/goalSchema'
import { nativeCanvasCreateNodesSchema } from '../../../shared/nativeTools/canvasContract'
import { nativeCanvasOperationsInputSchema, validateNativeCanvasOperations } from '../tools/NativeCanvasInputSchemas'
import { createNativeCanvasNodes } from '../tools/NativeCanvasCreation'
import { nativeCanvasTestCatalog } from '../tools/NativeCanvasTestFixtures'
import { compactRuntimeToolSchema } from './CompactRuntimeToolSchema'

type Json = Record<string, unknown>
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8')
const validator = (schema: Json) => new AjvJsonSchemaValidator().getValidator(schema)
const repeated = { type: 'object', properties: { title: { type: 'string', minLength: 1, maxLength: 120, description: 'The complete editable title is retained in the schema projection.' }, count: { type: 'integer', minimum: 1, maximum: 64 } }, required: ['title', 'count'], additionalProperties: false }
const pair = () => ({ type: 'object', properties: { first: repeated, second: repeated }, required: ['first', 'second'], additionalProperties: false })
const proposal = (requirement: Json): Json => ({ purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'target', kind: 'canvas_node', source: 'created' }], requirements: [{ id: 'requirement', ...requirement }] })
const vector = [0, 0, 0], quaternion = [0, 0, 0, 1]
const goals: Json[] = [
  { kind: 'canvas_graph', targetSlot: 'target', exact: true, nodes: [{ key: 'prompt', type: 'prompt', data: { text: 'Editable prompt' } }], edges: [] },
  { kind: 'storyboard_grid', targetSlot: 'target', rowCount: 1, columns: [{ kind: 'text', bindingKind: 'record_only' }], cells: [{ row: 0, column: 0, valueKind: 'text', text: 'Editable shot' }] },
  { kind: 'director_structure', targetSlot: 'target', fps: 24, frameCount: 24, objects: [{ kind: 'box', visible: true, position: vector, quaternion, scale: [1, 1, 1], positionKeys: [{ frame: 0, position: vector }] }], cameras: [{ keyframes: [{ frame: 0, position: vector, quaternion, target: vector, focalLengthMm: 50 }] }], shots: [{ cameraIndex: 0, firstFrame: 0, lastFrame: 23 }] },
  { kind: 'animation_structure', targetSlot: 'target', width: 640, height: 360, fps: 24, frameCount: 24, layers: [{ kind: 'text', text: 'Editable title', visible: true, startFrame: 0, endFrame: 23, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, keyframes: { x: [{ frame: 0, value: 0, easing: 'linear' }] } }], audio: [] },
  { kind: 'text_exact', targetSlot: 'target', text: 'Exact text' },
  { kind: 'task_terminal', sourceSlot: 'target' },
  { kind: 'originals', sourceSlot: 'target', count: 1 },
  { kind: 'adopted', sourceSlot: 'target', candidateIndex: 0, targetSlot: 'target' },
  { kind: 'observed', sourceSlot: 'target', candidateIndex: 0, modality: 'image', review: 'model', frameTimesMs: [0] },
]

function equivalent(schema: Json, positives: unknown[], negatives: unknown[]) {
  const compact = compactRuntimeToolSchema(schema), before = validator(schema), after = validator(compact)
  for (const value of positives) { expect(before(value).valid, JSON.stringify(value)).toBe(true); expect(after(value).valid, JSON.stringify(value)).toBe(true) }
  for (const value of negatives) { expect(before(value).valid, JSON.stringify(value)).toBe(false); expect(after(value).valid, JSON.stringify(value)).toBe(false) }
  return compact
}

describe('lossless runtime native tool schema projection', () => {
  it('retains every goal branch, closed fields, required values and list limits while substantially reducing the complete contract', () => {
    const discussion = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
    const existing = proposal(goals[4]!); existing.slots = [{ id: 'target', kind: 'canvas_node', source: 'existing', ref: { kind: 'canvas_node', id: 'real-node', parentId: 'real-workflow', revision: 2 } }]
    const negatives = goals.flatMap(goal => {
      const missing = { ...goal }; delete missing[Object.keys(goal).find(key => key !== 'kind')!]
      return [proposal(missing), proposal({ ...goal, unsupported: true }), proposal({ ...goal, kind: 'unsupported' })]
    })
    negatives.push({ ...discussion, intent: 'native' }, { ...discussion, requirements: [{ id: 'x', ...goals[4] }] }, { ...proposal(goals[4]!), slots: [] }, { ...proposal(goals[4]!), unexpected: true }, proposal({ ...goals[0], nodes: [] }), proposal({ ...goals[1], rowCount: 0 }), proposal({ ...goals[2], fps: 25 }), proposal({ ...goals[3], layers: [{ kind: 'text' }] }), proposal({ ...goals[4], text: 'x'.repeat(16001) }), proposal({ ...goals[6], count: 0 }), proposal({ ...goals[7], candidateIndex: -1 }), proposal({ ...goals[8], modality: 'text' }))
    // frameTimesMs is optional for observed. Select a required field explicitly.
    const compact = equivalent(creativeGoalProposalSchema, [discussion, ...goals.map(proposal), existing], negatives)
    expect(size(compact)).toBeLessThan(size(creativeGoalProposalSchema) * 0.4)
    expect(creativeGoalProposalSchema).not.toHaveProperty('$defs')
  })

  it('preserves actual complete Canvas operation input and Main validator acceptance, including distinct image reference and mask modes', () => {
    const nodes = createNativeCanvasNodes(nativeCanvasTestCatalog, ['text', 'image', 'video', 'audio', 'prompt', 'image_slot'].map(kind => ({ kind, key: kind, position: { x: 0, y: 0 }, ...(kind === 'prompt' ? { text: 'Actual prompt' } : {}) })) as Parameters<typeof createNativeCanvasNodes>[1])
    const edge = { id: 'edge', sourceNodeId: 'prompt', sourceHandle: 'text', targetNodeId: 'image', targetHandle: 'prompt', order: 0 }
    const operations = [
      { type: 'add_nodes', nodes }, { type: 'restore_nodes', nodes }, { type: 'replace_nodes', nodes },
      { type: 'remove_nodes', nodeIds: ['n'] }, { type: 'move_nodes', positions: { n: { x: 0, y: 1 } } },
      { type: 'connect_edges', edges: [edge] }, { type: 'replace_edges', edges: [edge] }, { type: 'replace_archived_edges', edges: [edge] }, { type: 'disconnect_edges', edgeIds: ['edge'] },
      { type: 'replace_groups', groups: [{ id: 'group', name: 'Group' }] }, { type: 'edit_text_document', nodeId: 'text', documentText: 'Human editable', importedSelection: null },
    ]
    const positives = [operations, ...operations.map(operation => [operation])]
    const node = { id: 'request-prompt', type: 'prompt', position: { x: 64, y: 96 }, data: { label: 'Native prompt', text: 'Editable native prompt' } }
    const negatives = [[], ['{"type":"add_nodes"}'], [{ type: 'add_nodes', nodes: [{ ...node, data: { ...node.data, invented: true } }] }], [{ type: 'add_nodes', nodes: [{ ...node, data: { ...node.data, text: 5 } }] }], [{ type: 'add_nodes', nodes: [{ ...node, data: { label: 'Missing text' } }] }], [{ type: 'add_nodes', nodes: [{ ...node, data: { ...node.data, localFilePath: 'C:/private' } }] }], [{ type: 'connect_edges', edges: [{ ...edge, binding: { mode: 'follow_active', sourceNodeId: 'prompt', secret: true } }] }], [{ type: 'add_nodes', nodes: [{ ...node, position: { x: '0', y: 0 } }] }], [{ type: 'unsupported', nodes: [] }]]
    positives.forEach(value => expect(() => validateNativeCanvasOperations(value)).not.toThrow())
    negatives.forEach(value => expect(() => validateNativeCanvasOperations(value)).toThrow())
    const compact = equivalent(nativeCanvasOperationsInputSchema, positives, negatives)
    expect(size(compact)).toBeLessThanOrEqual(size(nativeCanvasOperationsInputSchema))
    equivalent(nativeCanvasCreateNodesSchema, [[{ key: 'image', kind: 'image', position: { x: 0, y: 0 }, imageIntent: 'reference_image' }], [{ key: 'prompt', kind: 'prompt', position: { x: 0, y: 0 }, text: 'draft' }]], [[{ key: 'image', kind: 'image', position: { x: 0, y: 0 }, imageIntent: 'image_editor' }], [{ key: 'image', kind: 'image', position: { x: 0, y: 0 }, mask: 'invented-mask' }]])
  })

  it('keeps root-local references and escaped descendant targets valid after unrelated deduplication', () => {
    const schema = { ...pair(), $defs: { existing: { type: 'integer', minimum: 2 }, 'name/~': { type: 'object', properties: { value: { type: 'integer', minimum: 3 } }, required: ['value'] } }, properties: { ...pair().properties, third: { $ref: '#/$defs/existing' }, fourth: { $ref: '#/$defs/name~1~0/properties/value' }, referenced: repeated, pointer: { $ref: '#/properties/referenced/properties/count' } } }
    const valid = { first: { title: 'One', count: 1 }, second: { title: 'Two', count: 2 }, third: 2, fourth: 3, referenced: { title: 'Three', count: 3 }, pointer: 4 }
    const before = structuredClone(schema), compact = equivalent(schema, [valid], [{ ...valid, third: 1 }, { ...valid, fourth: 2 }, { ...valid, pointer: 0 }])
    expect(schema).toEqual(before)
    expect((compact.properties as Json).referenced).toHaveProperty('properties.count')
    expect(size(compact)).toBeLessThan(size(schema))
  })

  it('does not interpret enum, const, defaults, examples or unknown annotation objects as schemas', () => {
    const payload = { $id: 'annotation-only', $anchor: 'data', $ref: '#/$defs/unchanged-data', properties: { first: repeated, second: repeated } }
    const schema = { ...pair(), default: payload, examples: [payload], enum: [payload], const: payload, 'x-annotation': payload }
    const compact = compactRuntimeToolSchema(schema)
    expect(size(compact)).toBeLessThan(size(schema))
    for (const keyword of ['default', 'examples', 'enum', 'const', 'x-annotation']) expect(JSON.stringify(compact[keyword])).toBe(JSON.stringify(schema[keyword as keyof typeof schema]))
  })

  it('leaves scoped, anchored and unresolved schema resources intact and preserves recursive references', () => {
    const variants = [
      { ...pair(), properties: { ...pair().properties, scoped: { $id: 'child.json', ...pair() } } },
      ...['$anchor', '$dynamicAnchor', '$dynamicRef', '$recursiveAnchor', '$recursiveRef'].map(keyword => ({ ...pair(), [keyword]: keyword.endsWith('Anchor') ? true : 'resource' })),
      { ...pair(), properties: { ...pair().properties, remote: { $ref: 'other.json' } } },
      { ...pair(), properties: { ...pair().properties, missing: { $ref: '#/$defs/missing' } } },
      { ...pair(), $defs: {}, properties: { ...pair().properties, inherited: { $ref: '#/$defs/__proto__' } } },
    ]
    for (const schema of variants) expect(compactRuntimeToolSchema(schema)).toBe(schema)
    const rootId = { $id: 'https://hoodmagic.invalid/runtime-input', ...pair() }, compact = compactRuntimeToolSchema(rootId)
    expect(compact.$id).toBe(rootId.$id)
    expect(size(compact)).toBeLessThan(size(rootId))
    const recursive = { ...pair(), properties: { ...pair().properties, recursive: { $ref: '#' } }, $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } }
    const valid = { first: { title: 'one', count: 1 }, second: { title: 'two', count: 2 } }
    const compactRecursive = equivalent(recursive, [valid, { ...valid, recursive: valid }], [{ ...valid, recursive: { ...valid, first: { title: '', count: 0 } } }])
    expect((compactRecursive.properties as Json).recursive).toEqual({ $ref: '#' })
    expect(Object.values(compactRecursive.$defs as Json).filter(value => value && typeof value === 'object' && '$ref' in value)).toHaveLength(2)
  })

  it('uses deterministic noncolliding local definition names and never changes the input or grows a small schema', () => {
    const name = `hmrt_${createHash('sha256').update(JSON.stringify(repeated)).digest('hex').slice(0, 12)}`
    const schema = { ...pair(), properties: { ...pair().properties, flag: { $ref: `#/$defs/${name}` } }, $defs: { [name]: { type: 'boolean' } } }, before = structuredClone(schema)
    const compact = compactRuntimeToolSchema(schema)
    expect(compact).toEqual(compactRuntimeToolSchema(schema))
    expect(schema).toEqual(before)
    equivalent(compact, [{ first: { title: 'one', count: 1 }, second: { title: 'two', count: 2 }, flag: true }], [{ first: { title: '', count: 0 }, second: { title: 'two', count: 2 } }, { first: { title: 'one', count: 1 }, second: { title: 'two', count: 2 }, flag: 'wrong' }])
    expect(compactRuntimeToolSchema({ type: 'string', minLength: 1 })).toEqual({ type: 'string', minLength: 1 })
  })

  it('inlines one-use acyclic definitions while preserving siblings, descendant targets and encoded pointer semantics', () => {
    const schema = { type: 'object', properties: {
      inline: { $ref: '#/$defs/long_single_use_object' },
      bounded: { $ref: '#/$defs/long_sibling_constraints', maximum: 5 },
      encoded: { $ref: '#/$defs/a%20space~1~0%25/properties/leaf%23%25%E5%8F%82%E6%95%B0' },
      legacy: { $ref: '#/definitions/long_legacy_object' },
    }, required: ['inline', 'bounded', 'encoded', 'legacy'], additionalProperties: false,
    $defs: {
      long_single_use_object: repeated,
      long_sibling_constraints: { type: 'integer', minimum: 2 },
      'a space/~%': { type: 'object', properties: { 'leaf#%参数': { type: 'integer', minimum: 3 } } },
    }, definitions: { long_legacy_object: { type: 'string', minLength: 4 } } }
    const valid = { inline: { title: 'Native', count: 1 }, bounded: 4, encoded: 3, legacy: 'text' }, before = structuredClone(schema)
    const compact = equivalent(schema, [valid], [{ ...valid, inline: { title: 'Native', count: 0 } }, { ...valid, bounded: 1 }, { ...valid, bounded: 6 }, { ...valid, encoded: 2 }, { ...valid, legacy: 'x' }])
    expect(schema).toEqual(before)
    expect((compact.properties as Json).inline).toHaveProperty('properties.title')
    expect((compact.properties as Json).bounded).toMatchObject({ $ref: expect.any(String), maximum: 5 })
    expect(size(compact)).toBeLessThan(size(schema))
  })

  it('protects a descendant pointer when source schema constants share a JavaScript properties object across paths', () => {
    const deep = { type: 'object', properties: { leaf: { type: 'string', minLength: 3 }, ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`native_field_${index}`, { type: 'integer' }])) }, required: ['leaf'], additionalProperties: false }
    const shared = { deep }
    const schema = { type: 'object', properties: {
      first: { type: 'object', properties: shared, required: ['deep'], additionalProperties: false, description: 'First object' },
      second: { type: 'object', properties: shared, required: ['deep'], additionalProperties: false, description: 'Second object' },
      third: { type: 'object', properties: { deep }, required: ['deep'], additionalProperties: false, description: 'Third object' },
      pointer: { $ref: '#/properties/first/properties/deep/properties/leaf' },
    }, required: ['first', 'second', 'third', 'pointer'], additionalProperties: false }
    const native = { deep: { leaf: 'text' } }, valid = { first: native, second: native, third: native, pointer: 'text' }, originalJson = JSON.stringify(schema)
    equivalent(schema, [valid], [{ ...valid, pointer: 'x' }, { ...valid, second: { deep: { leaf: 'x' } } }])
    expect(JSON.stringify(schema)).toBe(originalJson)
    expect(schema.properties.first.properties).toBe(schema.properties.second.properties)
  })
})
