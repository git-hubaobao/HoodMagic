import sharp from 'sharp'
import type { ChatVideoDraft } from '@hoodmagic/storage'
import { ImageReferenceStagingService } from './images/imageReferenceStagingService'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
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
  test('retains verified draft image references past expiry and restart, and releases after replacement or chat deletion', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp', 'chat-draft-reference-tests')
    await mkdir(root, { recursive:true })
    const directory = await mkdtemp(join(root,'retention-'))
    temporaryDirectories.push(directory)
    const filename = join(directory,'data.json')
    const dataStore = new VideoToolDataStore(filename)
    let now = Date.parse('2026-09-22T00:00:00.000Z')
    const createStaging = (store:VideoToolDataStore) => new ImageReferenceStagingService({directory:join(directory,'references'),now:()=>now,readDraftReferenceIds:async()=> (await store.read()).workspaceItems.flatMap(item=>item.kind==='chat'?(item.videoDraft?.composer?.image.references??[]).filter(ref=>ref.retention==='chat_draft').map(ref=>ref.referenceId):[])})
    let staging = createStaging(dataStore)
    const handlers = createHandlerHarness()
    registerWorkspaceIpc(handlers.registrar,{dataStore,draftReferences:staging,deleteItem:itemId=>dataStore.transact(data=>deleteWorkspaceItem(data,itemId))})
    await handlers.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem,{kind:'chat',title:'Retained'})
    const id = (await dataStore.read()).workspaceItems[0]!.id
    const bytes = await sharp({create:{width:4,height:4,channels:3,background:'#123456'}}).png().toBuffer()
    const reference = await staging.stageBytes({name:'Reference',mimeType:'image/png',bytes})
    const draft:ChatVideoDraft = {videoGenerationMode:'text_only',modelConfigId:'video',resolution:'720p',ratio:'16:9',duration:5,generateAudio:false,useWebSearch:false,returnLastFrame:false,watermark:false,seed:'',composer:{videoPrompt:'Video',videoReferences:[],imagePrompt:'Image',image:{modelConfigId:'image',providerProfileId:'profile',size:'1024x1024',aspectRatio:'1:1',resolutionTier:'2k',explicitPixels:false,quality:'auto',outputFormat:'png',count:1,references:[reference]}}}
    const saved = await handlers.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft,id,draft) as ChatVideoDraft
    expect(saved.composer?.image.references[0]).toMatchObject({retention:'chat_draft',expiresAt:reference.expiresAt})
    now += 7 * 24 * 60 * 60 * 1000
    const restarted = new VideoToolDataStore(filename)
    staging = createStaging(restarted)
    await staging.recover()
    const restored = await projectVideoToolSessionState(await restarted.read(), staging)
    const restoredChat = restored.workspaceItems.find((item) => item.kind === 'chat')
    expect(restoredChat?.kind === 'chat' && restoredChat.videoDraft?.composer?.image.references[0]?.previewUrl)
      .toBe(`hoodmagic-image://staged-reference/${reference.referenceId}`)
    expect(await readFile(filename, 'utf8')).not.toContain('previewUrl')
    expect((await restarted.read()).workspaceItems[0]).toMatchObject({videoDraft:{composer:{image:{references:[{referenceId:reference.referenceId,retention:'chat_draft'}]}}}})
    expect(await staging.acquire([reference.referenceId],'retained-task')).toHaveLength(1)
    await staging.releaseTask('retained-task')
    expect(await staging.acquire([reference.referenceId],'second-task')).toHaveLength(1)
    await staging.releaseTask('second-task')
    const restoredHandlers = createHandlerHarness()
    registerWorkspaceIpc(restoredHandlers.registrar,{dataStore:restarted,draftReferences:staging,deleteItem:itemId=>restarted.transact(data=>deleteWorkspaceItem(data,itemId))})
    await restoredHandlers.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft,id,{...saved,composer:{...saved.composer!,image:{...saved.composer!.image,references:[]}}})
    await expect(staging.acquire([reference.referenceId],'removed')).rejects.toMatchObject({code:'image_reference_unknown'})
    const second = await staging.stageBytes({name:'Second',mimeType:'image/png',bytes})
    await restoredHandlers.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft,id,{...saved,composer:{...saved.composer!,image:{...saved.composer!.image,references:[second]}}})
    await restoredHandlers.invoke(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem,id)
    await expect(staging.acquire([second.referenceId],'deleted')).rejects.toMatchObject({code:'image_reference_unknown'})
    const forged = await staging.projectChatDraftReferences([{...reference,referenceId:'unmanaged',retention:'chat_draft'}])
    expect(forged[0]?.retention).toBeUndefined()
  })

  test('persists independent chat modes across a store restart without changing selection or other workspace fields', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp', 'workspace-mode-tests')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'modes-'))
    temporaryDirectories.push(directory)
    const filename = join(directory, 'data.json')
    const dataStore = new VideoToolDataStore(filename)
    const harness = createHandlerHarness()
    registerWorkspaceIpc(harness.registrar, {
      dataStore,
      deleteItem: (itemId) => dataStore.transact((data) => deleteWorkspaceItem(data, itemId)),
    })
    for (const [kind, title] of [
      ['chat', 'A'],
      ['chat', 'B'],
      ['canvas', 'Canvas'],
    ] as const) {
      await harness.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, { kind, title })
    }
    const before = await dataStore.read()
    const [a, b, canvas] = before.workspaceItems
    await Promise.all([
      harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, a!.id, 'image'),
      harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, b!.id, 'video'),
      harness.invoke(WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, a!.id, 'A renamed'),
    ])
    const restarted = await new VideoToolDataStore(filename).read()
    expect(restarted.workspaceItems).toEqual([
      { ...a, title: 'A renamed', updatedAt: expect.any(String), generationMode: 'image' },
      { ...b, generationMode: 'video' },
      canvas,
    ])
    expect(restarted.activeWorkspaceItem).toEqual(before.activeWorkspaceItem)
    expect(restarted.tasks).toEqual(before.tasks)
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, canvas!.id, 'image')).rejects.toThrow(
      'Chat workspace',
    )
    // Audio is now a real independent Chat surface, not an unsupported mode.
    await harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, a!.id, 'audio')
    const withAudio = await new VideoToolDataStore(filename).read()
    expect(withAudio).toEqual({ ...restarted, workspaceItems: restarted.workspaceItems.map((item) => item.id === a!.id ? { ...item, generationMode: 'audio' } : item) })
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, canvas!.id, 'audio')).rejects.toThrow('Chat workspace')
    // Old profiles can still contain `text`; loading one must not rewrite it.
    await dataStore.transact(data => ({ ...data, workspaceItems: data.workspaceItems.map(item =>
      item.kind === 'chat' && item.id === b!.id ? { ...item, generationMode: 'text' } : item) }))
    const legacy = await new VideoToolDataStore(filename).read()
    expect(legacy.workspaceItems.find(item => item.id === b!.id)).toMatchObject({ generationMode: 'text' })
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, a!.id, 'text')).rejects.toThrow('mode must be image, video or audio')
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, a!.id, 'unsupported')).rejects.toMatchObject({
      name: 'WorkspaceIpcValidationError',
    })
    expect(await new VideoToolDataStore(filename).read()).toEqual(legacy)
  })

  test('round trips isolated video drafts with 4k, explicit frame modes and automatic duration', async () => {
    const root = join(process.cwd(), '..', '..', 'tmp', 'workspace-video-drafts')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'drafts-'))
    temporaryDirectories.push(directory)
    const filename = join(directory, 'data.json')
    const dataStore = new VideoToolDataStore(filename)
    const harness = createHandlerHarness()
    registerWorkspaceIpc(harness.registrar, {
      dataStore,
      deleteItem: (itemId) => dataStore.transact((data) => deleteWorkspaceItem(data, itemId)),
    })
    await harness.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, { kind: 'chat', title: 'A' })
    await harness.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, { kind: 'chat', title: 'B' })
    const [a, b] = (await dataStore.read()).workspaceItems
    const draft = {
      composer: { videoPrompt:'Video A prompt',videoReferences:[{assetId:'first-asset',role:'first_frame'}],imagePrompt:'Image A prompt',image:{modelConfigId:'image-config',providerProfileId:'image-provider',size:'1024x1024',aspectRatio:'1:1',resolutionTier:'2k',explicitPixels:false,quality:'high',outputFormat:'png',count:2,references:[{source:'staged_file',referenceId:'managed-reference',name:'Reference',mimeType:'image/png',size:64,width:32,height:32,expiresAt:'2099-01-01T00:00:00.000Z'}]}},
      videoGenerationMode: 'first_last_frame',
      modelConfigId: 'synthetic-sd2',
      resolution: '4k',
      ratio: '9:16',
      duration: -1,
      generateAudio: true,
      useWebSearch: true,
      returnLastFrame: true,
      watermark: true,
      seed: '',
    }
    await harness.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft, a!.id, draft)
    await harness.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft, b!.id, {
      ...draft,
      duration: 11,
      resolution: '720p',
    })
    const restarted = await new VideoToolDataStore(filename).read()
    expect(restarted.workspaceItems[0]).toMatchObject({ id: a!.id, videoDraft: draft })
    expect(restarted.workspaceItems[1]).toMatchObject({
      id: b!.id,
      videoDraft: { ...draft, duration: 11, resolution: '720p' },
    })
    await expect(
      harness.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft, a!.id, { ...draft, duration: 0 }),
    ).rejects.toMatchObject({ name: 'WorkspaceIpcValidationError' })
    expect(await new VideoToolDataStore(filename).read()).toEqual(restarted)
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
    const withChat = (await harness.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, {
      kind: 'chat',
      title: 'Chat',
      folderId: firstFolderId,
    })) as { workspaceItems: Array<{ id: string }> }
    const chatId = withChat.workspaceItems[0]!.id

    const renamedFolder = (await harness.invoke(WORKSPACE_IPC_CHANNELS.renameFolder, firstFolderId, 'Renamed')) as {
      folders: Array<{ id: string; name: string }>
    }
    expect(renamedFolder.folders).toContainEqual(expect.objectContaining({ id: firstFolderId, name: 'Renamed' }))
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, chatId)).resolves.toMatchObject({
      activeWorkspaceItem: { id: chatId, kind: 'chat' },
    })
    await expect(
      harness.invoke(WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, chatId, 'Renamed chat'),
    ).resolves.toMatchObject({ workspaceItems: [{ id: chatId, title: 'Renamed chat' }] })
    await expect(
      harness.invoke(WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, chatId, secondFolderId),
    ).resolves.toMatchObject({ workspaceItems: [{ id: chatId, folderId: secondFolderId }] })
    await expect(harness.invoke(WORKSPACE_IPC_CHANNELS.deleteFolder, secondFolderId)).resolves.toMatchObject({
      workspaceItems: [{ id: chatId }],
    })
    const deleted = (await harness.invoke(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, chatId)) as {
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
      { channel: WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, args: [chatId, 'x'.repeat(121)] },
      { channel: WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, args: [chatId, null] },
      { channel: WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, args: [] },
    ]
    for (const call of invalidCalls) {
      await expect(harness.invoke(call.channel, ...call.args)).rejects.toMatchObject({
        name: 'WorkspaceIpcValidationError',
      })
    }
  })
})
