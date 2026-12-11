import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import type {
  AddChatResultToCanvasRequest,
  ChatResultCanvasReceipt,
  ChatResultCanvasTargetOption,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import { AddChatResultToCanvasDialog } from './AddChatResultToCanvasDialog'
import { ChatResultCanvasTransferNotice } from './ChatResultCanvasTransferNotice'
import {
  ChatResultCanvasTransferController,
  type CanvasTransferUiApi,
  type PendingCanvasTransferStore,
} from './ChatResultCanvasTransferController'

// Only the portal/focus shell is replaced. Render production Dialog,
// FormSelect/SelectMenu, Notice and controller in Node; never start Electron.
vi.mock('../../components/ModalSurface', () => ({
  ModalSurface: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
}))

const source = {
  kind: 'image_artifact' as const, workspaceItemId: 'source-chat', taskId: 'image-task', artifactId: 'clicked-second-image',
}
const target = (id: string, folderTitle?: string): ChatResultCanvasTargetOption => ({
  workspaceItemId: id, workflowId: `workflow-${id}`, title: 'Shared Canvas', graphRevision: 7,
  ...(folderTitle === undefined ? {} : { folderTitle }),
})
function fixture(targets: readonly ChatResultCanvasTargetOption[]) {
  let saved: ReturnType<PendingCanvasTransferStore['load']>
  const store: PendingCanvasTransferStore = {
    load: () => saved, save: (value) => { saved = value }, clear: () => { saved = undefined },
    recent: () => undefined, remember: vi.fn(),
  }
  const api = {
    listChatResultCanvasTargets: vi.fn(async () => targets),
    addChatResultToCanvas: vi.fn(async (request: AddChatResultToCanvasRequest): Promise<ChatResultCanvasReceipt> => ({
      operationId: request.operationId, state: 'published',
      targetWorkspaceItemId: request.target.kind === 'existing' ? request.target.workspaceItemId : 'new-canvas',
      targetTitle: request.target.kind === 'new' ? request.target.title : 'Shared Canvas',
      workflowId: 'workflow-canvas-B', nodeId: 'permanent-node', runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 8,
    })),
    getChatResultCanvasTransferReceipt: vi.fn(async (_operationId: string): Promise<ChatResultCanvasReceipt | undefined> => undefined),
    onChatResultCanvasTransferred: vi.fn(() => () => undefined),
  } satisfies CanvasTransferUiApi
  const controller = new ChatResultCanvasTransferController({ api, store, operationId: () => 'exact-operation' })
  return {
    api, store, controller,
    open: () => controller.open({ source, mediaKind: 'image', title: 'Second image' }),
  }
}
function selectedLabel(controller: ChatResultCanvasTransferController, language: InterfaceLanguage) {
  const markup = renderToStaticMarkup(<AddChatResultToCanvasDialog controller={controller} language={language} />)
  const match = /data-value="([^"]*)"[^>]*>[\s\S]*?<span>([^<]*)<\/span>/u.exec(markup)
  if (!match) throw new Error('Expected the production target selection trigger')
  return { workspaceItemId: match[1], label: match[2] }
}

describe('common Canvas target labels without native UI', () => {
  it.each([
    ['zh', undefined, 'Shared Canvas · 根目录 · 同名 1', 'Shared Canvas · 根目录 · 同名 2'],
    ['en', undefined, 'Shared Canvas · Root · Same name 1', 'Shared Canvas · Root · Same name 2'],
    ['zh', 'Folder', 'Shared Canvas · Folder · 同名 1', 'Shared Canvas · Folder · 同名 2'],
    ['en', 'Folder', 'Shared Canvas · Folder · Same name 1', 'Shared Canvas · Folder · Same name 2'],
  ] as const)('distinguishes same-title targets in the same folder in %s (%s)', async (language, folder, first, second) => {
    const f = fixture([target('canvas-A', folder), target('canvas-B', folder)])
    await f.open()
    expect(f.controller.snapshot().selectedId).toBe('')
    f.controller.selectExisting('canvas-A')
    expect(selectedLabel(f.controller, language)).toEqual({ workspaceItemId: 'canvas-A', label: first })
    f.controller.selectExisting('canvas-B')
    expect(selectedLabel(f.controller, language)).toEqual({ workspaceItemId: 'canvas-B', label: second })
    expect(f.api.addChatResultToCanvas).not.toHaveBeenCalled()
  })

  it.each(['zh', 'en'] as const)('retains root/folder context but does not number distinguishable targets in %s', async (language) => {
    const f = fixture([target('canvas-A'), target('canvas-B', 'Folder')])
    await f.open()
    f.controller.selectExisting('canvas-A')
    expect(selectedLabel(f.controller, language)).toEqual({
      workspaceItemId: 'canvas-A', label: `Shared Canvas · ${language === 'zh' ? '根目录' : 'Root'}`,
    })
    f.controller.selectExisting('canvas-B')
    expect(selectedLabel(f.controller, language)).toEqual({ workspaceItemId: 'canvas-B', label: 'Shared Canvas · Folder' })
  })

  it.each(['zh', 'en'] as const)('keeps the chosen disambiguated title in the journal and success notice without changing the receipt or request (%s)', async (language) => {
    const f = fixture([target('canvas-A'), target('canvas-B')])
    await f.open()
    f.controller.selectExisting('canvas-B')
    let resolve!: (receipt: ChatResultCanvasReceipt) => void
    f.api.addChatResultToCanvas.mockImplementation(() => new Promise((yes) => { resolve = yes }))
    const submitted = f.controller.submit(language)
    const label = language === 'zh' ? 'Shared Canvas · 根目录 · 同名 2' : 'Shared Canvas · Root · Same name 2'
    expect(f.store.load()?.targetTitle).toBe(label)
    const request = f.api.addChatResultToCanvas.mock.calls[0]?.[0]
    expect(request).toEqual({
      operationId: 'exact-operation', source,
      target: { kind: 'existing', workspaceItemId: 'canvas-B', expectedGraphRevision: 7 },
    })
    const receipt: ChatResultCanvasReceipt = {
      operationId: 'exact-operation', state: 'published', targetWorkspaceItemId: 'canvas-B', targetTitle: 'Shared Canvas',
      workflowId: 'workflow-canvas-B', nodeId: 'permanent-node', runId: 'V1-run', artifactId: 'V1-artifact', graphRevision: 8,
    }
    resolve(receipt)
    await submitted
    const markup = renderToStaticMarkup(<ChatResultCanvasTransferNotice controller={f.controller} language={language} />)
    expect(markup).toContain(language === 'zh' ? `已添加到「${label}」` : `Added to “${label}”`)
    expect(markup).not.toContain('canvas-B')
    expect(markup).not.toContain('workflow-canvas-B')
    expect(f.controller.snapshot().receipt).toEqual(receipt)
    expect(f.store.load()).toBeUndefined()
    expect(f.api.addChatResultToCanvas).toHaveBeenCalledTimes(1)
  })

  it('keeps a unique root Canvas label concise', async () => {
    const f = fixture([target('canvas-B')])
    await f.open()
    expect(selectedLabel(f.controller, 'en')).toEqual({ workspaceItemId: 'canvas-B', label: 'Shared Canvas' })
  })
})
