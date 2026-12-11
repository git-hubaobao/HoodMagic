import type { WorkspaceItem, VideoFolder } from '@hoodmagic/storage'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import {
  NewTaskDialog,
  createDefaultNewTaskDraft,
  createNewTaskRequest,
  nextNewTaskKindForKey,
  submitNewTaskDraft,
} from './NewTaskDialog'

const source = readFileSync(new URL('./NewTaskDialog.tsx', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')
const designSystem = readFileSync(new URL('../../app-design-system.css', import.meta.url), 'utf8').replace(/\r\n/gu, '\n')

const folder = (id: string): VideoFolder => ({
  id,
  name: `Folder ${id}`,
  createdAt: '2026-07-14T00:00:00.000Z',
  updatedAt: '2026-07-14T00:00:00.000Z',
  sortOrder: 0,
})

const activeChat = (folderId = 'folder-a'): WorkspaceItem => ({
  id: 'chat-active',
  kind: 'chat',
  title: 'Active chat',
  folderId,
  createdAt: '2026-07-14T00:00:00.000Z',
  updatedAt: '2026-07-14T00:00:00.000Z',
  sortOrder: 0,
  taskIds: [],
})

describe('NewTaskDialog', () => {
  it('uses one raised borderless shell and tonal task choices', () => {
    expect(designSystem).toContain('.workspace-dialog,\n.text-input-dialog {\n  border: 0;')
    expect(designSystem).toContain('.workspace-kind-card {\n  border: 0;')
    expect(designSystem).toMatch(/\.workspace-kind-card\[data-selected="true"\]\s*\{[^}]*background: var\(--selection-bg\);/u)
  })
  it("creates locale-specific default titles and defaults to the active item's valid folder", () => {
    expect(createDefaultNewTaskDraft('en', activeChat(), [folder('folder-a')])).toEqual({
      kind: 'chat',
      title: 'New task',
      folderId: 'folder-a',
    })
    expect(createDefaultNewTaskDraft('zh', activeChat(), [folder('folder-a')])).toEqual({
      kind: 'chat',
      title: '新任务',
      folderId: 'folder-a',
    })
    expect(createDefaultNewTaskDraft('en', activeChat('orphan'), [folder('folder-a')])).toEqual({
      kind: 'chat',
      title: 'New task',
    })
  })

  it('creates the exact Main request shape without workflowOwnerId', () => {
    const request = createNewTaskRequest({ kind: 'canvas', title: '  Launch board  ', folderId: 'folder-a' }, 'en')
    expect(request).toEqual({
      kind: 'canvas',
      title: 'Launch board',
      folderId: 'folder-a',
    })
    expect(Object.keys(request).sort()).toEqual(['folderId', 'kind', 'title'])
    expect(request).not.toHaveProperty('workflowOwnerId')
    expect(createNewTaskRequest({ kind: 'chat', title: '   ' }, 'zh')).toEqual({ kind: 'chat', title: '新任务' })
  })

  it('submits the explicit request and closes only after successful creation', async () => {
    const onCreate = vi.fn(async () => undefined)
    const onClose = vi.fn()
    await submitNewTaskDraft({ kind: 'canvas', title: 'Canvas', folderId: 'folder-a' }, 'en', onCreate, onClose)

    expect(onCreate).toHaveBeenCalledWith({
      kind: 'canvas',
      title: 'Canvas',
      folderId: 'folder-a',
    })
    expect(onClose).toHaveBeenCalledOnce()

    const failedClose = vi.fn()
    await expect(
      submitNewTaskDraft(
        { kind: 'chat', title: 'Chat' },
        'en',
        async () => Promise.reject(new Error('IPC failed')),
        failedClose,
      ),
    ).rejects.toThrow('IPC failed')
    expect(failedClose).not.toHaveBeenCalled()
  })

  it('supports arrow, Home, and End keyboard selection for Chat and Canvas', () => {
    expect(nextNewTaskKindForKey('chat', 'ArrowRight')).toBe('canvas')
    expect(nextNewTaskKindForKey('canvas', 'ArrowLeft')).toBe('chat')
    expect(nextNewTaskKindForKey('chat', 'ArrowDown')).toBe('canvas')
    expect(nextNewTaskKindForKey('canvas', 'ArrowUp')).toBe('chat')
    expect(nextNewTaskKindForKey('canvas', 'Home')).toBe('chat')
    expect(nextNewTaskKindForKey('chat', 'End')).toBe('canvas')
    expect(nextNewTaskKindForKey('chat', 'Enter')).toBe('chat')
  })

  it('renders a compact semantic task chooser without redundant guidance', () => {
    const markup = renderToStaticMarkup(
      createElement(NewTaskDialog, {
        open: true,
        language: 'en',
        folders: [folder('folder-a')],
        activeItem: activeChat(),
        onClose: () => undefined,
        onCreate: async () => undefined,
      }),
    )

    expect(markup).toContain('role="dialog"')
    expect(markup).toMatch(
      /<button(?=[^>]*aria-label="Close")(?=[^>]*class="new-task-dialog-close")(?=[^>]*type="button")[^>]*>/u,
    )
    expect(markup).not.toContain('new-task-dialog-description')
    expect(markup).not.toContain('aria-describedby')
    expect(markup).not.toContain('Selected')
    expect(markup).toContain('Task name')
    expect(markup).toContain('New task')
    expect(markup).toMatch(/<fieldset[^>]*class="workspace-kind-fieldset"[^>]*><legend>Task type<\/legend>/u)
    expect(markup).toMatch(
      /<input(?=[^>]*aria-labelledby="new-task-kind-chat-title")(?=[^>]*checked="")(?=[^>]*name="workspace-task-kind")(?=[^>]*type="radio")(?=[^>]*value="chat")[^>]*>/u,
    )
    expect(markup).toMatch(
      /<input(?=[^>]*aria-labelledby="new-task-kind-canvas-title")(?=[^>]*name="workspace-task-kind")(?=[^>]*type="radio")(?=[^>]*value="canvas")[^>]*>/u,
    )
    for (const icon of ['x', 'message-square', 'canvas-task', 'folder', 'arrow-right']) {
      expect(markup).toMatch(
        new RegExp(`<svg(?=[^>]*class="lucide lucide-${icon}(?: [^"]*)?")(?=[^>]*aria-hidden="true")[^>]*>`, 'u'),
      )
    }
    expect(markup).toContain('Folder folder-a')
    expect(markup).toContain('Create')
    expect(markup).toContain('Cancel')
  })

  it('wires form submit and Cancel without any generation call', () => {
    expect(source).toContain('<ModalSurface')
    expect(source).toContain('<form')
    expect(source).toContain('onSubmit={handleSubmit}')
    expect(source).toMatch(/className="new-task-dialog-close"[\s\S]*?onClick=\{onClose\}[\s\S]*?type="button"/u)
    expect(source.match(/onClick=\{onClose\}/gu)).toHaveLength(2)
    expect(source).toContain('type="submit"')
    expect(source).not.toMatch(/createVideoTask|runWorkflowNode/u)
  })
})
