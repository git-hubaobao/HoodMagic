import {
  createVideoFolder,
  createWorkspaceItem,
  deleteVideoFolder,
  moveWorkspaceItem,
  renameVideoFolder,
  renameWorkspaceItem,
  setActiveWorkspaceItem,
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
  createFileBoard?: (title: string) => Promise<VideoToolData>
  deleteItem: (itemId: string) => Promise<VideoToolData>
}

export class WorkspaceIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid Workspace IPC request: ${message}`)
    this.name = 'WorkspaceIpcValidationError'
  }
}

export const toVideoToolSessionState = (data: VideoToolData): VideoToolSessionState => ({
  projects: [], conversations: [], folders: data.folders,
  workspaceItems: data.workspaceItems.filter(item => item.kind === 'canvas'),
  ...(data.activeWorkspaceItem?.kind === 'canvas' ? { activeWorkspaceItem: data.activeWorkspaceItem } : {}),
})

export const projectVideoToolSessionState = async (data: VideoToolData): Promise<VideoToolSessionState> =>
  structuredClone(toVideoToolSessionState(data))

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
  if (request.kind !== 'canvas') {
    throw new WorkspaceIpcValidationError('Only canvas items can be created.')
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
  const { dataStore, deleteItem } = dependencies
  const projectSession = (data: VideoToolData) => projectVideoToolSessionState(data)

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
    const request = parseCreateWorkspaceItemRequest(args[0])
    if (dependencies.createFileBoard) {
      if (request.kind !== 'canvas' || request.folderId) throw new WorkspaceIpcValidationError('Select a project board.')
      return projectSession(await dependencies.createFileBoard(request.title))
    }
    return projectSession(await dataStore.transact((data) => createWorkspaceItem(data, request).data))
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const itemId = assertIdentifier(args[0], 'itemId')
    return projectSession(
      await dataStore.transact((data) => {
        if (!data.workspaceItems.some((item) => item.id === itemId && item.kind === 'canvas')) {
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

  registrar.handle(WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1, 2)
    const folderId = args[1] === undefined ? undefined : assertIdentifier(args[1], 'folderId')
    return projectSession(
      await dataStore.transact((data) => moveWorkspaceItem(data, assertIdentifier(args[0], 'itemId'), folderId)),
    )
  })

  registrar.handle(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    if (dependencies.createFileBoard) throw new WorkspaceIpcValidationError('Cannot delete a bound project board.')
    const itemId = assertIdentifier(args[0], 'itemId')
    const previous = (await dataStore.read()).workspaceItems.find((item) => item.id === itemId)
    if (previous?.kind !== 'canvas') throw new WorkspaceIpcValidationError('Unknown board.')
    return projectSession(await deleteItem(itemId))
  })
}
