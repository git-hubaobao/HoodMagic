import type { VideoAnnotationSaveRequest } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createVideoAnnotationTargetSaver } from './videoAnnotationTargetSave'

const ref = { id: 'document', version: 1, sourceRevision: 'source-v1' }
const input: VideoAnnotationSaveRequest = {
  source: { kind: 'asset', assetId: 'source' },
  previous: ref,
  keyframes: [{ frameId: 'frame', entryId: 'entry', description: 'Change the dog', objects: [] }],
}
const receipt = { operationId: 'receipt', document: { ...ref, version: 2 }, materials: [], targetRevision: 2 }
describe('annotation target save identity', () => {
  it('freezes the complete prompt snapshot and updates its expected baseline only after acknowledgement', async () => {
    const baseline = { prompt: 'Before', annotationPrompt: { schemaVersion: 1 as const, bindings: [] } }
    const next = { ...baseline, prompt: 'The final character 字' }
    const send = vi
      .fn()
      .mockRejectedValueOnce(Error('lost acknowledgement'))
      .mockResolvedValue({
        ...receipt,
        ...next,
      })
    const save = createVideoAnnotationTargetSaver(ref, send, undefined, baseline)
    await expect(save(input, next)).rejects.toThrow('lost acknowledgement')
    await save(input, next)
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      ...next,
      expectedPrompt: baseline.prompt,
      expectedAnnotationPrompt: baseline.annotationPrompt,
    })
    expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0])
    await save(input, { ...next, prompt: 'Second edit' })
    expect(send.mock.calls[2]?.[0]).toMatchObject({
      prompt: 'Second edit',
      expectedPrompt: next.prompt,
    })
  })
  it('retries a lost acknowledgement with the identical operation and frozen expected version', async () => {
    const send = vi.fn().mockRejectedValueOnce(Error('lost acknowledgement')).mockResolvedValue(receipt)
    const accepted = vi.fn()
    const save = createVideoAnnotationTargetSaver(ref, send, accepted)
    await expect(save(input)).rejects.toThrow('lost acknowledgement')
    await expect(save(input)).resolves.toEqual(receipt.document)
    expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0])
    await save(input)
    expect(send).toHaveBeenCalledTimes(2)
    expect(accepted).toHaveBeenCalledOnce()
  })
  it('shares an in-flight identical save, rejects a different snapshot, and versions a new edit', async () => {
    let complete!: (value: typeof receipt) => void
    const send = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            complete = resolve
          }),
      )
      .mockResolvedValue(receipt)
    const save = createVideoAnnotationTargetSaver(ref, send)
    const first = save(input),
      second = save(input)
    await expect(save({ ...input, keyframes: [] })).rejects.toThrow('already pending')
    complete(receipt)
    expect(await first).toEqual(await second)
    await save({ ...input, keyframes: [{ ...input.keyframes[0]!, description: 'New description' }] })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]?.[0].operationId).not.toBe(send.mock.calls[0]?.[0].operationId)
    expect(send.mock.calls[1]?.[0].expectedAnnotationDocument).toEqual(receipt.document)
  })
})
