import { describe, expect, it } from 'vitest'
import { frameFixture } from './test-support/frameInputsFixture'
import { encodeWorkflowAssetMention } from './workflowMention'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'
import {
  mapWorkflowNodeReferences,
  visitWorkflowNodeReferences,
  type WorkflowReference,
} from './workflowReferenceTraversal'

const marker = '{{hoodmagic:material-ref:annotation-entry}}'
const archive = {
  generationMode: 'edit' as const,
  primarySource: { kind: 'asset' as const, assetId: 'original-A' },
  prompt: `Original A remains literal ${marker} change the sky ${encodeWorkflowAssetMention('ordinary-A')}`,
  annotationDocument: { id: 'b'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) },
  annotationPrompt: {
    schemaVersion: 1 as const,
    bindings: [
      {
        bindingId: 'annotation-entry',
        entryId: 'entry',
        frameId: 'frame-A',
        sourceRevision: 'a'.repeat(64),
        timestamp: 1.25,
      },
    ],
  },
  editRange: { startSeconds: 1, endSeconds: 3 },
}
function nodeWithArchive() {
  const node = frameFixture().nodes.at(-1)!
  if (node.type !== 'video_generation') throw Error('Video fixture')
  node.data.prompt = 'Current B prompt'
  Object.assign(node.data, { videoOperationSourceDrafts: { 'opaque-legacy-key': structuredClone(archive) } })
  return node
}

describe('source-owned video prompt archives', () => {
  it('strictly roundtrips an inactive atomic prompt group without mixing it into the active prompt', () => {
    const node = nodeWithArchive()
    const parsed = sanitizeWorkflowNodeValue(JSON.parse(JSON.stringify(node)))
    expect(parsed).toMatchObject({
      node: {
        data: {
          prompt: 'Current B prompt',
          videoOperationSourceDrafts: { 'opaque-legacy-key': archive },
        },
      },
    })
  })
  it.each([
    { url: 'https://untrusted.invalid/frame.png' },
    { generationMode: 'normal' },
    { annotationPrompt: { schemaVersion: 2, bindings: [] } },
    { videoOperationSourceDrafts: {} },
  ])('rejects a malformed or recursive archive: %j', (patch) => {
    const node = nodeWithArchive()
    Object.assign(node.data, { videoOperationSourceDrafts: { key: { ...archive, ...patch } } })
    expect(sanitizeWorkflowNodeValue(node)).toEqual({ code: 'invalid_node' })
  })
  it('retains archived original/document references and preserves frame markers while remapping only authenticated asset mentions', () => {
    const node = nodeWithArchive(),
      before = structuredClone(node),
      references: WorkflowReference[] = []
    visitWorkflowNodeReferences(node, (reference) => references.push(reference))
    expect(references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'asset',
          id: 'original-A',
          path: 'node.data.videoOperationSourceDrafts.opaque-legacy-key.primarySource.assetId',
        }),
        expect.objectContaining({ kind: 'annotation', id: archive.annotationDocument.id }),
        expect.objectContaining({ kind: 'asset', id: 'ordinary-A' }),
      ]),
    )
    expect(references.some((reference) => reference.kind === 'node' && reference.id.includes('entry'))).toBe(false)
    const mapped = mapWorkflowNodeReferences(node, (reference) =>
      reference.kind === 'asset' || reference.kind === 'annotation' ? `copy-${reference.id}` : reference.id,
    )
    expect(mapped).toMatchObject({
      data: {
        prompt: 'Current B prompt',
        videoOperationSourceDrafts: {
          'opaque-legacy-key': {
            primarySource: { kind: 'asset', assetId: 'copy-original-A' },
            annotationDocument: { ...archive.annotationDocument, id: `copy-${archive.annotationDocument.id}` },
            annotationPrompt: archive.annotationPrompt,
            prompt: `Original A remains literal ${marker} change the sky ${encodeWorkflowAssetMention('copy-ordinary-A')}`,
          },
        },
      },
    })
    expect(node).toEqual(before)
  })
})
