import { execFile } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { createNativeCanvasNodes } from './NativeCanvasCreation'
import { nativeChatCanvasResultSchemaNames, projectNativeChatCanvasResult, schemaForNativeChatCanvasResult, validateNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'
import { nativeCanvasTestCatalog } from './NativeCanvasTestFixtures'

const check = (name: string, value: unknown): unknown => {
  const result = projectNativeChatCanvasResult(name, value)
  expect(() => validateNativeChatCanvasResult(name, result)).not.toThrow()
  return result
}
describe('complete native Canvas result contracts', () => {
  it('reproduces the checked-in schema from the current native TypeScript contracts, with every ref resolved and no untyped objects', async () => {
    const result = await promisify(execFile)(process.execPath, [path.resolve('../../scripts/generate-native-output-schemas.mjs'), '--check'], { windowsHide: true })
    expect(JSON.parse(result.stdout).tools).toBe(nativeChatCanvasResultSchemaNames.length)
    for (const name of nativeChatCanvasResultSchemaNames) {
      const schema = schemaForNativeChatCanvasResult(name)!, definitions = schema.$defs as Record<string, unknown>
      const visit = (value: unknown): void => {
        if (!value || typeof value !== 'object') return
        if (Array.isArray(value)) { value.forEach(visit); return }
        const object = value as Record<string, unknown>
        if (typeof object.$ref === 'string') expect(definitions).toHaveProperty(object.$ref.slice(8))
        if (object.type === 'object') { expect(object).toHaveProperty('properties'); expect(object.additionalProperties).not.toBe(true) }
        Object.values(object).forEach(visit)
      }
      visit(schema)
    }
    expect(schemaForNativeChatCanvasResult('chat_text_read')).toBeUndefined()
    expect(schemaForNativeChatCanvasResult('unimplemented_optional_tool')).toBeUndefined()
  })
  it('projects generated local render receipts, including an unknown original and an absent job', () => {
    const receipt = { workflowId: 'canvas', operationId: 'original-job', nodeId: 'sequence',
      state: 'running', sequenceRevision: 3, current: true }
    expect(check('canvas_render_sequence', { ...receipt, filePath: 'private.mp4' })).toEqual(receipt)
    const finished = { ...receipt, state: 'succeeded', current: false, durationMs: 5000,
      artifacts: [{ role: 'video', contentId: 'managed-video', previewUrl: 'hoodmagic://managed-video' }] }
    expect(check('canvas_render_sequence_read', finished)).toEqual(finished)
    expect(check('canvas_render_sequence_read', { ...receipt, state: 'unknown', errorCode: 'local_media_interrupted' }))
      .toMatchObject({ operationId: 'original-job', state: 'unknown' })
    expect(check('canvas_render_sequence_read', null)).toBeNull()
    expect(() => validateNativeChatCanvasResult('canvas_render_sequence', null)).toThrow()
    expect(() => validateNativeChatCanvasResult('canvas_render_sequence_read', { ...finished,
      artifacts: [{ ...finished.artifacts[0], role: 'audio' }] })).toThrow()
  })
  it('validates real native Canvas command returns and every shared media constructor without stripping editable data or permanent identities', async () => {
    const parent = path.resolve('../../tmp/native-output-schemas'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'canvas-')), repository = new WorkflowRepository({ dataDirectory: root, generationRuntimeV2: true })
    const workflow = await repository.getPrimaryWorkflow('native-owner', createCanvasPrimaryWorkflow)
    check('canvas_read', workflow)
    const result = await repository.applyCanvasCommand({ commandId: 'native-output-nodes', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: createNativeCanvasNodes(nativeCanvasTestCatalog, ['image', 'text', 'video', 'audio'].map(kind => ({ kind, key: kind, position: { x: 0, y: 0 } })) as Parameters<typeof createNativeCanvasNodes>[1]) }] })
    expect(check('canvas_create_nodes', result)).toEqual({ ...result, workflow: { ...result.workflow, appliedCanvasCommands: undefined } })
    expect(() => validateNativeChatCanvasResult('canvas_apply', { ...result, changedNodeIds: [42] })).toThrow()
    expect(() => validateNativeChatCanvasResult('canvas_read', { ...workflow, unknownExtra: true })).toThrow('unknownExtra')
  })
  it('does not expose retired schemas or project private Chat data', () => {
    expect(nativeChatCanvasResultSchemaNames.some(name => name.startsWith('chat_'))).toBe(false)
    for (const name of ['chat_audio_generate', 'chat_text_write', 'chat_image_generate', 'chat_video_read']) {
      expect(() => projectNativeChatCanvasResult(name, { filePath: 'private.mp4' })).toThrow('native_result_tool_schema_missing')
      expect(() => validateNativeChatCanvasResult(name, {})).toThrow('native_result_tool_schema_missing')
    }
  })
  it('preserves Canvas asset binding and detachment receipts', () => {
    check('canvas_bind_asset', { ok: false, code: 'workflow_revision_conflict' }); check('canvas_detach_asset', { ok: true, workflowId: 'w', workflowRevision: 3, nodeId: 'node', assetId: 'asset' })
  })
  it('preserves the original candidate identities without exposing paths', () => {
    const acknowledgement = {
      ok: true, workflowId: 'workflow', workflowRevision: 3, nodeId: 'node', assetId: 'asset',
      adoptedCandidate: { runId: 'original-run', artifactId: 'original-artifact', active: false },
    }
    expect(check('canvas_bind_asset', {
      ...acknowledgement,
      adoptedCandidate: { ...acknowledgement.adoptedCandidate, localFilePath: 'C:/fixture/original.png' },
    })).toEqual(acknowledgement)
    expect(() => validateNativeChatCanvasResult('canvas_bind_asset', {
      ...acknowledgement, adoptedCandidate: { runId: 'orphaned-run', active: true },
    })).toThrow()
  })
  it('keeps exact AV workflow lineage in the closed native recipe DTO without exposing files', () => {
    const source = { edgeId: 'picture-link', sourceNodeId: 'separator', sourcePort: 'silentVideo', targetTrack: 'sequencePicture',
      contentId: `${'a'.repeat(64)}.mp4`, contentHash: 'a'.repeat(64), durationMs: 2500 }
    const receipt = { workflowId: 'workflow', operationId: 'film-1', nodeId: 'named-output', state: 'succeeded',
      name: 'Opening', workflowRun: true, current: false, durationMs: 2500,
      lineage: { graphRevision: 3, sequenceRevision: 1, upstreamOperationId: 'separation-1', inputs: [source] } }
    expect(check('canvas_run_local_media_recipe', receipt)).toEqual(receipt)
    expect(check('canvas_run_local_media_recipe_read', { ...receipt, lineage: { ...receipt.lineage,
      inputs: [{ ...source, filePath: 'C:/private/file.mp4' }] } })).toEqual(receipt)
    expect(() => validateNativeChatCanvasResult('canvas_run_local_media_recipe_read', { ...receipt, lineage: { ...receipt.lineage,
      inputs: [{ ...source, targetTrack: 'anotherTrack' }] } })).toThrow()
  })

})
