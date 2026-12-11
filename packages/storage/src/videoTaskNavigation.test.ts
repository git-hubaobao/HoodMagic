import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import {
  createDefaultVideoToolData,
  deleteWorkspaceItem,
  sanitizeVideoToolData,
  upsertVideoTask,
  type VideoToolData,
} from './index'

const createdAt = '2026-10-12T08:40:00.000Z'
const updatedAt = '2026-10-12T08:41:00.000Z'

function fixture(): { data: VideoToolData; task: VideoTask } {
  const data = createDefaultVideoToolData()
  data.workspaceItems = [
    {
      id: 'chat-A',
      kind: 'chat',
      title: 'Task owner',
      createdAt,
      updatedAt: createdAt,
      sortOrder: 0,
      taskIds: ['task-A'],
    },
    { id: 'chat-B', kind: 'chat', title: 'Other Chat', createdAt, updatedAt: createdAt, sortOrder: 1, taskIds: [] },
    {
      id: 'canvas-B',
      kind: 'canvas',
      title: 'Current Canvas',
      createdAt,
      updatedAt: createdAt,
      sortOrder: 2,
      workflowOwnerId: 'canvas-B',
    },
  ]
  const task: VideoTask = {
    id: 'task-A',
    conversationId: 'chat-A',
    origin: { kind: 'quick_generate', conversationId: 'chat-A' },
    provider: 'volcengine',
    model: 'model',
    status: 'queued',
    createdAt,
    updatedAt: createdAt,
  }
  data.tasks = [task]
  return { data, task }
}

describe('background quick-video task updates preserve workspace navigation', () => {
  it.each([
    { kind: 'canvas' as const, id: 'canvas-B', status: 'running' as const },
    { kind: 'canvas' as const, id: 'canvas-B', status: 'succeeded' as const },
    { kind: 'chat' as const, id: 'chat-B', status: 'running' as const },
    { kind: 'chat' as const, id: 'chat-B', status: 'succeeded' as const },
  ])('retains $kind navigation when an existing owner task becomes $status', ({ kind, id, status }) => {
    const { data, task } = fixture()
    data.activeWorkspaceItem = { kind, id }
    const before = structuredClone(data)
    const result = upsertVideoTask(data, { ...task, status, updatedAt })

    expect(result.activeWorkspaceItem).toEqual({ kind, id })
    expect(result.tasks).toHaveLength(1)
    expect(result.tasks[0]).toMatchObject({
      id: 'task-A',
      status,
      updatedAt,
      conversationId: 'chat-A',
      origin: { kind: 'quick_generate', conversationId: 'chat-A' },
    })
    expect(result.workspaceItems.find((item) => item.id === 'chat-A')).toMatchObject({
      taskIds: ['task-A'],
      lastMessageAt: updatedAt,
    })
    expect(result.workspaceItems.find((item) => item.id === 'chat-B')).toEqual(before.workspaceItems[1])
    expect(result.workspaceItems.find((item) => item.id === 'canvas-B')).toBe(data.workspaceItems[2])
    expect(sanitizeVideoToolData(JSON.parse(JSON.stringify(result))).activeWorkspaceItem).toEqual({ kind, id })
    expect(data).toEqual(before)
  })

  it('keeps absent navigation absent during an existing task update', () => {
    const { data, task } = fixture()
    delete data.activeWorkspaceItem
    const result = upsertVideoTask(data, { ...task, status: 'running', updatedAt })
    expect(result).not.toHaveProperty('activeWorkspaceItem')
    expect(result.tasks[0]?.conversationId).toBe('chat-A')
  })

  it.each(['conversation', 'origin'] as const)(
    'retains the first-task owner activation behavior with an explicit %s owner',
    (ownerKind) => {
      const { data, task } = fixture()
      data.tasks = []
      data.activeWorkspaceItem = { kind: 'canvas', id: 'canvas-B' }
      const incoming = { ...task }
      if (ownerKind === 'origin') delete incoming.conversationId
      else delete incoming.origin
      const result = upsertVideoTask(data, incoming)
      expect(result.activeWorkspaceItem).toEqual({ kind: 'chat', id: 'chat-A' })
      expect(result.tasks).toHaveLength(1)
      expect(result.tasks[0]?.conversationId).toBe('chat-A')
      expect(result.workspaceItems.find((item) => item.id === 'chat-A')).toMatchObject({ taskIds: ['task-A'] })
    },
  )

  it.each(['conversation', 'origin'] as const)(
    'does not revive or reassign a deleted existing owner on a late %s-owned task update',
    (ownerKind) => {
      const { data, task } = fixture()
      data.activeWorkspaceItem = { kind: 'canvas', id: 'canvas-B' }
      const deleted = deleteWorkspaceItem(data, 'chat-A')
      const incoming = { ...task, status: 'succeeded' as const, updatedAt }
      if (ownerKind === 'origin') delete incoming.conversationId
      else delete incoming.origin
      const result = upsertVideoTask(deleted, incoming)
      expect(result).toBe(deleted)
      expect(result.activeWorkspaceItem).toEqual({ kind: 'canvas', id: 'canvas-B' })
      expect(result.tasks).toEqual([])
      expect(result.workspaceItems.map((item) => item.id)).toEqual(['chat-B', 'canvas-B'])
      expect(result.workspaceItems.find((item) => item.kind === 'chat')?.taskIds).toEqual([])
    },
  )
})
