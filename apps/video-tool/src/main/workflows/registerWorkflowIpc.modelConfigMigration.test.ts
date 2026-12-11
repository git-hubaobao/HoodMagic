import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { registerWorkflowIpc, WORKFLOW_IPC_CHANNELS, type WorkflowIpcHandler } from './registerWorkflowIpc'

describe('registerWorkflowIpc Canvas model identity migration', () => {
  it('uses the Main migration-aware primary workflow read for Canvas items', async () => {
    const handlers = new Map<string, WorkflowIpcHandler>()
    const expected = {
      ...createPrimaryWorkflow('canvas-owner', '2026-09-05T00:00:00.000Z'),
      revision: 1,
    }
    const getPrimaryWorkflow = vi.fn()
    const getPrimaryWorkflowWithModelConfigMigration = vi.fn().mockResolvedValue(expected)
    registerWorkflowIpc(
      {
        handle: (channel, handler) => {
          handlers.set(channel, handler)
        },
      },
      {
        repository: {
          getPrimaryWorkflow,
          getPrimaryWorkflowWithModelConfigMigration,
          applyCanvasCommand: vi.fn(),
          saveWorkflow: vi.fn(),
          listRuns: vi.fn(),
          selectRun: vi.fn(),
        },
        runner: {
          runNode: vi.fn(),
          retryRun: vi.fn(),
          cancelRun: vi.fn(),
        },
        getCanvasWorkflowOwner: vi.fn().mockResolvedValue('canvas-owner'),
        getLegacyPrimaryWorkflowOwner: vi.fn(),
        publish: vi.fn(),
      },
    )
    const handler = handlers.get(WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem)
    if (!handler) throw new Error('Canvas workflow handler was not registered.')

    await expect(handler({}, 'canvas-item')).resolves.toEqual(expected)
    expect(getPrimaryWorkflowWithModelConfigMigration).toHaveBeenCalledExactlyOnceWith(
      'canvas-owner',
      expect.any(Function),
    )
    expect(getPrimaryWorkflow).not.toHaveBeenCalled()
  })
})
