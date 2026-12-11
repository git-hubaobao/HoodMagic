import { sanitizeUserPreferenceMutationState } from './userPreferences'
import { parseWorkspaceImportReceipts } from './workspaceImportReceipts'
import {
  type AssetGroup,
  type AssetItem,
  getAssetGroupLibraryKind,
  getAssetLibraryKind,
  type VideoTask,
} from '@hoodmagic/video-core'
import {
  reconcileMediaCatalogDefaults,
  sanitizeImageArtifacts,
  sanitizeImageProviderProfiles,
  sanitizeImageTasks,
  sanitizeMediaProviderProfiles,
} from './imageVideoToolData'
import { sanitizePromptTemplateCategories, sanitizePromptTemplates } from './promptTemplates'
import type {
  CanonicalVideoToolData,
  VideoConversation,
  VideoProject,
  VideoSessionState,
  VideoToolData,
} from './schema/types'
import { sanitizeTextLibraryItems } from './textLibrary'
import { backfillUsageRecords, type UsageRecord } from './usage'
import {
  asRecord,
  sanitizeLegacyVideoToolSettings,
  sanitizeVideoToolSettings,
  taskTitle,
} from './videoToolDataDefaults'
import {
  deduplicateById,
  migrateLegacyWorkspace,
  normalizeAllWorkspaceOrders,
  sanitizePendingProjectCleanups,
  sanitizeV2Workspace,
  synchronizeQuickTaskOwnership,
  withReconciledMediaCatalogDefaults,
} from './videoToolDataMigration'
import {
  isEmptyProviderModelDiscovery,
  sanitizeProviderConfigurationV5,
  sanitizeProviderModelDiscovery,
} from './videoToolDataProviderConfiguration'
import { removeUnavailableVideoProviders } from './videoToolDataProviderRemoval'
import { sanitizeTask } from './videoToolDataSanitizers'
import { UnsupportedVideoToolDataVersionError } from './videoToolDataV3'
import {
  type CanvasWorkspaceItem,
  type ChatWorkspaceItem,
  createVideoFolder,
  createWorkspaceItem,
  deleteVideoFolder,
  deleteWorkspaceItem,
  moveWorkspaceItem,
  renameWorkspaceItem,
  setActiveWorkspaceItem,
} from './workspace'

