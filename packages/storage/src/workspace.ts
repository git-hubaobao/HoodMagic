import { sanitizeChatComposerDraft, type ChatComposerDraft } from './chatComposerDraft'
import { nextChatVideoDraftRevision, type ChatVideoDraftReceipt } from './chatVideoDraftRevision'
import type { VideoGenerationMode, VideoRatio, VideoResolution, VideoTask } from '@hoodmagic/video-core'
import { parseVideoOperationParameters } from '@hoodmagic/video-core'

export type VideoFolder = {
  id: string
  name: string
  createdAt: string
  updatedAt: string
  sortOrder: number
}

export type WorkspaceItemBase = {
  id: string
  kind: 'chat' | 'canvas'
  title: string
  folderId?: string
  createdAt: string
  updatedAt: string
  sortOrder: number
}

/** Per-chat user intent only; no credentials, media URLs or frozen task state. */
export type ChatVideoDraft = import('@hoodmagic/video-core').VideoOperationParameters & {
  composer?: ChatComposerDraft
  videoGenerationMode: VideoGenerationMode
  modelConfigId: string
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  useWebSearch: boolean
  returnLastFrame: boolean
  watermark: boolean
  seed: string
  outputFormat?: 'mp4' | 'mov'
  attachments?: import('@hoodmagic/video-core').VideoGenerationRequest['attachments']
}

export const sanitizeChatVideoDraft = (value: unknown): ChatVideoDraft | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const v = value as Record<string, unknown>
  const operation = parseVideoOperationParameters(v)
  if (!operation) return undefined
  if (
    !['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'reference', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control'].includes(
      v.videoGenerationMode as string,
    ) ||
    typeof v.modelConfigId !== 'string' ||
    v.modelConfigId.length > 256 ||
    !['360p', '540p', '480p', '720p', '1080p', '4k', '768p', '2k'].includes(v.resolution as string) ||
    !['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(v.ratio as string) ||
    !Number.isInteger(v.duration) ||
    !(v.duration === -1 || ((v.duration as number) >= 2 && (v.duration as number) <= 300)) ||
    ['generateAudio', 'useWebSearch', 'returnLastFrame', 'watermark'].some((key) => typeof v[key] !== 'boolean') ||
    typeof v.seed !== 'string' ||
    v.seed.length > 32 ||
    (v.outputFormat !== undefined && v.outputFormat !== 'mp4' && v.outputFormat !== 'mov')
  )
    return undefined
  return {
    ...(sanitizeChatComposerDraft(v.composer) ? { composer: sanitizeChatComposerDraft(v.composer)! } : {}),
    videoGenerationMode: v.videoGenerationMode as VideoGenerationMode,
    modelConfigId: v.modelConfigId,
    resolution: v.resolution as VideoResolution,
    ratio: v.ratio as VideoRatio,
    duration: v.duration as number,
    generateAudio: v.generateAudio as boolean,
    useWebSearch: v.useWebSearch as boolean,
    returnLastFrame: v.returnLastFrame as boolean,
    watermark: v.watermark as boolean,
    seed: v.seed,
    ...(v.outputFormat === 'mp4' || v.outputFormat === 'mov' ? { outputFormat: v.outputFormat } : {}),
    ...operation,
    ...(operation.attachments ? { attachments: operation.attachments } : {}),
  }
}

export type ChatWorkspaceItem = WorkspaceItemBase & {
  kind: 'chat'
  /** `text` is retained for existing profiles only. */
  generationMode?: ChatGenerationMode | 'text'
  videoDraft?: ChatVideoDraft
  /** Monotonic user-intent revision; independent of audio drafts and generation runs. */
  videoDraftRevision?: number
  /** Main-only write-ahead receipts, removed only after the durable operation is acknowledged. */
  videoDraftReceipts?: readonly ChatVideoDraftReceipt[]
  lastMessageAt?: string
  taskIds: string[]
}

export type CanvasWorkspaceItem = WorkspaceItemBase & {
  kind: 'canvas'
  workflowOwnerId: string
}

export type WorkspaceItem = ChatWorkspaceItem | CanvasWorkspaceItem

export type ActiveWorkspaceItem = {
  id: string
  kind: WorkspaceItem['kind']
}

