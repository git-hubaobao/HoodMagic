import type { VideoTask } from '@hoodmagic/video-core'
import type {
  InterfaceLanguage,
  PendingProjectCleanup,
  VideoConversation,
  VideoProject,
  VideoToolSettings,
} from './schema/types'
import { asRecord, asString, taskTitle } from './videoToolDataDefaults'
import { sanitizeConversation, sanitizeFolder, sanitizeProject, sanitizeWorkspaceItem } from './videoToolDataSanitizers'
import {
  type ActiveWorkspaceItem,
  type CanvasWorkspaceItem,
  type ChatWorkspaceItem,
  normalizeWorkspaceSiblingOrders,
  type VideoFolder,
  type WorkspaceItem,
} from './workspace'
export const deduplicateById = <T extends { id: string }>(items: T[]): T[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.id)) {
      return false
    }
    seen.add(item.id)
    return true
  })
}

export const normalizeFolders = (folders: VideoFolder[]): VideoFolder[] => {
  const order = new Map(
    folders
      .map((folder, index) => ({ folder, index }))
      .sort((left, right) => left.folder.sortOrder - right.folder.sortOrder || left.index - right.index)
      .map(({ folder }, index) => [folder.id, index]),
  )
  return folders.map((folder) => ({ ...folder, sortOrder: order.get(folder.id) ?? folder.sortOrder }))
}

export const normalizeAllWorkspaceOrders = (items: WorkspaceItem[], folders: VideoFolder[]): WorkspaceItem[] =>
  normalizeWorkspaceSiblingOrders(items, [undefined, ...folders.map((folder) => folder.id)])

const legacyCanvasId = (projectId: string, usedIds: Set<string>): string => {
  const baseId = `canvas-${projectId}-default`
  let candidate = baseId
  let suffix = 2
  while (usedIds.has(candidate)) {
    candidate = `${baseId}-${suffix}`
    suffix += 1
  }
  usedIds.add(candidate)
  return candidate
}

export const migrateLegacyWorkspace = (
  record: Record<string, unknown>,
  interfaceLanguage: InterfaceLanguage,
): { folders: VideoFolder[]; workspaceItems: WorkspaceItem[]; activeWorkspaceItem?: ActiveWorkspaceItem } => {
  const folders = normalizeFolders(
    deduplicateById(
      Array.isArray(record.projects)
        ? record.projects.map(sanitizeProject).filter((project): project is VideoProject => Boolean(project))
        : [],
    ),
  )
  const folderIds = new Set(folders.map((folder) => folder.id))
  const legacyConversations = deduplicateById(
    Array.isArray(record.conversations)
      ? record.conversations
          .map(sanitizeConversation)
          .filter((conversation): conversation is VideoConversation => Boolean(conversation))
      : [],
  )
  const chats: ChatWorkspaceItem[] = legacyConversations.map((conversation) => ({
    id: conversation.id,
    kind: 'chat',
    title: conversation.title,
    ...(conversation.projectId && folderIds.has(conversation.projectId) ? { folderId: conversation.projectId } : {}),
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    sortOrder: conversation.sortOrder,
    ...(conversation.lastMessageAt ? { lastMessageAt: conversation.lastMessageAt } : {}),
    taskIds: conversation.taskIds,
  }))
  const usedWorkspaceItemIds = new Set(chats.map((chat) => chat.id))
  const canvases: CanvasWorkspaceItem[] = folders.map((folder) => ({
    id: legacyCanvasId(folder.id, usedWorkspaceItemIds),
    kind: 'canvas',
    title: interfaceLanguage === 'en' ? 'Default canvas' : '默认画板',
    folderId: folder.id,
    createdAt: folder.createdAt,
    updatedAt: folder.updatedAt,
    sortOrder: chats.filter((chat) => chat.folderId === folder.id).length,
    workflowOwnerId: folder.id,
  }))
  const workspaceItems = normalizeAllWorkspaceOrders(deduplicateById([...chats, ...canvases]), folders)
  const activeProjectId = asString(record.activeProjectId, '').trim()
  const activeConversationId = asString(record.activeConversationId, '').trim()
  const activeCanvas = activeProjectId
    ? workspaceItems.find(
        (item): item is CanvasWorkspaceItem => item.kind === 'canvas' && item.workflowOwnerId === activeProjectId,
      )
    : undefined
  const activeChat = activeConversationId
    ? workspaceItems.find((item): item is ChatWorkspaceItem => item.kind === 'chat' && item.id === activeConversationId)
    : undefined
  const activeWorkspaceItem = activeCanvas
    ? { id: activeCanvas.id, kind: activeCanvas.kind }
    : activeChat
      ? { id: activeChat.id, kind: activeChat.kind }
      : undefined

  return {
    folders,
    workspaceItems,
    ...(activeWorkspaceItem ? { activeWorkspaceItem } : {}),
  }
}