export const sanitizeVideoToolData = (value: unknown): CanonicalVideoToolData => {
  const record = asRecord(value)
  if (record.version !== 1 && record.version !== 2 && record.version !== 3 && record.version !== 4) {
    throw new UnsupportedVideoToolDataVersionError(record.version)
  }
  const assetCache = asRecord(record.assetCache)
  const legacySettings = record.version === 4 ? undefined : sanitizeLegacyVideoToolSettings(record.settings)
  const settings = legacySettings ?? sanitizeVideoToolSettings(record.settings)
  const tasks = deduplicateById(
    Array.isArray(record.tasks)
      ? record.tasks.map(sanitizeTask).filter((task): task is VideoTask => Boolean(task))
      : [],
  )
  const workspace =
    record.version === 1 ? migrateLegacyWorkspace(record, settings.interfaceLanguage) : sanitizeV2Workspace(record)
  const synchronized = synchronizeQuickTaskOwnership(workspace, tasks)
  const hasV3Collections = record.version === 3 || record.version === 4
  const promptTemplateCategories = hasV3Collections
    ? sanitizePromptTemplateCategories(record.promptTemplateCategories)
    : []
  const imageProviderProfiles = hasV3Collections ? sanitizeImageProviderProfiles(record.imageProviderProfiles) : []
  const mediaProviderProfiles = record.version === 4 ? sanitizeMediaProviderProfiles(record.mediaProviderProfiles) : []
  const { providerConfigurationV5, providerModelDiscoveryV1 } = removeUnavailableVideoProviders(
    sanitizeProviderConfigurationV5(record, record.version, settings),
    sanitizeProviderModelDiscovery(record.providerModelDiscoveryV1),
  )
  const catalogDefaults =
    record.version === 4 ? providerConfigurationV5.defaults : reconcileMediaCatalogDefaults(mediaProviderProfiles, {})
  const reconciledSettings = withReconciledMediaCatalogDefaults(settings, catalogDefaults)
  const imageTasks = hasV3Collections ? sanitizeImageTasks(record.imageTasks) : []
  const usageRecords = backfillUsageRecords({
    tasks: synchronized.tasks,
    imageTasks,
    imageProviderProfiles,
    usageRecords: hasV3Collections && Array.isArray(record.usageRecords) ? (record.usageRecords as UsageRecord[]) : [],
  })

  return {
    version: 4,
    ...(record.userPreferenceMutationState !== undefined ? { userPreferenceMutationState: sanitizeUserPreferenceMutationState(record.userPreferenceMutationState)! } : {}),
    ...(record.workspaceImportReceipts !== undefined ? { workspaceImportReceipts: parseWorkspaceImportReceipts(record.workspaceImportReceipts) } : {}),
    settings: reconciledSettings,
    folders: workspace.folders,
    workspaceItems: normalizeAllWorkspaceOrders(synchronized.workspaceItems, workspace.folders),
    ...(synchronized.activeWorkspaceItem ? { activeWorkspaceItem: synchronized.activeWorkspaceItem } : {}),
    tasks: synchronized.tasks,
    pendingProjectCleanups: sanitizePendingProjectCleanups(record.pendingProjectCleanups),
    mediaProviderProfiles,
    providerConfigurationV5,
    providerModelDiscoveryV1,
    imageProviderProfiles,
    imageTasks,
    imageArtifacts: hasV3Collections ? sanitizeImageArtifacts(record.imageArtifacts) : [],
    usageRecords,
    promptTemplateCategories,
    promptTemplates: hasV3Collections ? sanitizePromptTemplates(record.promptTemplates, promptTemplateCategories) : [],
    textLibraryItems: record.version === 4 ? sanitizeTextLibraryItems(record.textLibraryItems) : [],
    assetCache: {
      groups: Array.isArray(assetCache.groups) ? (assetCache.groups as AssetGroup[]) : [],
      items: Array.isArray(assetCache.items) ? (assetCache.items as AssetItem[]) : [],
      ...(typeof assetCache.updatedAt === 'string' ? { updatedAt: assetCache.updatedAt } : {}),
    },
  }
}

/**
 * Keeps an empty discovery default available to Main while avoiding a durable
 * schema expansion when an otherwise unchanged historical V4 document is read.
 */
export const toPersistedVideoToolData = (data: VideoToolData): VideoToolData => {
  if (!data.providerModelDiscoveryV1 || !isEmptyProviderModelDiscovery(data.providerModelDiscoveryV1)) {
    return data
  }

  const { providerModelDiscoveryV1: _providerModelDiscoveryV1, ...persisted } = data
  return persisted
}