export type CreateWorkspaceItemOptions = {
  kind: WorkspaceItem['kind']
  title: string
  folderId?: string
}

type WorkspaceData = {
  folders: VideoFolder[]
  workspaceItems: WorkspaceItem[]
  activeWorkspaceItem?: ActiveWorkspaceItem
  tasks: VideoTask[]
}

const createId = (prefix: string): string => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const requireName = (value: string, label: string): string => {
  const normalized = value.trim()
  if (!normalized) {
    throw new Error(`${label} is required.`)
  }
  return normalized
}

const itemBelongsToFolder = (item: WorkspaceItem, folderId: string | undefined): boolean => item.folderId === folderId

const compareStoredOrder = (
  left: { value: { sortOrder: number }; index: number },
  right: { value: { sortOrder: number }; index: number },
): number => left.value.sortOrder - right.value.sortOrder || left.index - right.index

const orderedFolders = (folders: VideoFolder[]): VideoFolder[] =>
  folders
    .map((value, index) => ({ value, index }))
    .sort(compareStoredOrder)
    .map(({ value }) => value)

const orderedItems = (items: WorkspaceItem[], folderId: string | undefined): WorkspaceItem[] =>
  items
    .map((value, index) => ({ value, index }))
    .filter(({ value }) => itemBelongsToFolder(value, folderId))
    .sort(compareStoredOrder)
    .map(({ value }) => value)

const normalizeFolderOrder = (folders: VideoFolder[]): VideoFolder[] => {
  const orderById = new Map(orderedFolders(folders).map((folder, index) => [folder.id, index]))
  return folders.map((folder) => {
    const sortOrder = orderById.get(folder.id)
    return sortOrder === undefined || sortOrder === folder.sortOrder ? folder : { ...folder, sortOrder }
  })
}

export const normalizeWorkspaceSiblingOrders = (
  items: WorkspaceItem[],
  folderIds: ReadonlyArray<string | undefined>,
): WorkspaceItem[] => {
  const uniqueFolderKeys = new Set(folderIds.map((folderId) => folderId ?? null))
  const orderById = new Map<string, number>()

  for (const folderKey of uniqueFolderKeys) {
    const folderId = folderKey ?? undefined
    orderedItems(items, folderId).forEach((item, index) => orderById.set(item.id, index))
  }

  return items.map((item) => {
    const sortOrder = orderById.get(item.id)
    return sortOrder === undefined || sortOrder === item.sortOrder ? item : { ...item, sortOrder }
  })
}

const withoutFolder = <T extends WorkspaceItem>(item: T): T => {
  const { folderId: _folderId, ...ungrouped } = item
  return ungrouped as T
}

const withActiveItem = <T extends WorkspaceData>(data: T, activeWorkspaceItem?: ActiveWorkspaceItem): T => {
  const { activeWorkspaceItem: _previousActiveWorkspaceItem, ...dataWithoutActiveItem } = data
  return {
    ...dataWithoutActiveItem,
    ...(activeWorkspaceItem ? { activeWorkspaceItem } : {}),
  } as T
}

const pickNextActiveWorkspaceItem = (items: WorkspaceItem[]): ActiveWorkspaceItem | undefined => {
  const next = items[0]
  return next ? { id: next.id, kind: next.kind } : undefined
}

export const createVideoFolder = <T extends WorkspaceData>(data: T, name: string): { data: T; folder: VideoFolder } => {
  const now = new Date().toISOString()
  const folders = normalizeFolderOrder(data.folders)
  const folder: VideoFolder = {
    id: createId('folder'),
    name: requireName(name, 'Folder name'),
    createdAt: now,
    updatedAt: now,
    sortOrder: folders.length,
  }

  return {
    data: { ...data, folders: [...folders, folder] },
    folder,
  }
}

export const renameVideoFolder = <T extends WorkspaceData>(data: T, folderId: string, name: string): T => {
  const folder = data.folders.find((item) => item.id === folderId)
  if (!folder) {
    throw new Error('Folder not found.')
  }

  const nextName = requireName(name, 'Folder name')
  if (folder.name === nextName) {
    return data
  }

  const now = new Date().toISOString()
  return {
    ...data,
    folders: data.folders.map((item) => (item.id === folderId ? { ...item, name: nextName, updatedAt: now } : item)),
  }
}

