import type {
  ActiveWorkspaceItem,
  CanvasWorkspaceItem,
  ChatWorkspaceItem,
  VideoFolder,
  WorkspaceItem,
} from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'

import {
  WORKSPACE_ITEM_DRAG_MIME,
  canMoveWorkspaceItem,
  decodeWorkspaceDragPayload,
  encodeWorkspaceDragPayload,
  findActiveWorkspaceItem,
  formatWorkspaceItemCount,
  groupWorkspaceItems,
  viewForWorkspaceItem,
} from './workspaceModel'

const folder = (id: string, sortOrder: number): VideoFolder => ({
  id,
  name: `Folder ${id}`,
  createdAt: '2026-07-14T00:00:00.000Z',
  updatedAt: '2026-07-14T00:00:00.000Z',
  sortOrder,
})

const chat = (
  id: string,
  sortOrder: number,
  folderId?: string,
  lastMessageAt = '2026-07-14T12:00:00.000Z',
): ChatWorkspaceItem => ({
  id,
  kind: 'chat',
  title: `Chat ${id}`,
  createdAt: '2026-07-14T00:00:00.000Z',
  updatedAt: '2026-07-14T00:00:00.000Z',
  sortOrder,
  ...(folderId ? { folderId } : {}),
  lastMessageAt,
  taskIds: [],
})

const canvas = (id: string, sortOrder: number, folderId?: string): CanvasWorkspaceItem => ({
  id,
  kind: 'canvas',
  title: `Canvas ${id}`,
  createdAt: '2026-07-14T00:00:00.000Z',
  updatedAt: '2026-07-14T00:00:00.000Z',
  sortOrder,
  ...(folderId ? { folderId } : {}),
  workflowOwnerId: `private-owner-${id}`,
})

describe('Workspace model', () => {
  it('groups all item kinds by persisted folder and sibling order, including empty folders', () => {
    const groups = groupWorkspaceItems(
      [folder('folder-b', 20), folder('folder-empty', 10)],
      [
        chat('chat-new-message', 5, 'folder-b', '2026-07-14T23:00:00.000Z'),
        canvas('canvas-first', 1, 'folder-b'),
        chat('chat-old-message', 3, 'folder-b', '2026-07-01T00:00:00.000Z'),
      ],
    )

    expect(
      groups.map((group) => ({
        folderId: group.folder?.id,
        itemIds: group.items.map((item) => item.id),
      })),
    ).toEqual([
      { folderId: 'folder-empty', itemIds: [] },
      {
        folderId: 'folder-b',
        itemIds: ['canvas-first', 'chat-old-message', 'chat-new-message'],
      },
      { folderId: undefined, itemIds: [] },
    ])
  })

  it('always exposes Ungrouped and defensively places orphan items there in persisted order', () => {
    const groups = groupWorkspaceItems(
      [folder('folder-a', 0)],
      [
        chat('orphan-second', 7, 'deleted-folder'),
        canvas('ungrouped-first', 1),
        chat('orphan-first', 0, 'other-missing-folder'),
      ],
    )
    const ungrouped = groups.at(-1)

    expect(ungrouped?.folder).toBeUndefined()
    expect(ungrouped?.items.map((item) => item.id)).toEqual(['orphan-first', 'ungrouped-first', 'orphan-second'])
    expect(groupWorkspaceItems([], []).map((group) => group.folder)).toEqual([undefined])
  })

  it('finds only the persisted active item whose kind also matches', () => {
    const workspaceItems: WorkspaceItem[] = [chat('chat-a', 0), canvas('canvas-a', 1)]
    const activeWorkspaceItem: ActiveWorkspaceItem = {
      id: 'chat-a',
      kind: 'chat',
    }

    expect(findActiveWorkspaceItem({ workspaceItems, activeWorkspaceItem })?.id).toBe('chat-a')
    expect(
      findActiveWorkspaceItem({
        workspaceItems,
        activeWorkspaceItem: { id: 'chat-a', kind: 'canvas' },
      }),
    ).toBeUndefined()
    expect(findActiveWorkspaceItem({ workspaceItems })).toBeUndefined()
  })

  it('maps Chat to Quick Generate and Canvas to Magic Canvas', () => {
    expect(viewForWorkspaceItem('chat')).toBe('generate')
    expect(viewForWorkspaceItem('canvas')).toBe('canvas')
  })

  it('formats Workspace task counts with localized zero, singular, and plural terminology', () => {
    expect(formatWorkspaceItemCount(0, 'en')).toBe('0 tasks')
    expect(formatWorkspaceItemCount(1, 'en')).toBe('1 task')
    expect(formatWorkspaceItemCount(2, 'en')).toBe('2 tasks')
    expect(formatWorkspaceItemCount(0, 'zh')).toBe('0 \u9879\u4efb\u52a1')
    expect(formatWorkspaceItemCount(1, 'zh')).toBe('1 \u9879\u4efb\u52a1')
    expect(formatWorkspaceItemCount(2, 'zh')).toBe('2 \u9879\u4efb\u52a1')
  })

  it('round-trips the strict custom drag payload', () => {
    expect(WORKSPACE_ITEM_DRAG_MIME).toBe('application/x-hoodmagic-workspace-item')
    const raw = encodeWorkspaceDragPayload('chat-a')
    expect(JSON.parse(raw)).toEqual({
      type: WORKSPACE_ITEM_DRAG_MIME,
      itemId: 'chat-a',
    })
    expect(decodeWorkspaceDragPayload(raw)).toEqual({ itemId: 'chat-a' })
  })

  it.each([
    ['bad JSON', '{'],
    ['null', 'null'],
    ['array', '[]'],
    ['missing custom type', JSON.stringify({ itemId: 'chat-a' })],
    ['non-custom type', JSON.stringify({ type: 'text/plain', itemId: 'chat-a' })],
    ['empty id', JSON.stringify({ type: WORKSPACE_ITEM_DRAG_MIME, itemId: '   ' })],
    [
      'extra field',
      JSON.stringify({
        type: WORKSPACE_ITEM_DRAG_MIME,
        itemId: 'chat-a',
        extra: true,
      }),
    ],
  ])('rejects %s drag payloads', (_label, raw) => {
    expect(decodeWorkspaceDragPayload(raw)).toBeUndefined()
  })

  it('treats a drop into the current folder as a no-op for both item kinds', () => {
    expect(canMoveWorkspaceItem(chat('chat-a', 0, 'folder-a'), 'folder-a')).toBe(false)
    expect(canMoveWorkspaceItem(canvas('canvas-a', 0, 'folder-a'), 'folder-a')).toBe(false)
    expect(canMoveWorkspaceItem(chat('chat-u', 0), undefined)).toBe(false)
    expect(canMoveWorkspaceItem(canvas('canvas-a', 0, 'folder-a'), undefined)).toBe(true)
  })
})
