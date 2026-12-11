import { createPrimaryWorkflow, encodeWorkflowMaterialMention, type WorkflowDocument } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { correctRejectedCanvasReference } from './canvasRejectedReference'

it('rejects only the attempted edge while retaining concurrent text and position edits', () => {
  const base = createPrimaryWorkflow('local-rejection')
  const edge = { ...base.edges[0]!, id: 'rejected-edge' }
  const attempted: WorkflowDocument = { ...base, edges: [...base.edges, edge] }
  const live = { ...attempted, nodes: attempted.nodes.map((node) => ({ ...node, position: { x: 987, y: 654 } })) }
  const corrected = correctRejectedCanvasReference(base, attempted, live, edge.id)
  expect(corrected?.edges).toEqual(base.edges)
  expect(corrected?.nodes).toEqual(live.nodes)
})

it('does not roll back an edge already corrected by the user', () => {
  const base = createPrimaryWorkflow('local-rejection-newer')
  const edge = { ...base.edges[0]!, id: 'rejected-edge' }
  const attempted = { ...base, edges: [...base.edges, edge] }
  const live = {
    ...attempted,
    edges: attempted.edges.map((item) => (item.id === edge.id ? { ...item, sourceNodeId: 'new-source' } : item)),
  }
  expect(correctRejectedCanvasReference(base, attempted, live, edge.id)).toBeUndefined()
})

it('rolls back the rejected frame role and mention while preserving later prompt and healthy slots', () => {
  const base = createPrimaryWorkflow('compound-rejection')
  const target = base.nodes.find((node) => node.type === 'video_generation')!
  if (target.type !== 'video_generation') throw Error('fixture')
  const edge = {
    ...base.edges[0]!,
    id: 'bad-frame',
    sourceHandle: 'image' as const,
    targetHandle: 'referenceImages' as const,
  }
  target.data.prompt = 'Before '
  target.data.frameInputs = { version: 1, slots: [] }
  const attempted = structuredClone(base)
  attempted.edges.push(edge)
  const changed = attempted.nodes.find((node) => node.id === target.id)!
  if (changed.type !== 'video_generation') throw Error('fixture')
  changed.data.prompt = `Before ${encodeWorkflowMaterialMention('edge:bad-frame')}`
  changed.data.frameInputs = {
    version: 1,
    slots: [
      {
        role: 'first_frame',
        edgeId: edge.id,
        sourceNodeId: edge.sourceNodeId,
        source: { kind: 'asset', assetId: 'bad' },
      },
    ],
  }
  const live = structuredClone(attempted)
  const edited = live.nodes.find((node) => node.id === target.id)!
  if (edited.type !== 'video_generation') throw Error('fixture')
  edited.data.prompt += ' Later user words'
  edited.position.x = 999
  edited.data.duration = 9
  const corrected = correctRejectedCanvasReference(base, attempted, live, edge.id)
  expect(corrected?.edges).toEqual(base.edges)
  const restored = corrected?.nodes.find((node) => node.id === target.id)
  expect(restored).toMatchObject({
    position: { x: 999 },
    data: { duration: 9, prompt: 'Before  Later user words', frameInputs: { version: 1, slots: [] } },
  })
  expect(live).toEqual(expect.objectContaining({ edges: attempted.edges }))
})

it('restores a specifically rejected frame role even when its candidate connection is missing', () => {
  const base = createPrimaryWorkflow('missing-frame-edge')
  const target = base.nodes.find((node) => node.type === 'video_generation')!
  if (target.type !== 'video_generation') throw Error('fixture')
  target.data.frameInputs = { version: 1, slots: [] }
  const attempted = structuredClone(base)
  const changed = attempted.nodes.find((node) => node.id === target.id)!
  if (changed.type !== 'video_generation') throw Error('fixture')
  changed.data.frameInputs = {
    version: 1,
    slots: [
      {
        role: 'first_frame',
        edgeId: 'missing-edge',
        sourceNodeId: 'source',
        source: { kind: 'asset', assetId: 'bad' },
      },
    ],
  }
  const corrected = correctRejectedCanvasReference(base, attempted, attempted, {
    edgeId: 'missing-edge',
    nodeId: target.id,
    field: `nodes.${target.id}.data.frameInputs.slots.first_frame`,
  })
  expect(corrected?.nodes.find((node) => node.id === target.id)?.data).toMatchObject({ frameInputs: { slots: [] } })
})

