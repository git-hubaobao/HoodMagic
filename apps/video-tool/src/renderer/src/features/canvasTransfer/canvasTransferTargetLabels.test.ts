import { describe, expect, it } from 'vitest'
import type { ChatResultCanvasReceipt, ChatResultCanvasTargetOption } from '../../../../shared/ipc/chatResultCanvasTransfer'
import { canvasTransferReceiptTargetTitle, canvasTransferTargetLabels } from './canvasTransferTargetLabels'

const target = (workspaceItemId: string, title: string, folderTitle?: string): ChatResultCanvasTargetOption => ({
  workspaceItemId, workflowId: `workflow-${workspaceItemId}`, title, graphRevision: 7,
  ...(folderTitle === undefined ? {} : { folderTitle }),
})
const receipt: ChatResultCanvasReceipt = {
  operationId: 'operation', state: 'published', targetWorkspaceItemId: 'canvas-B', targetTitle: 'Shared',
  workflowId: 'workflow-canvas-B', nodeId: 'permanent-node', runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 8,
}

describe('Canvas target display labels, never business identities', () => {
  it.each(['zh', 'en'] as const)('numbers only colliding display labels within each folder in %s without mutating DTOs or order', (language) => {
    const options = Object.freeze([
      Object.freeze(target('canvas-A', 'Shared', 'Folder A')),
      Object.freeze(target('canvas-B', 'Shared', 'Folder A')),
      Object.freeze(target('canvas-C', 'Shared', 'Folder B')),
      Object.freeze(target('canvas-D', 'Unique')),
    ])
    const original = structuredClone(options)
    const labels = canvasTransferTargetLabels(options, language)
    const ordinal = language === 'zh' ? '同名' : 'Same name'
    expect([...labels]).toEqual([
      ['canvas-A', `Shared · Folder A · ${ordinal} 1`],
      ['canvas-B', `Shared · Folder A · ${ordinal} 2`],
      ['canvas-C', 'Shared · Folder B'],
      ['canvas-D', 'Unique'],
    ])
    expect(options).toEqual(original)
    expect([...labels.values()].join('')).not.toMatch(/canvas-[A-D]|workflow-/u)
    expect(canvasTransferTargetLabels(options, language)).toEqual(labels)
  })

  it.each(['zh', 'en'] as const)('also distinguishes an actual folder named like the root hint in %s', (language) => {
    const root = language === 'zh' ? '根目录' : 'Root'
    const ordinal = language === 'zh' ? '同名' : 'Same name'
    expect([...canvasTransferTargetLabels([
      target('canvas-A', 'Shared'), target('canvas-B', 'Shared', root),
    ], language).values()]).toEqual([
      `Shared · ${root} · ${ordinal} 1`, `Shared · ${root} · ${ordinal} 2`,
    ])
  })

  it('treats missing/empty folder hints as the root and numbers them consistently', () => {
    expect([...canvasTransferTargetLabels([
      target('canvas-A', 'Shared'), target('canvas-B', 'Shared', ''), target('canvas-C', 'Shared', '  '),
    ], 'en').values()]).toEqual([
      'Shared · Root · Same name 1', 'Shared · Root · Same name 2', 'Shared · Root · Same name 3',
    ])
    expect([...canvasTransferTargetLabels([], 'en')]).toEqual([])
  })

  it('uses the same qualified receipt title, respects a Main rename, and does not mutate the raw receipt', () => {
    const options = [target('canvas-A', 'Shared', 'Folder'), target('canvas-B', 'Shared', 'Folder')]
    expect(canvasTransferReceiptTargetTitle(receipt, options, 'en')).toBe('Shared · Folder · Same name 2')
    const renamed = { ...receipt, targetTitle: 'Main renamed Canvas' }
    expect(canvasTransferReceiptTargetTitle(renamed, options, 'en')).toBe('Main renamed Canvas · Folder')
    expect(receipt.targetTitle).toBe('Shared')
    expect(renamed.targetTitle).toBe('Main renamed Canvas')
  })

  it('keeps the captured ordinal during recovery without a loaded target list, and uses the receipt for a new target', () => {
    const captured = 'Shared · Root · Same name 2'
    expect(canvasTransferReceiptTargetTitle(receipt, [], 'en', captured)).toBe(captured)
    expect(canvasTransferReceiptTargetTitle({ ...receipt, targetWorkspaceItemId: 'new-canvas', targetTitle: 'Created' }, [], 'en')).toBe('Created')
  })
})