export const sanitizeV2Workspace = (
  record: Record<string, unknown>,
): { folders: VideoFolder[]; workspaceItems: WorkspaceItem[]; activeWorkspaceItem?: ActiveWorkspaceItem } => {
  const folders = normalizeFolders(
    deduplicateById(
      Array.isArray(record.folders)
        ? record.folders.map(sanitizeFolder).filter((folder): folder is VideoFolder => Boolean(folder))
        : [],
    ),
  )
  const folderIds = new Set(folders.map((folder) => folder.id))
  const workspaceItems = normalizeAllWorkspaceOrders(
    deduplicateById(
      Array.isArray(record.workspaceItems)
        ? record.workspaceItems
            .map((item, index) => sanitizeWorkspaceItem(item, index, folderIds))
            .filter((item): item is WorkspaceItem => Boolean(item))
        : [],
    ),
    folders,
  )
  const activeRecord = asRecord(record.activeWorkspaceItem)
  const activeId = asString(activeRecord.id, '').trim()
  const activeItem = workspaceItems.find((item) => item.id === activeId)
  const activeWorkspaceItem =
    activeItem && activeRecord.kind === activeItem.kind ? { id: activeItem.id, kind: activeItem.kind } : undefined

  return {
    folders,
    workspaceItems,
    ...(activeWorkspaceItem ? { activeWorkspaceItem } : {}),
  }
}

export const synchronizeQuickTaskOwnership = (
  workspace: { workspaceItems: WorkspaceItem[]; activeWorkspaceItem?: ActiveWorkspaceItem },
  tasks: VideoTask[],
): { workspaceItems: WorkspaceItem[]; tasks: VideoTask[]; activeWorkspaceItem?: ActiveWorkspaceItem } => {
  let workspaceItems = workspace.workspaceItems
  let activeWorkspaceItem = workspace.activeWorkspaceItem
  const quickTasks = tasks.filter((task) => task.origin?.kind !== 'workflow')
  let chats = workspaceItems.filter((item): item is ChatWorkspaceItem => item.kind === 'chat')

  if (chats.length === 0 && quickTasks.length > 0) {
    const firstTask = quickTasks[0]
    const createdAt = firstTask?.createdAt ?? new Date().toISOString()
    const updatedAt = quickTasks.reduce(
      (latest, task) => (task.updatedAt > latest ? task.updatedAt : latest),
      createdAt,
    )
    const chat: ChatWorkspaceItem = {
      id: 'conversation-default',
      kind: 'chat',
      title: taskTitle(firstTask),
      createdAt,
      updatedAt,
      sortOrder: workspaceItems.filter((item) => item.folderId === undefined).length,
      lastMessageAt: updatedAt,
      taskIds: [],
    }
    workspaceItems = [...workspaceItems, chat]
    chats = [chat]
    activeWorkspaceItem ??= { id: chat.id, kind: chat.kind }
  }

  const chatIds = new Set(chats.map((chat) => chat.id))
  const taskOwnerById = new Map<string, string>()
  const normalizedTasks = tasks.map((task) => {
    if (task.origin?.kind === 'workflow') {
      const { conversationId: _conversationId, ...workflowTask } = task
      return workflowTask
    }

    const linkedChat = chats.find((chat) => chat.taskIds.includes(task.id))
    const requestedId =
      (task.conversationId && chatIds.has(task.conversationId) ? task.conversationId : undefined) ??
      (task.origin?.kind === 'quick_generate' && task.origin.conversationId && chatIds.has(task.origin.conversationId)
        ? task.origin.conversationId
        : undefined) ??
      linkedChat?.id ??
      chats[0]?.id

    if (!requestedId) {
      return task
    }

    taskOwnerById.set(task.id, requestedId)
    return {
      ...task,
      conversationId: requestedId,
      ...(task.origin?.kind === 'quick_generate' ? { origin: { ...task.origin, conversationId: requestedId } } : {}),
    }
  })
  const normalizedItems = workspaceItems.map((item) => {
    if (item.kind !== 'chat') {
      return item
    }

    const assignedIds = normalizedTasks.filter((task) => taskOwnerById.get(task.id) === item.id).map((task) => task.id)
    const assignedSet = new Set(assignedIds)
    const taskIds = [
      ...item.taskIds.filter((taskId) => assignedSet.has(taskId)),
      ...assignedIds.filter((taskId) => !item.taskIds.includes(taskId)),
    ]
    return { ...item, taskIds }
  })

  return {
    workspaceItems: normalizedItems,
    tasks: normalizedTasks,
    ...(activeWorkspaceItem ? { activeWorkspaceItem } : {}),
  }
}

export const sanitizePendingProjectCleanups = (value: unknown): PendingProjectCleanup[] => {
  if (!Array.isArray(value)) {
    return []
  }

  const seenProjectIds = new Set<string>()
  const cleanups: PendingProjectCleanup[] = []
  for (const item of value) {
    const record = asRecord(item)
    const projectId = asString(record.projectId, '').trim()
    const requestedAt = asString(record.requestedAt, '').trim()
    if (!projectId || !requestedAt || Number.isNaN(Date.parse(requestedAt)) || seenProjectIds.has(projectId)) {
      continue
    }
    seenProjectIds.add(projectId)
    cleanups.push({ projectId, requestedAt })
  }
  return cleanups
}

export const withReconciledMediaCatalogDefaults = (
  settings: VideoToolSettings,
  defaults: {
    defaultTextModelId?: string
    defaultImageModelId?: string
    defaultVideoModelId?: string
    defaultAudioModelId?: string
  },
): VideoToolSettings => {
  const {
    activeProvider: _activeProvider,
    providers: _providers,
    defaultTextModelId: _defaultTextModelId,
    defaultImageModelId: _defaultImageModelId,
    defaultVideoModelId: _defaultVideoModelId,
    defaultAudioModelId: _defaultAudioModelId,
    ...canonicalSettings
  } = settings
  return { ...canonicalSettings, ...defaults }
}
