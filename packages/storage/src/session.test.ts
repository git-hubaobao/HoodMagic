import { describe, expect, it } from 'vitest'

import {
  createDefaultVideoToolData,
  createVideoConversation,
  createVideoProject,
  deleteWorkspaceItem,
  getVideoSessionState,
  sanitizeVideoToolData,
  setActiveVideoConversation,
  upsertVideoTask,
} from './index'

describe('video session compatibility', () => {
  it('does not resurrect or reassign a late video result after deleting its Chat', () => {
    const first = createVideoConversation(createDefaultVideoToolData(), { title: 'Deleted' })
    const second = createVideoConversation(first.data, { title: 'Retained' })
    const deleted = deleteWorkspaceItem(second.data, first.conversation.id)
    const result = upsertVideoTask(deleted, { id: 'late-task', conversationId: first.conversation.id, provider: 'volcengine', model: 'model', status: 'succeeded', createdAt: '2026-10-02T00:00:00.000Z', updatedAt: '2026-10-02T00:01:00.000Z' })
    expect(result).toBe(deleted)
    expect(result.tasks).toHaveLength(0)
    expect(result.workspaceItems.map(item => item.id)).toEqual([second.conversation.id])
  })
  it('exposes folders and chat workspace items through legacy session projections', () => {
    const folder = createVideoProject(createDefaultVideoToolData(), 'Storyboard')
    const chat = createVideoConversation(folder.data, { projectId: folder.project.id, title: 'Quick Generate' })

    expect(getVideoSessionState(chat.data)).toMatchObject({
      projects: [{ id: folder.project.id, name: 'Storyboard' }],
      conversations: [
        {
          id: chat.conversation.id,
          title: 'Quick Generate',
          projectId: folder.project.id,
          taskIds: [],
        },
      ],
      activeConversationId: chat.conversation.id,
    })
  })

  it('selects a chat through the compatibility wrapper without dual active state', () => {
    const first = createVideoConversation(createDefaultVideoToolData(), { title: 'First' })
    const second = createVideoConversation(first.data, { title: 'Second' })

    const selected = setActiveVideoConversation(second.data, first.conversation.id)

    expect(selected.activeWorkspaceItem).toEqual({ id: first.conversation.id, kind: 'chat' })
    expect(getVideoSessionState(selected).activeConversationId).toBe(first.conversation.id)
    expect(getVideoSessionState(selected).activeProjectId).toBeUndefined()
  })

  it('keeps workflow tasks outside Quick Generate chat items and counts', () => {
    const chat = createVideoConversation(createDefaultVideoToolData(), { title: 'Quick Generate' })
    const now = new Date().toISOString()
    const withQuickTask = upsertVideoTask(chat.data, {
      id: 'quick-task',
      conversationId: chat.conversation.id,
      provider: 'volcengine',
      status: 'queued',
      model: 'model',
      createdAt: now,
      updatedAt: now,
    })

    const withWorkflowTask = upsertVideoTask(withQuickTask, {
      id: 'workflow-task',
      origin: {
        kind: 'workflow',
        projectId: 'project-1',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
      },
      provider: 'volcengine',
      status: 'queued',
      model: 'model',
      createdAt: now,
      updatedAt: now,
    })
    const reloaded = sanitizeVideoToolData({
      ...withWorkflowTask,
      workspaceItems: [],
    })
    const reloadedChat = reloaded.workspaceItems.find((item) => item.kind === 'chat')

    expect(reloaded.tasks.find((task) => task.id === 'workflow-task')?.conversationId).toBeUndefined()
    expect(reloadedChat?.kind === 'chat' ? reloadedChat.taskIds : undefined).toEqual(['quick-task'])
  })

  it('keeps a legacy quick task conversationId equal to its migrated Chat WorkspaceItem ID', () => {
    const now = '2026-07-12T10:00:00.000Z'
    const sanitized = sanitizeVideoToolData({
      version: 1,
      settings: createDefaultVideoToolData().settings,
      projects: [],
      conversations: [
        {
          id: 'conversation-legacy',
          title: 'Legacy quick task',
          createdAt: now,
          updatedAt: now,
          sortOrder: 0,
          taskIds: ['quick-task'],
        },
      ],
      activeConversationId: 'conversation-legacy',
      tasks: [
        {
          id: 'quick-task',
          conversationId: 'conversation-legacy',
          origin: { kind: 'quick_generate', conversationId: 'conversation-legacy' },
          provider: 'volcengine',
          status: 'queued',
          model: 'model',
          createdAt: now,
          updatedAt: now,
        },
      ],
      assetCache: { groups: [], items: [] },
      pendingProjectCleanups: [],
    })

    expect(sanitized.workspaceItems[0]).toMatchObject({ id: 'conversation-legacy', kind: 'chat' })
    expect(sanitized.tasks[0]?.conversationId).toBe('conversation-legacy')
    expect(sanitized.activeWorkspaceItem).toEqual({ id: 'conversation-legacy', kind: 'chat' })
  })

  it('sanitizes malformed prompt fields without throwing or preserving invalid prompt values', () => {
    const now = '2026-07-12T10:00:00.000Z'
    let sanitized: ReturnType<typeof sanitizeVideoToolData> | undefined

    expect(() => {
      sanitized = sanitizeVideoToolData({
        ...createDefaultVideoToolData(),
        workspaceItems: [],
        tasks: [
          {
            id: 'malformed-prompt-task',
            prompt: { text: 'not-a-string' },
            request: { prompt: 42 },
            provider: 'hoodmagic',
            status: 'queued',
            model: 'model',
            createdAt: now,
            updatedAt: now,
          },
        ],
      })
    }).not.toThrow()

    expect(sanitized?.tasks[0]?.prompt).toBeUndefined()
    expect(sanitized?.tasks[0]?.request?.prompt).toBeUndefined()
    expect(sanitized?.workspaceItems.find((item) => item.kind === 'chat')?.title).toEqual(expect.any(String))
  })

  it('rejects a raw workflow origin with missing required fields instead of rebinding it as quick generate', () => {
    const now = '2026-07-12T10:00:00.000Z'
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      workspaceItems: [
        {
          id: 'chat-a',
          kind: 'chat',
          title: 'Chat A',
          createdAt: now,
          updatedAt: now,
          sortOrder: 0,
          taskIds: ['invalid-workflow-task'],
        },
      ],
      tasks: [
        {
          id: 'invalid-workflow-task',
          conversationId: 'chat-a',
          origin: { kind: 'workflow', projectId: 'project-a' },
          provider: 'hoodmagic',
          status: 'queued',
          model: 'model',
          createdAt: now,
          updatedAt: now,
        },
      ],
    })

    expect(sanitized.tasks).toEqual([])
    expect(sanitized.workspaceItems[0]).toMatchObject({ kind: 'chat', taskIds: [] })
  })

  it('deduplicates conflicting task IDs before assigning quick-task ownership', () => {
    const now = '2026-07-12T10:00:00.000Z'
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      workspaceItems: [
        {
          id: 'chat-a',
          kind: 'chat',
          title: 'Chat A',
          createdAt: now,
          updatedAt: now,
          sortOrder: 0,
          taskIds: ['duplicate-task'],
        },
        {
          id: 'chat-b',
          kind: 'chat',
          title: 'Chat B',
          createdAt: now,
          updatedAt: now,
          sortOrder: 1,
          taskIds: ['duplicate-task'],
        },
      ],
      tasks: [
        {
          id: 'duplicate-task',
          conversationId: 'chat-a',
          provider: 'hoodmagic',
          status: 'queued',
          model: 'first-model',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'duplicate-task',
          conversationId: 'chat-b',
          provider: 'hoodmagic',
          status: 'queued',
          model: 'second-model',
          createdAt: now,
          updatedAt: now,
        },
      ],
    })

    expect(sanitized.tasks).toHaveLength(1)
    expect(sanitized.tasks[0]).toMatchObject({
      id: 'duplicate-task',
      conversationId: 'chat-a',
      model: 'first-model',
    })
    expect(sanitized.workspaceItems.find((item) => item.id === 'chat-a')).toMatchObject({
      kind: 'chat',
      taskIds: ['duplicate-task'],
    })
    expect(sanitized.workspaceItems.find((item) => item.id === 'chat-b')).toMatchObject({
      kind: 'chat',
      taskIds: [],
    })
  })

  it('preserves only a JSON-safe boolean hidden marker on persisted tasks', () => {
    const now = new Date().toISOString()
    const baseTask = {
      provider: 'hoodmagic',
      status: 'queued',
      model: 'model',
      createdAt: now,
      updatedAt: now,
      origin: {
        kind: 'workflow',
        projectId: 'project-1',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
      },
    }

    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      tasks: [
        { ...baseTask, id: 'hidden-task', hidden: true },
        { ...baseTask, id: 'visible-task', hidden: false },
        { ...baseTask, id: 'invalid-hidden-task', hidden: 'yes' },
      ],
    })

    expect(sanitized.tasks[0]).toMatchObject({ id: 'hidden-task', hidden: true })
    expect(sanitized.tasks[1]).not.toHaveProperty('hidden')
    expect(sanitized.tasks[2]).not.toHaveProperty('hidden')
    expect(JSON.parse(JSON.stringify(sanitized)).tasks[0].hidden).toBe(true)
  })

  it('preserves validated deduplicated cleanup intents after their folders are removed', () => {
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      folders: [],
      pendingProjectCleanups: [
        { projectId: 'project-deleted', requestedAt: '2026-07-12T10:00:00.000Z' },
        { projectId: 'project-deleted', requestedAt: '2026-07-12T10:01:00.000Z' },
        { projectId: '', requestedAt: '2026-07-12T10:02:00.000Z' },
        { projectId: 'project-invalid-date', requestedAt: 'not-a-date' },
      ],
    })

    expect(sanitized.pendingProjectCleanups).toEqual([
      { projectId: 'project-deleted', requestedAt: '2026-07-12T10:00:00.000Z' },
    ])
  })
})