export const upsertVideoTask = (data: VideoToolData, task: VideoTask): VideoToolData => {
  if (task.origin?.kind === 'workflow') {
    const { conversationId: _conversationId, ...workflowTask } = task
    const existingIndex = data.tasks.findIndex((item) => item.id === task.id)
    const tasks =
      existingIndex >= 0
        ? data.tasks.map((item, index) => (index === existingIndex ? workflowTask : item))
        : [workflowTask, ...data.tasks]

    return {
      ...data,
      workspaceItems: data.workspaceItems.map((item) =>
        item.kind === 'chat' ? { ...item, taskIds: item.taskIds.filter((taskId) => taskId !== task.id) } : item,
      ),
      tasks,
    }
  }

  let nextData = data
  const activeChatId = data.activeWorkspaceItem?.kind === 'chat' ? data.activeWorkspaceItem.id : undefined
  let conversationId =
    task.conversationId ??
    (task.origin?.kind === 'quick_generate' ? task.origin.conversationId : undefined) ??
    activeChatId
  let chat = nextData.workspaceItems.find(
    (item): item is ChatWorkspaceItem => item.kind === 'chat' && item.id === conversationId,
  )
  const explicitOwner = task.conversationId ?? (task.origin?.kind === 'quick_generate' ? task.origin.conversationId : undefined)
  if (explicitOwner && !chat) return data
  const now = task.updatedAt || new Date().toISOString()

  if (!chat) {
    const existingChat = nextData.workspaceItems.find((item): item is ChatWorkspaceItem => item.kind === 'chat')
    if (existingChat) {
      chat = existingChat
      conversationId = existingChat.id
    } else {
      const created = createWorkspaceItem(nextData, { kind: 'chat', title: taskTitle(task) })
      nextData = created.data
      chat = created.item as ChatWorkspaceItem
      conversationId = chat.id
    }
  }
  const chatId = chat.id

  const taskWithConversation: VideoTask = {
    ...task,
    conversationId: chatId,
    ...(task.origin?.kind === 'quick_generate' ? { origin: { ...task.origin, conversationId: chatId } } : {}),
  }
  const existingIndex = nextData.tasks.findIndex((item) => item.id === task.id)
  const tasks =
    existingIndex >= 0
      ? nextData.tasks.map((item, index) => (index === existingIndex ? taskWithConversation : item))
      : [taskWithConversation, ...nextData.tasks]

  return {
    ...nextData,
    ...(existingIndex < 0 ? { activeWorkspaceItem: { id: chat.id, kind: 'chat' as const } } : {}),
    workspaceItems: nextData.workspaceItems.map((item) => {
      if (item.kind !== 'chat') {
        return item
      }

      if (item.id !== chatId) {
        return { ...item, taskIds: item.taskIds.filter((taskId) => taskId !== task.id) }
      }

      const taskIds = [task.id, ...item.taskIds.filter((taskId) => taskId !== task.id)]
      const nextTitle = item.taskIds.length === 0 ? taskTitle(task, item.title) : item.title
      return {
        ...item,
        title: nextTitle,
        updatedAt: now,
        lastMessageAt: now,
        taskIds,
      }
    }),
    tasks,
  }
}

export const removeVideoTask = (data: VideoToolData, taskId: string): VideoToolData => {
  return {
    ...data,
    workspaceItems: data.workspaceItems.map((item) =>
      item.kind === 'chat' ? { ...item, taskIds: item.taskIds.filter((id) => id !== taskId) } : item,
    ),
    tasks: data.tasks.filter((task) => task.id !== taskId),
  }
}

export const getVideoSessionState = (data: VideoToolData): VideoSessionState => {
  const activeItem = data.activeWorkspaceItem
    ? data.workspaceItems.find((item) => item.id === data.activeWorkspaceItem?.id)
    : undefined
  const conversations = data.workspaceItems
    .filter((item): item is ChatWorkspaceItem => item.kind === 'chat')
    .map(
      (item): VideoConversation => ({
        id: item.id,
        title: item.title,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        sortOrder: item.sortOrder,
        ...(item.folderId ? { projectId: item.folderId } : {}),
        ...(item.lastMessageAt ? { lastMessageAt: item.lastMessageAt } : {}),
        taskIds: item.taskIds,
      }),
    )

  return {
    projects: data.folders,
    conversations,
    ...(activeItem?.kind === 'canvas' && activeItem.folderId ? { activeProjectId: activeItem.folderId } : {}),
    ...(activeItem?.kind === 'chat' ? { activeConversationId: activeItem.id } : {}),
  }
}

export const createVideoProject = (
  data: VideoToolData,
  name = '新项目',
): { data: VideoToolData; project: VideoProject } => {
  const createdFolder = createVideoFolder(data, name.trim() || '新项目')
  const createdCanvas = createWorkspaceItem(createdFolder.data, {
    kind: 'canvas',
    title: data.settings.interfaceLanguage === 'en' ? 'Default canvas' : '默认画板',
    folderId: createdFolder.folder.id,
  })

  return {
    data: createdCanvas.data,
    project: createdFolder.folder,
  }
}

export const deleteVideoProject = (data: VideoToolData, projectId: string): VideoToolData => {
  if (!data.folders.some((folder) => folder.id === projectId)) {
    throw new Error('Project not found.')
  }
  return deleteVideoFolder(data, projectId)
}

