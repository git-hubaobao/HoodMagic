import { describe, expect, it, vi } from 'vitest'

import {
  CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS,
  CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
} from '../../shared/ipc/canvasMaterialMention'
import { registerCanvasVideoMaterialMentionIpc } from './registerCanvasVideoMaterialMentionIpc'

const handlerHarness = () => {
  const handlers = new Map<string, (event: unknown, request: unknown) => unknown>()
  return {
    handlers,
    registrar: {
      handle: (channel: string, handler: (event: unknown, request: unknown) => unknown) =>
        handlers.set(channel, handler),
    },
  }
}

describe('registerCanvasVideoMaterialMentionIpc', () => {
  it('exposes a Main-owned candidate projection only to trusted Canvas renderers', async () => {
    const harness = handlerHarness()
    const listCandidates = vi.fn(async () => ({
      workflowId: 'workflow-1',
      workflowRevision: 3,
      candidates: [],
    }))
    registerCanvasVideoMaterialMentionIpc({
      service: { listCandidates, choose: vi.fn() } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: harness.registrar as never,
    })

    const handler = harness.handlers.get(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.getCandidates)
    if (!handler) throw new Error('Candidates handler was not registered.')
    await expect(handler({}, { workflowId: 'workflow-1', targetVideoNodeId: 'video-1' })).resolves.toEqual({
      workflowId: 'workflow-1',
      workflowRevision: 3,
      candidates: [],
    })
    expect(listCandidates).toHaveBeenCalledWith({ workflowId: 'workflow-1', targetVideoNodeId: 'video-1' })
  })

  it('returns a serializable failure union for invalid command input without invoking Main business logic', async () => {
    const harness = handlerHarness()
    const choose = vi.fn()
    registerCanvasVideoMaterialMentionIpc({
      service: { listCandidates: vi.fn(), choose } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: harness.registrar as never,
    })

    const handler = harness.handlers.get(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.choose)
    if (!handler) throw new Error('Choose handler was not registered.')
    await expect(
      handler(
        {},
        {
          commandId: 'mention-1',
          workflowId: 'workflow-1',
          expectedWorkflowRevision: 3,
          targetVideoNodeId: 'video-1',
          source: { kind: 'canvas_node', sourceNodeId: 'image-1' },
          serializedPromptWithPlaceholder: 'missing canonical placeholder',
        },
      ),
    ).resolves.toEqual({ ok: false, code: 'material_mention_invalid' })
    expect(choose).not.toHaveBeenCalled()
  })

  it('forwards a validated pick intent and preserves Main business error codes as a union', async () => {
    const harness = handlerHarness()
    const choose = vi.fn(async () => ({ ok: false as const, code: 'material_mention_selection_missing' as const }))
    registerCanvasVideoMaterialMentionIpc({
      service: { listCandidates: vi.fn(), choose } as never,
      isTrustedRenderer: vi.fn(() => true),
      registrar: harness.registrar as never,
    })

    const handler = harness.handlers.get(CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS.choose)
    if (!handler) throw new Error('Choose handler was not registered.')
    const request = {
      commandId: 'mention-2',
      workflowId: 'workflow-1',
      expectedWorkflowRevision: 3,
      targetVideoNodeId: 'video-1',
      source: { kind: 'canvas_node', sourceNodeId: 'image-1' },
      serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    }
    await expect(handler({}, request)).resolves.toEqual({ ok: false, code: 'material_mention_selection_missing' })
    expect(choose).toHaveBeenCalledWith(request)
  })
})
