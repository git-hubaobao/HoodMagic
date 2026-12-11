import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { CanvasLeaveService } from './CanvasLeaveService'

const input = { sessionId: 'editor', draftRevision: 4, baseRevision: 0, workflow: createPrimaryWorkflow('canvas') }
function harness() {
  const receipt = { id: 'copy', workflowId: input.workflow.id, draftRevision: 4, contentHash: 'hash' }
  const repository = { checkpoint: vi.fn(async () => receipt), discardSession: vi.fn(async () => {}) }
  const prompt = vi.fn(async (_retained: boolean) => 'stay' as 'stay' | 'retain' | 'export' | 'discard')
  const exportDraft = vi.fn(async () => true)
  return { repository, prompt, exportDraft, service: new CanvasLeaveService(repository, { prompt, exportDraft }) }
}
describe('T03 / AC05-06 explicit Canvas leave', () => {
  it('allows only an explicit keep-copy choice after durable checkpoint', async () => {
    const h = harness()
    expect(await h.service.prepare(input)).toEqual({ kind: 'stay' })
    h.prompt.mockResolvedValue('retain')
    expect(await h.service.prepare(input)).toEqual({ kind: 'recovery_saved' })
    expect(h.repository.discardSession).not.toHaveBeenCalled()
  })
  it('does not manufacture saved status when storage and recovery both fail', async () => {
    const h = harness()
    h.repository.checkpoint.mockRejectedValue(new Error('disk unavailable'))
    h.prompt.mockResolvedValue('retain')
    expect(await h.service.prepare(input)).toEqual({ kind: 'stay' })
    expect(h.prompt).toHaveBeenCalledWith(false)
    h.prompt.mockResolvedValue('export')
    h.exportDraft.mockResolvedValue(false)
    expect(await h.service.prepare(input)).toEqual({ kind: 'stay' })
    h.exportDraft.mockResolvedValue(true)
    expect(await h.service.prepare(input)).toEqual({ kind: 'exported' })
  })
  it('discards only this session after explicit consent and fails closed if cleanup fails', async () => {
    const h = harness()
    h.repository.checkpoint.mockRejectedValue(new Error('disk unavailable'))
    h.prompt.mockResolvedValue('discard')
    expect(await h.service.prepare(input)).toEqual({ kind: 'discarded' })
    expect(h.repository.discardSession).toHaveBeenCalledWith(input)
    h.repository.discardSession.mockRejectedValue(new Error('cleanup unavailable'))
    await expect(h.service.prepare(input)).rejects.toThrow('cleanup unavailable')
  })
})
