import {
  createVideoFolder,
  createWorkspaceItem,
  deleteVideoFolder,
  getVideoSessionState,
  moveWorkspaceItem,
  renameVideoFolder,
  renameWorkspaceItem,
  setActiveWorkspaceItem,
  isChatGenerationMode,
  setChatGenerationMode,
  setChatVideoDraft,
  sanitizeChatVideoDraft,
  type CreateWorkspaceItemOptions,
  type VideoToolData,
} from '@hoodmagic/storage'

import { WORKSPACE_IPC_CHANNELS, type VideoToolSessionState } from '../shared/video'
import type { ImageReferenceStagingService } from './images/imageReferenceStagingService'
import type { VideoToolDataStore } from './videoToolDataStore'

export type WorkspaceIpcHandler = (_event: unknown, ...args: unknown[]) => unknown

export type WorkspaceIpcRegistrar = {
  handle: (channel: string, handler: WorkspaceIpcHandler) => void
}

export type WorkspaceIpcDependencies = {
  dataStore: Pick<VideoToolDataStore, 'read' | 'transact'>
  draftReferences?: Pick<ImageReferenceStagingService, 'projectChatDraftReferences' | 'releaseUnusedDraftReferences'>
  deleteItem: (itemId: string) => Promise<VideoToolData>
}

