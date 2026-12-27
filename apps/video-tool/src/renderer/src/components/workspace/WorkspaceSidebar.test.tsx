import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { VideoToolSessionState } from '../../../../shared/video'

import { executeWorkspaceItemMove, WorkspaceSidebar } from './WorkspaceSidebar'

const source = [
  './WorkspaceSidebar.tsx',
  './WorkspaceItemRow.tsx',
  './useWorkspaceSidebarController.ts',
  './workspaceSidebarActions.ts',
  './WorkspaceSidebarDialog.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const styles = readFileSync(new URL('../../styles.css', import.meta.url), 'utf8')
const polish = readFileSync(new URL('../../polish.css', import.meta.url), 'utf8')

const session = (): VideoToolSessionState => ({
  projects: [],
  conversations: [],
  folders: [
    {
      id: 'folder-a',
      name: 'Campaign',
      createdAt: '2026-07-14T00:00:00.000Z',
      updatedAt: '2026-07-14T00:00:00.000Z',
      sortOrder: 0,
    },
    {
      id: 'folder-b',
      name: 'Archive',
      createdAt: '2026-07-14T00:00:00.000Z',
      updatedAt: '2026-07-14T00:00:00.000Z',
      sortOrder: 1,
    },
  ],
  workspaceItems: [
    {
      id: 'canvas-b',
      kind: 'canvas',
      workflowOwnerId: 'private-owner-b',
      title: 'Review canvas',
      folderId: 'folder-a',
      createdAt: '2026-07-14T00:00:00.000Z',
      updatedAt: '2026-07-14T00:00:00.000Z',
      sortOrder: 0,
    },
    {
      id: 'canvas-a',
      kind: 'canvas',
      title: 'Launch canvas',
      folderId: 'folder-a',
      createdAt: '2026-07-14T00:00:00.000Z',
      updatedAt: '2026-07-14T00:00:00.000Z',
      sortOrder: 1,
      workflowOwnerId: 'private-owner-a',
    },
  ],
  activeWorkspaceItem: { id: 'canvas-b', kind: 'canvas' },
})

const renderSidebar = () => renderToStaticMarkup(createElement(WorkspaceSidebar, {
  session: session(), language: 'en',
  onCreateFolder: async () => undefined, onRenameFolder: async () => undefined, onDeleteFolder: async () => undefined,
  onSelectItem: async () => undefined, onRenameItem: async () => undefined, onMoveItem: async () => session(), onDeleteItem: async () => undefined,
  onSessionChange: () => undefined, onMoveError: () => undefined,
}))

describe('WorkspaceSidebar', () => {
  it('owns base Workspace/sidebar/dialog/drop/focus geometry in styles.css only', () => {
    for (const selector of [
      '.new-task-button',
      '.workspace-tree',
      '.workspace-folder-row',
      '.workspace-folder-disclosure',
      '.workspace-item-row',
      '.workspace-item-row[data-selected="true"]',
      '.workspace-item-row:focus-within',
      '.workspace-dialog',
      '.workspace-kind-grid',
      '.workspace-kind-card[data-selected="true"]',
      '.workspace-empty-state',
    ]) {
      expect(styles).toContain(selector)
    }
    expect(polish).not.toMatch(/\.workspace-tree|\.workspace-folder-row|\.workspace-dialog|\.workspace-kind-grid/u)
  })

  it('uses the shared portal menu for both folders and items', () => {
    const markup = renderSidebar()
    expect(markup.match(/class="action-menu workspace-actions workspace-folder-actions"/gu)).toHaveLength(2)
    expect(markup.match(/class="action-menu workspace-actions workspace-item-actions"/gu)).toHaveLength(2)
    expect(markup.match(/aria-haspopup="menu"/gu)).toHaveLength(4)
    expect(markup).not.toContain('<details')
    expect(markup).not.toContain('role="menu"')
  })

  it('commits a successful move only after IPC, keeps selection, and expands the target', async () => {
    const original = session()
    const moved: VideoToolSessionState = {
      ...original,
      workspaceItems: original.workspaceItems.map((item) =>
        item.id === 'canvas-b' ? { ...item, folderId: 'folder-b', sortOrder: 0 } : item,
      ),
    }
    const order: string[] = []
    const move = vi.fn(async () => {
      order.push('ipc')
      return moved
    })
    const commit = vi.fn((next: VideoToolSessionState) => {
      order.push('commit')
      expect(next.activeWorkspaceItem).toEqual({ id: 'canvas-b', kind: 'canvas' })
    })
    const expand = vi.fn(() => order.push('expand'))

    await expect(
      executeWorkspaceItemMove({
        session: original,
        itemId: 'canvas-b',
        targetFolderId: 'folder-b',
        move,
        commit,
        expand,
      }),
    ).resolves.toBe(true)
    expect(move).toHaveBeenCalledWith('canvas-b', 'folder-b')
    expect(commit).toHaveBeenCalledWith(moved)
    expect(expand).toHaveBeenCalledWith('folder-b')
    expect(order).toEqual(['ipc', 'commit', 'expand'])
  })

  it('makes current-folder moves a no-op and leaves session untouched on IPC failure', async () => {
    const original = session()
    const snapshot = JSON.stringify(original)
    const move = vi.fn(async () => Promise.reject(new Error('move failed')))
    const commit = vi.fn()
    const expand = vi.fn()

    await expect(
      executeWorkspaceItemMove({
        session: original,
        itemId: 'canvas-b',
        targetFolderId: 'folder-a',
        move,
        commit,
        expand,
      }),
    ).resolves.toBe(false)
    expect(move).not.toHaveBeenCalled()

    await expect(
      executeWorkspaceItemMove({
        session: original,
        itemId: 'canvas-b',
        targetFolderId: 'folder-b',
        move,
        commit,
        expand,
      }),
    ).rejects.toThrow('move failed')
    expect(commit).not.toHaveBeenCalled()
    expect(expand).not.toHaveBeenCalled()
    expect(JSON.stringify(original)).toBe(snapshot)
  })

  it('renders exactly one selected item while folder rows are disclosures only', () => {
    const markup = renderSidebar()

    expect(markup.match(/data-selected="true"/gu)).toHaveLength(1)
    expect(markup).toContain('aria-current="page"')
    expect(markup).toContain('aria-expanded="true"')
    expect(markup).toContain('Review canvas')
    expect(markup).toContain('Launch canvas')
    expect(markup).toContain('class="workspace-folder-label"')
    expect(markup).toContain('class="workspace-folder-count" title="2 tasks">2</small>')
    expect(markup).toContain('class="workspace-item-title">Review canvas</strong>')
    expect(markup).toContain('class="workspace-item-title">Launch canvas</strong>')
    expect(markup).not.toContain('workspace-item-meta')
    expect(markup).toContain('aria-description="Canvas" title="Review canvas · Canvas"')
    expect(markup).toContain('aria-description="Canvas" title="Launch canvas · Canvas"')
    expect(markup).toMatch(/class="workspace-folder-disclosure"[^>]*>[\s\S]*?workspace-folder-label[\s\S]*?Campaign[\s\S]*?workspace-folder-count[\s\S]*?<\/button>/u)
    expect(markup).not.toContain('{folder}')
    expect(markup).not.toContain('undefined')
  })

  it('renders draggable rows without an active dragging or drop state before a gesture', () => {
    const markup = renderSidebar()
    expect(markup.match(/data-dragging="false"/gu)).toHaveLength(2)
    expect(markup.match(/draggable="true"/gu)).toHaveLength(2)
    expect(markup.match(/data-kind="canvas"/gu)).toHaveLength(2)
    expect(markup).not.toContain('data-kind="chat"')
    expect(markup).toContain('data-open="true"')
    expect(markup).not.toContain('data-dragging="true"')
    expect(markup).not.toContain('data-drop-state=')
  })

  it('keeps folder disclosure free of selection writes and shares one move path for drag and menu', () => {
    const toggleSection = source.slice(source.indexOf('const toggleFolder'), source.indexOf('const expandFolder'))
    expect(toggleSection).not.toContain('onSelectItem')
    expect(toggleSection).not.toContain('setActiveWorkspaceItem')
    expect(source).toContain('decodeWorkspaceDragPayload')
    expect(source.match(/void moveItem\(/gu)).toHaveLength(2)
    expect(source).not.toMatch(/moveConversation|setActiveProject|setActiveConversation/u)
  })

  it('exposes folder and item CRUD plus the same accessible Move to menu for Canvas items', () => {
    for (const callback of [
      'onCreateFolder',
      'onRenameFolder',
      'onDeleteFolder',
      'onRenameItem',
      'onMoveItem',
      'onDeleteItem',
    ]) {
      expect(source).toContain(callback)
    }
    expect(source).not.toContain('role="menu"')
    expect(source).not.toContain('role="menuitem"')
    expect(source).not.toMatch(/createVideoTask|runWorkflowNode/u)

    const deleteFolderSection = source.slice(
      source.indexOf('const requestDeleteFolder'),
      source.indexOf('const requestRenameItem'),
    )
    expect(deleteFolderSection).toContain('copy.confirmDeleteFolder')
    expect(deleteFolderSection).toContain('onDeleteFolder(folder.id)')
    expect(deleteFolderSection).not.toContain('onDeleteItem')
  })
})
