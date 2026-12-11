import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  createDefaultVideoToolData,
  createDefaultLegacyVideoToolSettings,
  createVideoFolder,
  createWorkspaceItem,
  deleteVideoFolder,
  deleteWorkspaceItem,
  moveWorkspaceItem,
  renameVideoFolder,
  renameWorkspaceItem,
  sanitizeVideoToolData,
  setActiveWorkspaceItem,
  type CanvasWorkspaceItem,
  type ChatWorkspaceItem,
  type VideoToolData,
  type WorkspaceItem,
} from './index'

const firstAt = '2026-07-01T08:00:00.000Z'
const secondAt = '2026-07-02T08:00:00.000Z'

const legacyData = () => ({
  version: 1,
  settings: {
    ...createDefaultLegacyVideoToolSettings(),
    interfaceLanguage: 'en',
  },
  projects: [
    { id: 'project-a', name: 'Campaign A', createdAt: firstAt, updatedAt: secondAt, sortOrder: 0 },
    { id: 'project-b', name: 'Campaign B', createdAt: firstAt, updatedAt: firstAt, sortOrder: 1 },
  ],
  conversations: [
    {
      id: 'chat-a',
      title: 'Launch ideas',
      createdAt: firstAt,
      updatedAt: secondAt,
      sortOrder: 0,
      projectId: 'project-a',
      lastMessageAt: secondAt,
      taskIds: ['quick-a'],
    },
    {
      id: 'chat-orphan',
      title: 'Unsorted ideas',
      createdAt: firstAt,
      updatedAt: firstAt,
      sortOrder: 0,
      projectId: 'missing-project',
      taskIds: [],
    },
  ],
  activeProjectId: 'project-a',
  activeConversationId: 'chat-a',
  tasks: [
    {
      id: 'quick-a',
      conversationId: 'chat-a',
      provider: 'hoodmagic',
      status: 'queued',
      model: 'model',
      createdAt: firstAt,
      updatedAt: secondAt,
    },
  ],
  assetCache: { groups: [], items: [] },
  pendingProjectCleanups: [],
})

const makeFolder = (id: string, sortOrder: number) => ({
  id,
  name: id,
  createdAt: firstAt,
  updatedAt: firstAt,
  sortOrder,
})

const makeChat = (id: string, sortOrder: number, folderId?: string): ChatWorkspaceItem => ({
  id,
  kind: 'chat',
  title: id,
  ...(folderId ? { folderId } : {}),
  createdAt: firstAt,
  updatedAt: firstAt,
  sortOrder,
  taskIds: [],
})

const makeCanvas = (id: string, sortOrder: number, folderId?: string): CanvasWorkspaceItem => ({
  id,
  kind: 'canvas',
  title: id,
  ...(folderId ? { folderId } : {}),
  createdAt: firstAt,
  updatedAt: firstAt,
  sortOrder,
  workflowOwnerId: id,
})

const makeTask = (id: string, conversationId: string | undefined, origin?: VideoTask['origin']): VideoTask => ({
  id,
  ...(conversationId ? { conversationId } : {}),
  ...(origin ? { origin } : {}),
  provider: 'hoodmagic',
  status: 'queued',
  model: 'model',
  createdAt: firstAt,
  updatedAt: firstAt,
})

const dataWithWorkspace = (workspaceItems: WorkspaceItem[]): VideoToolData => ({
  ...createDefaultVideoToolData(),
  folders: [makeFolder('folder-a', 0), makeFolder('folder-b', 1)],
  workspaceItems,
})

const siblingOrder = (data: VideoToolData, folderId?: string): Array<[string, number]> =>
  data.workspaceItems
    .filter((item) => item.folderId === folderId)
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((item) => [item.id, item.sortOrder])