export const createVideoConversation = (
  data: VideoToolData,
  options: { projectId?: string; title?: string } = {},
): { data: VideoToolData; conversation: VideoConversation } => {
  if (options.projectId && !data.folders.some((folder) => folder.id === options.projectId)) {
    throw new Error('Project not found.')
  }
  const created = createWorkspaceItem(data, {
    kind: 'chat',
    title: options.title?.trim() || '新对话',
    ...(options.projectId ? { folderId: options.projectId } : {}),
  })
  const item = created.item as ChatWorkspaceItem
  const conversation: VideoConversation = {
    id: item.id,
    title: item.title,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    sortOrder: item.sortOrder,
    ...(item.folderId ? { projectId: item.folderId } : {}),
    ...(item.lastMessageAt ? { lastMessageAt: item.lastMessageAt } : {}),
    taskIds: item.taskIds,
  }

  return {
    data: created.data,
    conversation,
  }
}

export const deleteVideoConversation = (data: VideoToolData, conversationId: string): VideoToolData => {
  const conversation = data.workspaceItems.find(
    (item): item is ChatWorkspaceItem => item.kind === 'chat' && item.id === conversationId,
  )
  if (!conversation) {
    throw new Error('Chat not found.')
  }
  return deleteWorkspaceItem(data, conversationId)
}

export const renameVideoConversation = (data: VideoToolData, conversationId: string, title: string): VideoToolData => {
  const nextTitle = title.trim()
  if (!nextTitle) {
    throw new Error('Chat title is required.')
  }

  const conversationExists = data.workspaceItems.some((item) => item.kind === 'chat' && item.id === conversationId)
  if (!conversationExists) {
    throw new Error('Chat not found.')
  }
  return renameWorkspaceItem(data, conversationId, nextTitle)
}

export const moveVideoConversation = (
  data: VideoToolData,
  conversationId: string,
  projectId?: string,
): VideoToolData => {
  const conversation = data.workspaceItems.find(
    (item): item is ChatWorkspaceItem => item.kind === 'chat' && item.id === conversationId,
  )
  if (!conversation) {
    throw new Error('Chat not found.')
  }

  if (projectId && !data.folders.some((folder) => folder.id === projectId)) {
    throw new Error('Project not found.')
  }

  return moveWorkspaceItem(data, conversationId, projectId)
}

export const setActiveVideoConversation = (data: VideoToolData, conversationId: string): VideoToolData => {
  if (!data.workspaceItems.some((item) => item.kind === 'chat' && item.id === conversationId)) {
    return data
  }
  return setActiveWorkspaceItem(data, conversationId)
}

export const setActiveVideoProject = (data: VideoToolData, projectId: string): VideoToolData => {
  if (!data.folders.some((folder) => folder.id === projectId)) {
    return data
  }
  const canvas = data.workspaceItems
    .filter((item): item is CanvasWorkspaceItem => item.kind === 'canvas' && item.folderId === projectId)
    .sort((left, right) => left.sortOrder - right.sortOrder)[0]
  return canvas ? setActiveWorkspaceItem(data, canvas.id) : data
}

export const updateAssetCache = (data: VideoToolData, groups: AssetGroup[], items: AssetItem[]): VideoToolData => {
  const managedGroups = data.assetCache.groups.filter((group) => {
    const kind = getAssetGroupLibraryKind(group)
    return kind === 'local' || kind === 'public_url'
  })
  const virtualHumanGroups = groups.map((group) => ({
    ...group,
    libraryKind: 'virtual_human' as const,
  }))
  const managedItems = data.assetCache.items.filter((item) => {
    const kind = getAssetLibraryKind(item)
    return kind === 'local' || kind === 'public_url'
  })
  const virtualHumanItems = items.map((item) => ({
    ...item,
    libraryKind: 'virtual_human' as const,
    sourceType: 'remote' as const,
  }))
  return {
    ...data,
    assetCache: {
      groups: [...managedGroups, ...virtualHumanGroups],
      items: [...managedItems, ...virtualHumanItems],
      updatedAt: new Date().toISOString(),
    },
  }
}