it('does not overwrite a newer frame choice made after the rejected save', () => {
  const base = createPrimaryWorkflow('newer-frame')
  const target = base.nodes.find((node) => node.type === 'video_generation')!
  if (target.type !== 'video_generation') throw Error('fixture')
  target.data.frameInputs = { version: 1, slots: [] }
  const attempted = structuredClone(base),
    changed = attempted.nodes.find((node) => node.id === target.id)!
  if (changed.type !== 'video_generation') throw Error('fixture')
  changed.data.frameInputs = {
    version: 1,
    slots: [
      {
        role: 'first_frame',
        edgeId: 'missing-edge',
        sourceNodeId: 'source',
        source: { kind: 'asset', assetId: 'bad' },
      },
    ],
  }
  const live = structuredClone(attempted),
    newer = live.nodes.find((node) => node.id === target.id)!
  if (newer.type !== 'video_generation') throw Error('fixture')
  newer.data.frameInputs = {
    version: 1,
    slots: [
      {
        role: 'first_frame',
        edgeId: 'new-edge',
        sourceNodeId: 'new-source',
        source: { kind: 'asset', assetId: 'good' },
      },
    ],
  }
  expect(
    correctRejectedCanvasReference(base, attempted, live, {
      edgeId: 'missing-edge',
      nodeId: target.id,
      field: `nodes.${target.id}.data.frameInputs.slots.first_frame`,
    }),
  ).toBeUndefined()
})

it('restores a rejected source prompt group atomically and keeps newer unrelated parameters', () => {
  const base = createPrimaryWorkflow('source-snapshot-rejection')
  const target = base.nodes.find((node) => node.type === 'video_generation')!
  target.data.primarySource = { kind: 'asset', assetId: 'old-source' }
  target.data.prompt = 'Before {{hoodmagic:material-ref:annotation-a}} after'
  target.data.annotationPrompt = {
    schemaVersion: 1,
    bindings: [
      { bindingId: 'annotation-a', entryId: 'a', frameId: 'frame-a', sourceRevision: 'a'.repeat(64), timestamp: 1 },
    ],
  }
  target.data.annotationDocument = { id: 'a'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) }
  const edge = {
    ...base.edges[0]!,
    id: 'bad-source',
    targetNodeId: target.id,
    targetHandle: 'referenceVideos' as const,
  }
  const attempted = structuredClone(base)
  attempted.edges.push(edge)
  const submitted = attempted.nodes.find((node) => node.id === target.id)!
  if (submitted.type !== 'video_generation') throw Error('fixture')
  submitted.data.primarySourceNodeId = edge.sourceNodeId
  submitted.data.primarySource = { kind: 'asset', assetId: 'rejected-source' }
  submitted.data.prompt = 'Before  after'
  delete submitted.data.annotationPrompt
  delete submitted.data.annotationDocument
  const live = structuredClone(attempted)
  const latest = live.nodes.find((node) => node.id === target.id)!
  if (latest.type !== 'video_generation') throw Error('fixture')
  latest.data.watermark = true
  latest.position.x = 932
  const corrected = correctRejectedCanvasReference(base, attempted, live, edge.id)
  expect(corrected?.nodes.find((node) => node.id === target.id)).toMatchObject({
    position: { x: 932 },
    data: {
      prompt: target.data.prompt,
      annotationPrompt: target.data.annotationPrompt,
      annotationDocument: target.data.annotationDocument,
      primarySource: target.data.primarySource,
      watermark: true,
    },
  })
  expect(corrected?.edges).not.toContainEqual(edge)
  latest.data.prompt += ' Later authored words'
  const conflicted = correctRejectedCanvasReference(base, attempted, live, edge.id)
  expect(conflicted?.nodes.find((node) => node.id === target.id) ?? latest).toEqual(latest)
})