describe('workspace v1 migration', () => {
  it('migrates projects and conversations into folders and typed workspace items', () => {
    const migrated = sanitizeVideoToolData(legacyData())

    expect(migrated.version).toBe(4)
    expect(migrated).toMatchObject({
      imageProviderProfiles: [],
      imageTasks: [],
      imageArtifacts: [],
      promptTemplateCategories: [],
      promptTemplates: [],
    })
    expect(migrated.usageRecords).toEqual([
      expect.objectContaining({
        id: 'usage:video:quick-a',
        taskId: 'quick-a',
        mediaKind: 'video',
        operation: 'text_to_video',
        status: 'queued',
        tokenAccuracy: 'unavailable',
        tokenEstimateSnapshot: {
          draftMode: 'off',
          minimumFloorRequired: false,
        },
      }),
    ])
    expect(migrated.folders).toEqual([
      { id: 'project-a', name: 'Campaign A', createdAt: firstAt, updatedAt: secondAt, sortOrder: 0 },
      { id: 'project-b', name: 'Campaign B', createdAt: firstAt, updatedAt: firstAt, sortOrder: 1 },
    ])
    expect(migrated.workspaceItems.find((item) => item.id === 'chat-a')).toEqual({
      id: 'chat-a',
      kind: 'chat',
      title: 'Launch ideas',
      folderId: 'project-a',
      createdAt: firstAt,
      updatedAt: secondAt,
      sortOrder: 0,
      lastMessageAt: secondAt,
      taskIds: ['quick-a'],
    })
    expect(migrated.tasks[0]?.conversationId).toBe('chat-a')
  })

  it('creates one legacy canvas item per project without changing its workflow owner', () => {
    const firstMigration = sanitizeVideoToolData(legacyData())
    const secondMigration = sanitizeVideoToolData(legacyData())
    const canvases = firstMigration.workspaceItems.filter((item) => item.kind === 'canvas')

    expect(canvases).toHaveLength(2)
    expect(canvases).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'canvas-project-a-default',
          folderId: 'project-a',
          title: 'Default canvas',
          workflowOwnerId: 'project-a',
        }),
        expect.objectContaining({
          id: 'canvas-project-b-default',
          folderId: 'project-b',
          title: 'Default canvas',
          workflowOwnerId: 'project-b',
        }),
      ]),
    )
    expect(secondMigration.workspaceItems.filter((item) => item.kind === 'canvas').map((item) => item.id)).toEqual(
      canvases.map((item) => item.id),
    )
  })

  it('moves orphan conversations to ungrouped', () => {
    const migrated = sanitizeVideoToolData(legacyData())
    const orphan = migrated.workspaceItems.find((item) => item.id === 'chat-orphan')

    expect(orphan?.kind).toBe('chat')
    expect(orphan).not.toHaveProperty('folderId')
  })

  it('prefers the active project canvas during v1 migration', () => {
    const migrated = sanitizeVideoToolData(legacyData())

    expect(migrated.activeWorkspaceItem).toEqual({ id: 'canvas-project-a-default', kind: 'canvas' })
  })

  it('uses a deterministic unique canvas ID when the legacy default ID collides with a chat', () => {
    const collision = legacyData()
    collision.conversations[0] = {
      ...collision.conversations[0]!,
      id: 'canvas-project-a-default',
      taskIds: [],
    }
    collision.tasks = []
    collision.activeConversationId = 'canvas-project-a-default'

    const firstMigration = sanitizeVideoToolData(collision)
    const secondMigration = sanitizeVideoToolData(collision)
    const chat = firstMigration.workspaceItems.find((item) => item.kind === 'chat' && item.folderId === 'project-a')
    const canvas = firstMigration.workspaceItems.find(
      (item) => item.kind === 'canvas' && item.workflowOwnerId === 'project-a',
    )

    expect(chat?.id).toBe('canvas-project-a-default')
    expect(canvas?.id).toBe('canvas-project-a-default-2')
    expect(firstMigration.activeWorkspaceItem).toEqual({ id: 'canvas-project-a-default-2', kind: 'canvas' })
    expect(
      secondMigration.workspaceItems.find((item) => item.kind === 'canvas' && item.workflowOwnerId === 'project-a')?.id,
    ).toBe(canvas?.id)
  })

  it('uses deterministic fallback timestamps for malformed legacy workspace records', () => {
    const malformed = legacyData()
    delete (malformed.projects[0] as Partial<(typeof malformed.projects)[number]>).createdAt
    delete (malformed.projects[0] as Partial<(typeof malformed.projects)[number]>).updatedAt
    delete (malformed.conversations[0] as Partial<(typeof malformed.conversations)[number]>).createdAt
    delete (malformed.conversations[0] as Partial<(typeof malformed.conversations)[number]>).updatedAt

    const firstMigration = sanitizeVideoToolData(malformed)
    const secondMigration = sanitizeVideoToolData(malformed)
    const fallback = '1970-01-01T00:00:00.000Z'

    expect(firstMigration.folders[0]).toMatchObject({ createdAt: fallback, updatedAt: fallback })
    expect(firstMigration.workspaceItems.find((item) => item.id === 'chat-a')).toMatchObject({
      createdAt: fallback,
      updatedAt: fallback,
    })
    expect(secondMigration.folders[0]?.createdAt).toBe(firstMigration.folders[0]?.createdAt)
  })
})