export const deleteVideoFolder = <T extends WorkspaceData>(data: T, folderId: string): T => {
  if (!data.folders.some((folder) => folder.id === folderId)) {
    throw new Error('Folder not found.')
  }

  const existingUngrouped = orderedItems(data.workspaceItems, undefined)
  const movedChildren = orderedItems(data.workspaceItems, folderId)
  const ungroupedOrder = new Map([...existingUngrouped, ...movedChildren].map((item, index) => [item.id, index]))
  const now = new Date().toISOString()
  const workspaceItems = data.workspaceItems.map((item) => {
    const sortOrder = ungroupedOrder.get(item.id)
    if (sortOrder === undefined) {
      return item
    }

    if (item.folderId === folderId) {
      return {
        ...withoutFolder(item),
        updatedAt: now,
        sortOrder,
      }
    }

    return item.sortOrder === sortOrder ? item : { ...item, sortOrder }
  })

  const folders = normalizeFolderOrder(data.folders.filter((folder) => folder.id !== folderId))
  return {
    ...data,
    folders,
    workspaceItems: normalizeWorkspaceSiblingOrders(workspaceItems, [undefined, ...folders.map((folder) => folder.id)]),
  }
}

export const createWorkspaceItem = <T extends WorkspaceData>(
  data: T,
  options: CreateWorkspaceItemOptions,
  /** Main's durable project saga allocates this before touching the config file. */
  identity?: { id: string; createdAt: string },
): { data: T; item: WorkspaceItem } => {
  if (options.folderId && !data.folders.some((folder) => folder.id === options.folderId)) {
    throw new Error('Folder not found.')
  }

  if (options.kind !== 'chat' && options.kind !== 'canvas') {
    throw new Error('Workspace item kind must be chat or canvas.')
  }

  const now = identity?.createdAt ?? new Date().toISOString()
  const id = identity?.id ?? createId(options.kind)
  if (data.workspaceItems.some(item => item.id === id)) throw new Error('Workspace identity already exists.')
  const title = requireName(options.title, 'Workspace item title')
  const workspaceItems = normalizeWorkspaceSiblingOrders(data.workspaceItems, [options.folderId])
  const base = {
    id,
    title,
    ...(options.folderId ? { folderId: options.folderId } : {}),
    createdAt: now,
    updatedAt: now,
    sortOrder: orderedItems(workspaceItems, options.folderId).length,
  }
  const item: WorkspaceItem =
    options.kind === 'chat' ? { ...base, kind: 'chat', taskIds: [] } : { ...base, kind: 'canvas', workflowOwnerId: id }

  return {
    data: {
      ...data,
      workspaceItems: [...workspaceItems, item],
      activeWorkspaceItem: { id: item.id, kind: item.kind },
    },
    item,
  }
}

export const renameWorkspaceItem = <T extends WorkspaceData>(data: T, itemId: string, title: string): T => {
  const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
  if (!item) {
    throw new Error('Workspace item not found.')
  }

  const nextTitle = requireName(title, 'Workspace item title')
  if (item.title === nextTitle) {
    return data
  }

  const now = new Date().toISOString()
  return {
    ...data,
    workspaceItems: data.workspaceItems.map((candidate) =>
      candidate.id === itemId ? { ...candidate, title: nextTitle, updatedAt: now } : candidate,
    ),
  }
}

export type ChatGenerationMode = 'image' | 'video' | 'audio'
export const isChatGenerationMode = (value: unknown): value is ChatGenerationMode =>
  value === 'image' || value === 'video' || value === 'audio'

export const setChatGenerationMode = <T extends WorkspaceData>(
  data: T,
  itemId: string,
  generationMode: ChatGenerationMode,
): T => {
  if (!isChatGenerationMode(generationMode)) throw new TypeError('Invalid chat generation mode.')
  const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
  if (item?.kind !== 'chat') throw new Error('Chat workspace item not found.')
  if (item.generationMode === generationMode) return data
  return {
    ...data,
    workspaceItems: data.workspaceItems.map((candidate) =>
      candidate.id === itemId && candidate.kind === 'chat' ? { ...candidate, generationMode } : candidate,
    ),
  }
}