export class WorkspaceIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid Workspace IPC request: ${message}`)
    this.name = 'WorkspaceIpcValidationError'
  }
}

export const toVideoToolSessionState = (data: VideoToolData): VideoToolSessionState => ({
  ...getVideoSessionState(data),
  folders: data.folders,
  workspaceItems: data.workspaceItems.map((item) => {
    if (item.kind !== 'chat') return item
    const { videoDraftReceipts: _mainOnlyReceipts, ...publicItem } = item
    return publicItem
  }),
  ...(data.activeWorkspaceItem ? { activeWorkspaceItem: data.activeWorkspaceItem } : {}),
})

/** Read-only rehydration. Ephemeral preview descriptors never enter persisted workspace data. */
export const projectVideoToolSessionState = async (
  data: VideoToolData,
  references?: Pick<ImageReferenceStagingService, 'projectChatDraftReferences'>,
): Promise<VideoToolSessionState> => {
  const session = structuredClone(toVideoToolSessionState(data))
  if (references) await Promise.all(session.workspaceItems.map(async (item) => {
    if (item.kind !== 'chat' || !item.videoDraft?.composer) return
    item.videoDraft.composer.image.references = await references.projectChatDraftReferences(
      item.videoDraft.composer.image.references,
    )
  }))
  return session
}

const assertName = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 120) {
    throw new WorkspaceIpcValidationError(`${field} must be between 1 and 120 characters.`)
  }
  return value.trim()
}

const assertIdentifier = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) {
    throw new WorkspaceIpcValidationError(`${field} must be between 1 and 200 characters.`)
  }
  return value.trim()
}

const assertArgumentCount = (args: unknown[], minimum: number, maximum = minimum): void => {
  if (args.length < minimum || args.length > maximum) {
    throw new WorkspaceIpcValidationError(
      `expected ${minimum === maximum ? minimum : `${minimum}-${maximum}`} argument(s).`,
    )
  }
}

const parseCreateWorkspaceItemRequest = (value: unknown): CreateWorkspaceItemOptions => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkspaceIpcValidationError('create item request must be an object.')
  }
  const request = value as Record<string, unknown>
  const unexpectedKey = Object.keys(request).find((key) => key !== 'kind' && key !== 'title' && key !== 'folderId')
  if (unexpectedKey) {
    throw new WorkspaceIpcValidationError(`unexpected field "${unexpectedKey}".`)
  }
  if (request.kind !== 'chat' && request.kind !== 'canvas') {
    throw new WorkspaceIpcValidationError('kind must be chat or canvas.')
  }
  return {
    kind: request.kind,
    title: assertName(request.title, 'title'),
    ...(request.folderId !== undefined ? { folderId: assertIdentifier(request.folderId, 'folderId') } : {}),
  }
}

export const registerWorkspaceIpc = (
  registrar: WorkspaceIpcRegistrar,
  dependencies: WorkspaceIpcDependencies,
): void => {
  const { dataStore, deleteItem, draftReferences } = dependencies
  const projectSession = (data: VideoToolData) => projectVideoToolSessionState(data, draftReferences)

  registrar.handle(WORKSPACE_IPC_CHANNELS.createFolder, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    return projectSession(
      await dataStore.transact((data) => createVideoFolder(data, assertName(args[0], 'name')).data),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.renameFolder, async (_event, ...args) => {
    assertArgumentCount(args, 2)
    return projectSession(
      await dataStore.transact((data) =>
        renameVideoFolder(data, assertIdentifier(args[0], 'folderId'), assertName(args[1], 'name')),
      ),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.deleteFolder, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    return projectSession(
      await dataStore.transact((data) => deleteVideoFolder(data, assertIdentifier(args[0], 'folderId'))),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    return projectSession(
      await dataStore.transact((data) => createWorkspaceItem(data, parseCreateWorkspaceItemRequest(args[0])).data),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const itemId = assertIdentifier(args[0], 'itemId')
    return projectSession(
      await dataStore.transact((data) => {
        if (!data.workspaceItems.some((item) => item.id === itemId)) {
          throw new Error('Workspace item not found.')
        }
        return setActiveWorkspaceItem(data, itemId)
      }),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 2)
    return projectSession(
      await dataStore.transact((data) =>
        renameWorkspaceItem(data, assertIdentifier(args[0], 'itemId'), assertName(args[1], 'title')),
      ),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.setChatVideoDraft, async (_event, ...args) => {
    assertArgumentCount(args, 2)
    const itemId = assertIdentifier(args[0], 'itemId')
    const draft = sanitizeChatVideoDraft(args[1])
    if (!draft) throw new WorkspaceIpcValidationError('Invalid video draft.')
    if (draft.composer && draftReferences)
      draft.composer.image.references = await draftReferences.projectChatDraftReferences(
        draft.composer.image.references,
        { retainForDraft: true },
      )
    let previousIds: string[] = []
    await dataStore.transact((data) => {
      const previous = data.workspaceItems.find((item) => item.id === itemId)
      previousIds =
        previous?.kind === 'chat'
          ? (previous.videoDraft?.composer?.image.references ?? []).map((ref) => ref.referenceId)
          : []
      return setChatVideoDraft(data, itemId, draft)
    })
    if (draftReferences) await draftReferences.releaseUnusedDraftReferences(previousIds)
    return draft
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, async (_event, ...args) => {
    assertArgumentCount(args, 2)
    const itemId = assertIdentifier(args[0], 'itemId')
    const mode = args[1]
    if (!isChatGenerationMode(mode)) {
      throw new WorkspaceIpcValidationError('mode must be image, video or audio.')
    }
    await dataStore.transact((data) => setChatGenerationMode(data, itemId, mode))
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1, 2)
    const folderId = args[1] === undefined ? undefined : assertIdentifier(args[1], 'folderId')
    return projectSession(
      await dataStore.transact((data) => moveWorkspaceItem(data, assertIdentifier(args[0], 'itemId'), folderId)),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const itemId = assertIdentifier(args[0], 'itemId')
    const previous = (await dataStore.read()).workspaceItems.find((item) => item.id === itemId)
    const previousIds =
      previous?.kind === 'chat'
        ? (previous.videoDraft?.composer?.image.references ?? []).map((ref) => ref.referenceId)
        : []
    const updated = await deleteItem(itemId)
    if (draftReferences) await draftReferences.releaseUnusedDraftReferences(previousIds)
    return projectSession(updated)
  })
}
