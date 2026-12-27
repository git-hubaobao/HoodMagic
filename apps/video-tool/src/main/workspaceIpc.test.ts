import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { deleteWorkspaceItem } from '@hoodmagic/storage'
import { afterEach, describe, expect, test } from 'vitest'

import { VideoToolDataStore } from './videoToolDataStore'
import { WORKSPACE_IPC_CHANNELS } from '../shared/video'
import { projectVideoToolSessionState, registerWorkspaceIpc, type WorkspaceIpcHandler } from './registerWorkspaceIpc'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const createHandlerHarness = () => {
  const handlers = new Map<string, WorkspaceIpcHandler>()
  return {
    handlers,
    registrar: {
      handle: (channel: string, handler: WorkspaceIpcHandler): void => {
        handlers.set(channel, handler)
      },
    },
    invoke: async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const handler = handlers.get(channel)
      if (!handler) {
        throw new Error(`Missing IPC handler: ${channel}`)
      }
      return handler({}, ...args)
    },
  }
}

describe('registerWorkspaceIpc', () => {
  test('rejects new Chat owners and excludes old records without mutating their drafts', async () => {
    const { createDefaultVideoToolData, createWorkspaceItem } = await import('@hoodmagic/storage')
    const { data } = createWorkspaceItem(createDefaultVideoToolData(),{kind:'chat',title:'Old'})
    const before = structuredClone(data)
    const harness = createHandlerHarness()
    registerWorkspaceIpc(harness.registrar,{ dataStore: {read:async()=>data, transact:async()=>{ throw new Error('unexpected write') }},
      deleteItem:async()=>{throw new Error('unexpected delete')} })
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem,{kind:'chat',title:'Blocked'})).rejects.toMatchObject({name:'WorkspaceIpcValidationError'})
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem,data.workspaceItems[0]!.id)).rejects.toMatchObject({name:'WorkspaceIpcValidationError'})
    for(const channel of ['video-tool:set-chat-generation-mode','video-tool:set-chat-video-draft'])expect(harness.handlers.has(channel)).toBe(false)
    expect(await projectVideoToolSessionState(data)).toMatchObject({workspaceItems:[],conversations:[]})
    expect(data).toEqual(before)
  })

  test('creates folders and canvas items while Main derives the workflow owner', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workspace-ipc-'))
    temporaryDirectories.push(directory)
    const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
    const harness = createHandlerHarness()
    registerWorkspaceIpc(harness.registrar, {
      dataStore,
      deleteItem: (itemId) => dataStore.transact((data) => deleteWorkspaceItem(data, itemId)),
    })

    expect([...harness.handlers.keys()]).toEqual(Object.values(WORKSPACE_IPC_CHANNELS))

    const withFolder = (await harness.invoke('video-tool:create-folder', 'Storyboard')) as {
      folders: Array<{ id: string }>
    }
    const folderId = withFolder.folders[0]?.id
    expect(folderId).toBeTruthy()

    const withCanvas = (await harness.invoke('video-tool:create-workspace-item', {
      kind: 'canvas',
      title: 'Opening shot',
      folderId,
    })) as {
      workspaceItems: Array<{ id: string; kind: string; workflowOwnerId?: string }>
      activeWorkspaceItem?: { id: string; kind: string }
    }
    const canvas = withCanvas.workspaceItems[0]
    expect(canvas).toMatchObject({ kind: 'canvas', workflowOwnerId: canvas?.id })
    expect(withCanvas.activeWorkspaceItem).toEqual({ id: canvas?.id, kind: 'canvas' })

    await expect(
      harness.invoke('video-tool:create-workspace-item', {
        kind: 'canvas',
        title: 'Injected owner',
        workflowOwnerId: 'renderer-controlled',
      }),
    ).rejects.toMatchObject({ name: 'WorkspaceIpcValidationError' })
  })

  test('validates and applies folder and workspace item mutations', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workspace-ipc-mutations-'))
    temporaryDirectories.push(directory)
    const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
    const harness = createHandlerHarness()
    registerWorkspaceIpc(harness.registrar, {
      dataStore,
      deleteItem: (itemId) => dataStore.transact((data) => deleteWorkspaceItem(data, itemId)),
    })

    const first = (await harness.invoke(WORKSPACE_IPC_CHANNELS.createFolder, 'First')) as {
      folders: Array<{ id: string; name: string }>
    }
    const firstFolderId = first.folders[0]!.id
    const second = (await harness.invoke(WORKSPACE_IPC_CHANNELS.createFolder, 'Second')) as {
      folders: Array<{ id: string; name: string }>
    }
    const secondFolderId = second.folders[1]!.id
    const withBoard = (await harness.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, {
      kind: 'canvas',
      title: 'Board',
      folderId: firstFolderId,
    })) as { workspaceItems: Array<{ id: string }> }
    const boardId = withBoard.workspaceItems[0]!.id

    const renamedFolder = (await harness.invoke(WORKSPACE_IPC_CHANNELS.renameFolder, firstFolderId, 'Renamed')) as {
      folders: Array<{ id: string; name: string }>
    }
    expect(renamedFolder.folders).toContainEqual(expect.objectContaining({ id: firstFolderId, name: 'Renamed' }))
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, boardId)).resolves.toMatchObject({
      activeWorkspaceItem: { id: boardId, kind: 'canvas' },
    })
    await expect(
      harness.invoke(WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, boardId, 'Renamed board'),
    ).resolves.toMatchObject({ workspaceItems: [{ id: boardId, title: 'Renamed board' }] })
    await expect(
      harness.invoke(WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, boardId, secondFolderId),
    ).resolves.toMatchObject({ workspaceItems: [{ id: boardId, folderId: secondFolderId }] })
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.deleteFolder, secondFolderId)).resolves.toMatchObject({
      workspaceItems: [{ id: boardId }],
    })
    const deleted = (await harness.invoke(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, boardId)) as {
      workspaceItems: unknown[]
      settings?: unknown
    }
    expect(deleted.workspaceItems).toEqual([])
    expect(deleted).not.toHaveProperty('settings')

    const beforeStaleSelection = await dataStore.read()
    await expect(
      harness.invoke(WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, 'item-no-longer-exists'),
    ).rejects.toThrow(/workspace item not found/i)
    await expect(dataStore.read()).resolves.toEqual(beforeStaleSelection)

    const invalidCalls: Array<{ channel: string; args: unknown[] }> = [
      { channel: WORKSPACE_IPC_CHANNELS.createFolder, args: [''] },
      { channel: WORKSPACE_IPC_CHANNELS.createFolder, args: ['valid', 'extra'] },
      { channel: WORKSPACE_IPC_CHANNELS.renameFolder, args: ['', 'Name'] },
      { channel: WORKSPACE_IPC_CHANNELS.deleteFolder, args: [null] },
      { channel: WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, args: ['   '] },
      { channel: WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, args: [boardId, 'x'.repeat(121)] },
      { channel: WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, args: [boardId, null] },
      { channel: WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, args: [] },
    ]
    for (const call of invalidCalls) {
      await expect(harness.invoke(call.channel, ...call.args)).rejects.toMatchObject({
        name: 'WorkspaceIpcValidationError',
      })
    }
  })
})
