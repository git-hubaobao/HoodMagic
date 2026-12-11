import { describe, expect, it } from 'vitest'
import { remapCanvasWorkflowNodeIdentities } from './canvasNodeIdentityRemap'
import { sanitizeGenerationInputSnapshot } from './generationInputSnapshot'
import type { WorkflowNode } from './shared/types/workflow'
import { compileFrames, frameFixture } from './test-support/frameInputsFixture'
import {
  sanitizeWorkflowFrameInputs,
  workflowExecutionInputEdges,
  workflowWithExecutionFrameInputs,
} from './workflowFrameInputs'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'

const video = (workflow = frameFixture()) =>
  workflow.nodes.find(
    (node): node is Extract<WorkflowNode, { type: 'video_generation' }> => node.type === 'video_generation',
  )!

describe('Canvas frame inputs end-to-end compiler contract', () => {
  it('persists selected identities through the real sanitizer', () => {
    const target = frameFixture().nodes.at(-1)!
    expect(sanitizeWorkflowNodeValue(target)).toMatchObject({ node: target })
  })
  it('compiles A/V1 exact second artifact + B/V2 without resolving outputless C or following A/V3', () => {
    const result = compileFrames()
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references.map((ref) => [ref.sourceNodeId, ref.source, ref.role, ref.order])).toEqual([
      ['A', { kind: 'generation_artifact', runId: 'A-V1', artifactId: 'A-V1-image-2' }, 'first_frame', 0],
      ['B', { kind: 'generation_artifact', runId: 'B-V2', artifactId: 'B-V2-image' }, 'last_frame', 1],
    ])
  })
  it('keeps the invalid selection after disconnect and refuses to substitute C', () => {
    const workflow = frameFixture()
    workflow.edges = workflow.edges.filter((edge) => edge.sourceNodeId !== 'A')
    expect(compileFrames(workflow).ok).toBe(false)
    expect(
      (workflow.nodes.at(-1) as Extract<WorkflowNode, { type: 'video_generation' }>).data.frameInputs?.slots[0]
        ?.sourceNodeId,
    ).toBe('A')
  })
  it('ignores candidate order, location, and C removal without changing compiled identities or configuration', () => {
    const workflow = frameFixture(),
      before = compileFrames(workflow)
    workflow.edges.reverse()
    workflow.nodes[0]!.position = { x: 400, y: 250 }
    workflow.edges = workflow.edges.filter((edge) => edge.sourceNodeId !== 'C')
    const after = compileFrames(workflow)
    expect(after.ok).toBe(true)
    if (!before.ok || !after.ok) return
    expect(after.snapshot.references).toEqual(before.snapshot.references)
    expect(after.snapshot.configuration).toEqual(before.snapshot.configuration)
    expect(after.snapshot.configuration).not.toHaveProperty('frameInputs')
  })
  it.each(['first_frame', 'last_frame'] as const)(
    'uses exactly one actual frame for %s while preserving the other draft',
    (mode) => {
      const workflow = frameFixture()
      video(workflow).data.generationMode = mode
      const result = compileFrames(workflow)
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.snapshot.references.map((ref) => ref.role)).toEqual([mode])
      expect(video(workflow).data.frameInputs!.slots).toHaveLength(2)
    },
  )
  it('does not auto-select new candidates and refuses duplicated roles and nodes', () => {
    const workflow = frameFixture()
    video(workflow).data.frameInputs = { version: 1, slots: [] }
    expect(() => workflowExecutionInputEdges(workflow, 'video')).toThrow('missing')
    const slots = frameFixture().nodes.find((node) => node.type === 'video_generation')!.data.frameInputs!.slots
    expect(sanitizeWorkflowFrameInputs({ version: 1, slots: [slots[0], slots[0]] })).toBeUndefined()
    video(workflow).data.frameInputs = { version: 1, slots: [slots[0]!, { ...slots[1]!, sourceNodeId: 'A' }] }
    expect(() => workflowExecutionInputEdges(workflow, 'video')).toThrow('different')
  })
  it('keeps frame drafts outside frame modes without silently trimming ordinary references', () => {
    const workflow = frameFixture(),
      pins = structuredClone(video(workflow).data.frameInputs)
    video(workflow).data.generationMode = 'reference'
    expect(workflowExecutionInputEdges(workflow, 'video').map((edge) => edge.id)).toEqual([
      'edge-A',
      'edge-B',
      'edge-C',
    ])
    expect(compileFrames(workflow).ok).toBe(false) // normal reference still validates C.
    video(workflow).data.generationMode = 'text_only'
    expect(workflowExecutionInputEdges(workflow, 'video')).toEqual([])
    expect(video(workflow).data.frameInputs).toEqual(pins)
  })
  it('preserves prompt dependencies but never candidate media in explicit frame input edges', () => {
    const workflow = frameFixture()
    workflow.nodes.push({
      id: 'prompt',
      type: 'prompt',
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'Animate' },
    })
    workflow.edges.push({
      id: 'prompt-edge',
      sourceNodeId: 'prompt',
      sourceHandle: 'text',
      targetNodeId: 'video',
      targetHandle: 'prompt',
      order: 0,
    })
    expect(workflowExecutionInputEdges(workflow, 'video').map((edge) => edge.id)).toEqual([
      'prompt-edge',
      'edge-A',
      'edge-B',
    ])
  })
  it('requires explicit selection for ambiguous legacy candidates and preserves an unambiguous old pinned pair', () => {
    const workflow = frameFixture()
    delete video(workflow).data.frameInputs
    expect(() => workflowExecutionInputEdges(workflow, 'video')).toThrow('ambiguous')
    workflow.edges = workflow.edges.filter((edge) => edge.sourceNodeId !== 'C')
    expect(workflowExecutionInputEdges(workflow, 'video').map((edge) => edge.id)).toEqual(['edge-A', 'edge-B'])
  })
  it('verifies asset node ownership structurally without resolving unused candidates', () => {
    const workflow = frameFixture()
    workflow.nodes[0] = {
      id: 'A',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: {
        assetId: 'image-asset',
        assetUrl: 'hoodmagic-image://artifact/image-asset',
        name: 'Image',
        status: 'Active',
        namespace: 'public',
      },
    }
    const slots = video(workflow).data.frameInputs!.slots
    video(workflow).data.frameInputs = {
      version: 1,
      slots: [{ ...slots[0]!, source: { kind: 'asset', assetId: 'image-asset' } }, slots[1]!],
    }
    expect(workflowExecutionInputEdges(workflow, 'video').map((edge) => edge.sourceNodeId)).toEqual(['A', 'B'])
    video(workflow).data.frameInputs = {
      version: 1,
      slots: [{ ...slots[0]!, source: { kind: 'asset', assetId: 'wrong' } }, slots[1]!],
    }
    expect(() => workflowExecutionInputEdges(workflow, 'video')).toThrow('does not belong')
  })
  it('projects only selected target dependencies without deleting C or changing another target input', () => {
    const workflow = frameFixture()
    workflow.nodes.push({ ...structuredClone(video(workflow)), id: 'other-video' })
    workflow.edges.push({
      id: 'C-other',
      sourceNodeId: 'C',
      sourceHandle: 'image',
      targetNodeId: 'other-video',
      targetHandle: 'referenceImages',
      order: 0,
    })
    const before = structuredClone(workflow)
    const executable = workflowWithExecutionFrameInputs(workflow, 'video')
    expect(executable.edges.filter((edge) => edge.targetNodeId === 'video').map((edge) => edge.sourceNodeId)).toEqual([
      'A',
      'B',
    ])
    expect(executable.edges.find((edge) => edge.id === 'C-other')).toEqual(workflow.edges.at(-1))
    expect(executable.nodes.map((node) => node.id)).toEqual(['A', 'B', 'C', 'video', 'other-video'])
    expect(workflow).toEqual(before)
  })
  it('round-trips the actual immutable compiled snapshot with only two exact references', () => {
    const compiled = compileFrames()
    if (!compiled.ok) throw new Error('The complete frame fixture must compile.')
    const restored = sanitizeGenerationInputSnapshot(JSON.parse(JSON.stringify(compiled.snapshot)))
    expect(restored).toEqual(compiled.snapshot)
    expect(restored?.references.map((reference) => [reference.artifactId, reference.role])).toEqual([
      ['A-V1-image-2', 'first_frame'],
      ['B-V2-image', 'last_frame'],
    ])
    expect(restored?.references.some((reference) => reference.sourceNodeId === 'C')).toBe(false)
    expect(Object.isFrozen(restored?.references)).toBe(true)
  })
  it('remaps Main-issued source node identities in saved and inactive frames without rewriting fixed originals', () => {
    const workflow = frameFixture()
    video(workflow).data.videoOperationDrafts = { normal: structuredClone(video(workflow).data) }
    const remapped = remapCanvasWorkflowNodeIdentities(workflow, [
      { draftNodeId: 'A', permanentNodeId: 'permanent-A' },
      { draftNodeId: 'video', permanentNodeId: 'permanent-video' },
    ])
    const target = video(remapped)
    expect(target.id).toBe('permanent-video')
    expect(target.data.frameInputs!.slots.map((slot) => [slot.edgeId, slot.sourceNodeId, slot.source])).toEqual([
      ['edge-A', 'permanent-A', { kind: 'generation_artifact', runId: 'A-V1', artifactId: 'A-V1-image-2' }],
      ['edge-B', 'B', { kind: 'generation_artifact', runId: 'B-V2', artifactId: 'B-V2-image' }],
    ])
    expect(target.data.videoOperationDrafts?.normal?.frameInputs).toEqual(target.data.frameInputs)
    expect(workflowExecutionInputEdges(remapped, target.id).map((edge) => edge.sourceNodeId)).toEqual([
      'permanent-A',
      'B',
    ])
    expect(video(workflow).data.frameInputs!.slots[0]!.sourceNodeId).toBe('A')
  })
  it('compiles an old explicitly-role-bound pair to the same fixed originals without a frameInputs migration', () => {
    const workflow = frameFixture()
    workflow.edges = workflowExecutionInputEdges(workflow, 'video')
    delete video(workflow).data.frameInputs
    workflow.edges.reverse()
    const legacy = compileFrames(workflow)
    const explicit = compileFrames()
    expect(legacy.ok).toBe(true)
    if (!legacy.ok || !explicit.ok) throw new Error('Both legacy and explicit frame graphs must compile.')
    expect(legacy.snapshot.references).toEqual(explicit.snapshot.references)
    expect(video(workflow).data.frameInputs).toBeUndefined()
  })
})