describe('workspace pure mutations', () => {
  it('creates typed items, renames them, and keeps one active workspace item', () => {
    const createdFolder = createVideoFolder(createDefaultVideoToolData(), '  Campaign  ')
    const createdChat = createWorkspaceItem(createdFolder.data, {
      kind: 'chat',
      title: '  Quick task  ',
      folderId: createdFolder.folder.id,
    })
    const createdCanvas = createWorkspaceItem(createdChat.data, {
      kind: 'canvas',
      title: '  Storyboard  ',
      folderId: createdFolder.folder.id,
    })
    const renamedFolder = renameVideoFolder(createdCanvas.data, createdFolder.folder.id, '  Launch  ')
    const renamedItem = renameWorkspaceItem(renamedFolder, createdChat.item.id, '  Concepts  ')
    const selected = setActiveWorkspaceItem(renamedItem, createdCanvas.item.id)

    expect(createdFolder.folder.name).toBe('Campaign')
    expect(createdChat.item).toMatchObject({ kind: 'chat', title: 'Quick task', sortOrder: 0, taskIds: [] })
    expect(createdCanvas.item).toMatchObject({
      kind: 'canvas',
      title: 'Storyboard',
      sortOrder: 1,
      workflowOwnerId: createdCanvas.item.id,
    })
    expect(selected.folders[0]?.name).toBe('Launch')
    expect(selected.workspaceItems.find((item) => item.id === createdChat.item.id)?.title).toBe('Concepts')
    expect(selected.activeWorkspaceItem).toEqual({ id: createdCanvas.item.id, kind: 'canvas' })
  })

  it('moves chat and canvas items between folders and normalizes both sibling orders', () => {
    const original = dataWithWorkspace([
      makeChat('chat-a0', 8, 'folder-a'),
      makeCanvas('canvas-a', 2, 'folder-a'),
      makeChat('chat-a1', 5, 'folder-a'),
      makeCanvas('canvas-b', 4, 'folder-b'),
    ])
    const snapshot = structuredClone(original)

    const chatMoved = moveWorkspaceItem(original, 'chat-a1', 'folder-b')
    expect(siblingOrder(chatMoved, 'folder-a')).toEqual([
      ['canvas-a', 0],
      ['chat-a0', 1],
    ])
    expect(siblingOrder(chatMoved, 'folder-b')).toEqual([
      ['canvas-b', 0],
      ['chat-a1', 1],
    ])

    const canvasMoved = moveWorkspaceItem(chatMoved, 'canvas-a', 'folder-b')
    expect(siblingOrder(canvasMoved, 'folder-a')).toEqual([['chat-a0', 0]])
    expect(siblingOrder(canvasMoved, 'folder-b')).toEqual([
      ['canvas-b', 0],
      ['chat-a1', 1],
      ['canvas-a', 2],
    ])
    expect(original).toEqual(snapshot)
  })

  it('deleting a folder moves its children to ungrouped', () => {
    const original = {
      ...dataWithWorkspace([
        makeChat('ungrouped', 7),
        makeCanvas('canvas-a', 4, 'folder-a'),
        makeChat('chat-a', 1, 'folder-a'),
        makeCanvas('canvas-b', 3, 'folder-b'),
      ]),
      tasks: [makeTask('quick-a', 'chat-a')],
    }

    const deleted = deleteVideoFolder(original, 'folder-a')

    expect(deleted.folders.map((folder) => [folder.id, folder.sortOrder])).toEqual([['folder-b', 0]])
    expect(siblingOrder(deleted)).toEqual([
      ['ungrouped', 0],
      ['chat-a', 1],
      ['canvas-a', 2],
    ])
    expect(siblingOrder(deleted, 'folder-b')).toEqual([['canvas-b', 0]])
    expect(deleted.tasks).toEqual(original.tasks)
  })

  it('deleting a chat removes only its quick-generate tasks', () => {
    const quickTask = makeTask('quick-a', 'chat-a', { kind: 'quick_generate', conversationId: 'chat-a' })
    const workflowTask = makeTask('workflow-a', 'chat-a', {
      kind: 'workflow',
      projectId: 'legacy-project',
      workflowId: 'workflow-legacy-project-primary',
      nodeId: 'node-a',
      runId: 'run-a',
    })
    const otherQuickTask = makeTask('quick-b', 'chat-b')
    const original = {
      ...dataWithWorkspace([
        { ...makeChat('chat-a', 0, 'folder-a'), taskIds: ['quick-a', 'workflow-a'] },
        { ...makeChat('chat-b', 1, 'folder-a'), taskIds: ['quick-b'] },
        makeCanvas('canvas-a', 2, 'folder-a'),
      ]),
      activeWorkspaceItem: { id: 'chat-a', kind: 'chat' } as const,
      tasks: [quickTask, workflowTask, otherQuickTask],
    }

    const deleted = deleteWorkspaceItem(original, 'chat-a')

    expect(deleted.workspaceItems.map((item) => item.id)).toEqual(['chat-b', 'canvas-a'])
    expect(deleted.tasks.map((task) => task.id)).toEqual(['workflow-a', 'quick-b'])
    expect(deleted.activeWorkspaceItem).toEqual({ id: 'chat-b', kind: 'chat' })
    expect(original.tasks).toHaveLength(3)
  })
})
