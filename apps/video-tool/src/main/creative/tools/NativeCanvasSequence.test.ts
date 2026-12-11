import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { CreativeBusinessTools } from './CreativeBusinessTools'
import { projectNativeChatCanvasResult, validateNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'
import { prepareNativeCanvasSequencePatch, type NativeCanvasSequencePatchRequest } from './NativeCanvasSequence'

const operationId = 'local-separation-job'
const insert = { nodeId: 'split', port: 'silentVideo', operationId, clipId: 'picture', trackId: 'video', startMs: 0, inMs: 0, outMs: 1000 } as const
const adopt = { clipId: 'picture', operationId }
const graphGuards = { workflowId: 'workflow', nodeId: 'sequence', expectedGraphRevision: 7, expectedSequenceRevision: 2 }
const scope = { projectId: 'project', sessionId: 'session', operationId: 'native-patch' }
const tool = 'canvas_sequence_patch'
const business = new CreativeBusinessTools({
  ports: { patchCanvasSequence: async () => { throw new Error('Only schema validation is expected') } },
  journal: { run: async () => { throw new Error('Only schema validation is expected') } },
  authorize: async () => { throw new Error('Only schema validation is expected') },
})

describe('native Canvas sequence output edit contract', () => {
  it.each([
    [{ outputInsert: [insert, { ...insert, port: 'separatedAudio', clipId: 'voice', trackId: 'audio' }] }],
    [{ outputAdopt: [adopt] }],
  ] as const)('accepts and forwards the public edit %j without adding source facts', edit => {
    const edits = [edit] as const
    expect(business.fingerprint(tool, { ...graphGuards, edits }, scope)).toBeTruthy()
    expect(prepareNativeCanvasSequencePatch({ ...graphGuards, edits, commandId: scope.operationId, scope })).toEqual({
      workflowId: graphGuards.workflowId, expectedGraphRevision: graphGuards.expectedGraphRevision, commandId: scope.operationId,
      operations: [{ type: 'sequence_patch', nodeId: graphGuards.nodeId, expectedSequenceRevision: graphGuards.expectedSequenceRevision, edits }],
    })
  })

  it.each([
    { edits: [{ outputInsert: [] }] },
    { edits: [{ outputAdopt: [] }] },
    { edits: [{ outputInsert: [{ ...insert, port: 'video' }] }] },
    { edits: [{ outputInsert: [{ ...insert, startMs: -1 }] }] },
    { edits: [{ outputInsert: [{ ...insert, contentHash: 'forged' }] }] },
    { edits: [{ outputAdopt: [{ ...adopt, nodeId: 'forged' }] }] },
    { edits: [{ outputInsert: [insert], outputAdopt: [adopt] }] },
    { edits: [{ outputInsert: [insert] }, { clipId: 'picture', outMs: 500 }] },
    { edits: [{ outputAdopt: [adopt] }, { outputAdopt: [adopt] }] },
    { edits: [{ clipChanges: [{ clipId: 'picture', source: {} }] }] },
  ])('rejects malformed or internal edits %j at the tool input boundary', ({ edits }) => {
    expect(() => business.fingerprint(tool, { ...graphGuards, edits }, scope)).toThrow(expect.objectContaining({ code: 'creative_tool_input_invalid' }))
  })

  it('validates optional Canvas readback lineage and projects only its public fields', () => {
    const base = createCanvasPrimaryWorkflow('canvas-project', '2026-12-02T00:00:00.000Z')
    const graph = (output: unknown = undefined) => ({ ...base, nodes: [{
      id: 'timeline', type: 'edit_sequence', position: { x: 0, y: 0 }, data: { name: 'Timeline', sequence: {
        id: 'sequence', revision: 1, tracks: [{ id: 'video', kind: 'video', clips: [{
          id: 'picture', startMs: 0, inMs: 0, outMs: 1000, muted: true,
          source: { nodeId: 'split', assetId: 'managed-content', contentHash: 'a'.repeat(64), durationMs: 1000,
            ...(output === undefined ? {} : { output }) },
        }] }],
      } },
    }] })
    const tool = 'canvas_read', output = { port: 'silentVideo', operationId }
    expect(() => validateNativeChatCanvasResult(tool, graph())).not.toThrow()
    expect(() => validateNativeChatCanvasResult(tool, graph(output))).not.toThrow()
    expect(() => validateNativeChatCanvasResult(tool, graph({ operationId }))).toThrow()
    expect(() => validateNativeChatCanvasResult(tool, graph({ ...output, port: 'video' }))).toThrow()
    expect(() => validateNativeChatCanvasResult(tool, graph({ ...output, filePath: 'private.mp4' }))).toThrow()
    expect(projectNativeChatCanvasResult(tool, graph({ ...output, filePath: 'private.mp4' }))).toEqual(graph(output))
  })

  it.each([[{ outputInsert: [{ ...insert, outMs: 0 }] }], [{ outputAdopt: [adopt, adopt] }]] as const)(
    'rejects semantically invalid edits %j before native history', edit => {
      const edits = [edit] as unknown as NativeCanvasSequencePatchRequest['edits']
      expect(() => prepareNativeCanvasSequencePatch({ ...graphGuards, edits, commandId: scope.operationId, scope }))
        .toThrow(expect.objectContaining({ code: 'canvas_sequence_patch_invalid', outcome: 'not_executed' }))
    },
  )
})
