import { createHash } from 'node:crypto'
import { createAcceptedGenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import { TextGenerationExecutor } from './TextGenerationExecutor'
const bytes = new Uint8Array([1,2,3])
const hash = createHash('sha256').update(bytes).digest('hex')
const clock = { now: () => '2026-10-16T00:00:00.000Z' }
let id = 0
const ids = { nextId: (prefix: string) => prefix + (++id) }
const cancellation = { aborted: false, throwIfAborted: () => undefined }
function fixture(kind: 'video' | 'audio', mode = 'native', model = 'doubao-seed-2-1-lite-260915') {
  const descriptor = { kind, inputId: hash, contentHash: hash, contentIdentity: 'sha256:' + hash, name: kind,
    mimeType: kind === 'video' ? 'video/mp4' : 'audio/mpeg', sizeBytes: bytes.length, durationSeconds: 2,
    processing: kind === 'video' ? { mode, startSeconds: 0, endSeconds: 2, maxFrames: 1 } : { mode } }
  const run = createAcceptedGenerationRun({
    type: 'start_generation', commandId: 'cmd-' + (++id), workflowId: 'workflow', nodeId: 'node', mediaKind: 'text',
    inputSnapshot: { prompt: 'Describe', attachments: [descriptor] } as JsonObject,
    configurationSnapshot: { providerId: 'profile', providerProfileId: 'profile', providerConnectionId: 'connection',
      modelConfigId: 'model', model, upstreamModel: model, adapterId: 'volcengine.ark-chat-completions',
      contractVersion: 1, maxTokens: 256 }, submittedBy: 'user', expectedNodeRevision: 1,
  }, 1, { clock, ids })
  return { run, clock, ids, cancellation }
}
describe('native text preparation preserves original intent', () => {
  it.each(['video', 'audio'] as const)('passes verified %s originals separately from text/image content', async kind => {
    const generate = vi.fn(async () => ({ text: 'unused', model: 'unused', warnings: [] }))
    const executor = new TextGenerationExecutor({ generate }, undefined, undefined, undefined, {
      resolve: async () => ({ kind, method: 'native', mimeType: kind === 'video' ? 'video/mp4' : 'audio/mpeg', bytes }),
    })
    const prepared = await executor.prepare(fixture(kind))
    expect(prepared.request.nativeMedia).toEqual([{ kind, mimeType: kind === 'video' ? 'video/mp4' : 'audio/mpeg', bytes, contentHash: hash }])
    expect(prepared.request.content).toEqual([{ type: 'text', text: 'user: Describe' }])
    expect(generate).not.toHaveBeenCalled()
    expect(JSON.stringify(fixture(kind).run.inputSnapshot)).not.toContain('AQID')
  })
  it('rejects native resolution for a historical frame-only snapshot and unknown model', async () => {
    const executor = new TextGenerationExecutor({ generate: vi.fn() }, undefined, undefined, undefined, {
      resolve: async () => ({ kind: 'video', method: 'native', mimeType: 'video/mp4', bytes }),
    })
    await expect(executor.prepare(fixture('video', 'frame-analysis'))).rejects.toThrow(/immutable original/)
    await expect(executor.prepare(fixture('video', 'native', 'unknown-model'))).rejects.toThrow(/does not admit/)
  })
  it('rejects a changed original before any provider submission', async () => {
    const executor = new TextGenerationExecutor({ generate: vi.fn() }, undefined, undefined, undefined, {
      resolve: async () => ({ kind: 'audio', method: 'native', mimeType: 'audio/mpeg', bytes: new Uint8Array([3,2,1]) }),
    })
    await expect(executor.prepare(fixture('audio'))).rejects.toThrow(/immutable original/)
  })
})
