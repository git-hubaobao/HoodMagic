import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatResultCanvasReceipt } from '../../../../shared/ipc/chatResultCanvasTransfer'
import type { VideoToolSessionState } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { generationSourceFocus } from '../usage/GenerationSourceFocus'
import { openTransferredCanvas } from './openTransferredCanvas'

const receipt: ChatResultCanvasReceipt = {
  operationId: 'operation', state: 'published', targetWorkspaceItemId: 'target-canvas', targetTitle: 'Canvas',
  workflowId: 'permanent-workflow', nodeId: 'permanent-node', runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 11,
}
const session = (kind: 'chat' | 'canvas', id: string): VideoToolSessionState => ({
  projects: [], conversations: [], folders: [], workspaceItems: [], activeWorkspaceItem: { id, kind },
})
afterEach(() => {
  const request = generationSourceFocus.snapshot()
  if (request) generationSourceFocus.consume(request.sequence)
})
describe('explicit Open Canvas after successful transfer', () => {
  it('waits for the existing save barrier and then requests the permanent V1 node, not a title/current selection', async () => {
    const order: string[] = []
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    const unregister = workspaceLeaveBarrier.register({ id: 'transfer-navigation-test', prepare: async () => { order.push('save'); await hold } })
    const api = { setActiveWorkspaceItem: vi.fn(async (id: string) => { order.push('activate'); return session('canvas', id) }) }
    const onSession = vi.fn(() => { order.push('session') }), onWorkspace = vi.fn(() => { order.push('workspace') })
    try {
      const operation = openTransferredCanvas(receipt, { api, onSession, onWorkspace })
      await Promise.resolve(); await Promise.resolve()
      expect(order).toEqual(['save'])
      expect(api.setActiveWorkspaceItem).not.toHaveBeenCalled()
      release()
      await operation
      expect(order).toEqual(['save', 'activate', 'session', 'workspace'])
      expect(api.setActiveWorkspaceItem).toHaveBeenCalledWith('target-canvas')
      expect(generationSourceFocus.snapshot()).toMatchObject({
        owner: { kind: 'canvas', workspaceItemId: 'target-canvas', workflowId: 'permanent-workflow', nodeId: 'permanent-node' },
        runId: 'V1-run',
      })
    } finally { release(); unregister() }
  })
  it('does not publish a focus request or renderer navigation for a missing/wrong target', async () => {
    const api = { setActiveWorkspaceItem: vi.fn(async () => session('chat', 'original-chat')) }
    const onSession = vi.fn(), onWorkspace = vi.fn()
    await expect(openTransferredCanvas(receipt, { api, onSession, onWorkspace })).rejects.toThrow()
    expect(onSession).not.toHaveBeenCalled()
    expect(onWorkspace).not.toHaveBeenCalled()
    expect(generationSourceFocus.snapshot()).toBeUndefined()
  })
})