export const setChatVideoDraft = <T extends WorkspaceData>(data: T, itemId: string, value: unknown): T => {
  const videoDraft = sanitizeChatVideoDraft(value)
  if (!videoDraft) throw new TypeError('Invalid chat video draft.')
  const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
  if (item?.kind !== 'chat') throw new Error('Chat workspace item not found.')
  if (JSON.stringify(item.videoDraft) === JSON.stringify(videoDraft)) return data
  return {
    ...data,
    workspaceItems: data.workspaceItems.map((candidate) =>
      candidate.id === itemId && candidate.kind === 'chat'
        ? { ...candidate, videoDraft, videoDraftRevision: nextChatVideoDraftRevision(candidate.videoDraftRevision) }
        : candidate,
    ),
  }
}

export const moveWorkspaceItem = <T extends WorkspaceData>(data: T, itemId: string, folderId?: string): T => {
  const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
  if (!item) {
    throw new Error('Workspace item not found.')
  }

  if (folderId && !data.folders.some((folder) => folder.id === folderId)) {
    throw new Error('Folder not found.')
  }

  if (item.folderId === folderId) {
    return data
  }

  const sourceFolderId = item.folderId
  const targetSiblings = orderedItems(
    data.workspaceItems.filter((candidate) => candidate.id !== itemId),
    folderId,
  )
  const targetOrder = targetSiblings.reduce((largest, sibling) => Math.max(largest, sibling.sortOrder), -1) + 1
  const now = new Date().toISOString()
  const movedItem = {
    ...withoutFolder(item),
    ...(folderId ? { folderId } : {}),
    updatedAt: now,
    sortOrder: targetOrder,
  } as WorkspaceItem
  const movedItems = data.workspaceItems.map((candidate) => (candidate.id === itemId ? movedItem : candidate))

  return {
    ...data,
    workspaceItems: normalizeWorkspaceSiblingOrders(movedItems, [sourceFolderId, folderId]),
  }
}

const isQuickTaskForChat = (task: VideoTask, chat: ChatWorkspaceItem): boolean => {
  if (task.origin?.kind === 'workflow') {
    return false
  }

  return (
    task.conversationId === chat.id ||
    (task.origin?.kind === 'quick_generate' && task.origin.conversationId === chat.id) ||
    chat.taskIds.includes(task.id)
  )
}

export const deleteWorkspaceItem = <T extends WorkspaceData>(data: T, itemId: string): T => {
  const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
  if (!item) {
    throw new Error('Workspace item not found.')
  }

  const retainedItems = data.workspaceItems.filter((candidate) => candidate.id !== itemId)
  const removedTaskIds =
    item.kind === 'chat'
      ? new Set(data.tasks.filter((task) => isQuickTaskForChat(task, item)).map((task) => task.id))
      : new Set<string>()
  const workspaceItems = normalizeWorkspaceSiblingOrders(
    retainedItems.map((candidate) =>
      candidate.kind === 'chat' && removedTaskIds.size > 0
        ? { ...candidate, taskIds: candidate.taskIds.filter((taskId) => !removedTaskIds.has(taskId)) }
        : candidate,
    ),
    [item.folderId],
  )
  const nextActiveWorkspaceItem =
    data.activeWorkspaceItem?.id === itemId ? pickNextActiveWorkspaceItem(workspaceItems) : data.activeWorkspaceItem
  const next = {
    ...data,
    workspaceItems,
    tasks: data.tasks.filter((task) => !removedTaskIds.has(task.id)),
  } as T

  return withActiveItem(next, nextActiveWorkspaceItem)
}

export const setActiveWorkspaceItem = <T extends WorkspaceData>(data: T, itemId: string): T => {
  const item = data.workspaceItems.find((candidate) => candidate.id === itemId)
  if (!item) {
    return data
  }

  if (data.activeWorkspaceItem?.id === item.id && data.activeWorkspaceItem.kind === item.kind) {
    return data
  }

  return {
    ...data,
    activeWorkspaceItem: { id: item.id, kind: item.kind },
  }
}
