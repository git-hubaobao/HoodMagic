import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AUDIO_GENERATION_V2_IPC_CHANNELS } from '../shared/ipc/audioGeneration'
import { CANVAS_RUNTIME_VIEWS_IPC_CHANNELS } from '../shared/ipc/canvasRuntimeViews'
import { IMAGE_GENERATION_V2_IPC_CHANNELS } from '../shared/ipc/imageGeneration'
import { TEXT_GENERATION_IPC_CHANNELS } from '../shared/ipc/textGeneration'
import {
  PROVIDER_INSTALLATION_IPC_CHANNELS,
  type RestoreManagedProviderModelRequest,
  type RestoreManagedProviderModelResultPublicDto,
} from '../shared/providerInstallationContracts'

import {
  IMAGE_IPC_CHANNELS,
  MEDIA_IPC_CHANNELS,
  PROMPT_TEMPLATE_IPC_CHANNELS,
  TEXT_LIBRARY_IPC_CHANNELS,
  USAGE_IPC_CHANNELS,
  type VideoToolApi,
  WORKFLOW_IPC_CHANNELS,
} from '../shared/video'

const electron = vi.hoisted(() => {
  const exposed = new Map<string, unknown>()
  return {
    exposed,
    contextBridge: {
      exposeInMainWorld: vi.fn((name: string, value: unknown) => exposed.set(name, value)),
    },
    ipcRenderer: {
      invoke: vi.fn(async (_channel: string, ..._args: unknown[]) => undefined),
      on: vi.fn(),
      removeListener: vi.fn(),
      removeAllListeners: vi.fn(),
    },
  }
})

vi.mock('electron', () => ({
  contextBridge: electron.contextBridge,
  ipcRenderer: electron.ipcRenderer,
  webUtils: { getPathForFile: vi.fn(() => '') },
}))

await import('./index')

type ProviderInstallationPreloadTestApi = VideoToolApi &
  Readonly<{
    restoreManagedProviderModel: (
      request: RestoreManagedProviderModelRequest,
    ) => Promise<RestoreManagedProviderModelResultPublicDto>
  }>

const api = (): ProviderInstallationPreloadTestApi =>
  electron.exposed.get('videoTool') as ProviderInstallationPreloadTestApi

const canvasImage2Sd2FastRequiredMethods = [
  'createWorkspaceItem',
  'getWorkflowForCanvasItem',
  'saveWorkflow',
  'preflightCanvasNodeGeneration',
  'startCanvasNodeGeneration',
  'getImageGenerationNodeView',
  'getVideoGenerationNodeView',
  'listProviderInstallationDefinitions',
  'upsertProviderInstallation',
  'syncProviderModels',
  'listManagedProviderModels',
  'setManagedProviderModelEnabled',
  'listProviderRuntimeCatalog',
  'setDefaultManagedProviderModel',
  'persistImageGenerationInput',
] as const satisfies readonly (keyof VideoToolApi)[]

describe('image preload bridge', () => {
  beforeEach(() => {
    electron.ipcRenderer.invoke.mockClear()
    electron.ipcRenderer.on.mockClear()
    electron.ipcRenderer.removeListener.mockClear()
    electron.ipcRenderer.removeAllListeners.mockClear()
  })

  it('exposes every Canvas Image2 and HoodMagic-SD2 acceptance method on the final videoTool bridge', () => {
    for (const method of canvasImage2Sd2FastRequiredMethods) {
      expect(api()[method]).toBeTypeOf('function')
    }
  })

  it.each([
    ['inspectProviderInstallationRemoval', PROVIDER_INSTALLATION_IPC_CHANNELS.inspectProviderInstallationRemoval, { registryFingerprint: 'a'.repeat(64), providerInstallationId: 'installation_1' }],
    [
      'removeProviderInstallation',
      MEDIA_IPC_CHANNELS.removeProviderInstallation,
      { registryFingerprint: 'a'.repeat(64), providerInstallationId: 'installation_1' },
    ],
    [
      'removeManagedProviderModel',
      MEDIA_IPC_CHANNELS.removeManagedProviderModel,
      { registryFingerprint: 'a'.repeat(64), modelConfigId: 'model-1' },
    ],
    [
      'importTextGenerationInput',
      TEXT_GENERATION_IPC_CHANNELS.importInput,
      {
        kind: 'markdown' as const,
        name: 'brief.md',
        bytes: new TextEncoder().encode('# Brief'),
      },
    ],
    [
      'pinTextArtifact',
      TEXT_GENERATION_IPC_CHANNELS.pinArtifact,
      {
        commandId: 'pin-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: 'run-1',
        artifactId: 'artifact-1',
        expectedSelectionRevision: 7,
      },
    ],
    [
      'resumeTextAutoSelection',
      TEXT_GENERATION_IPC_CHANNELS.resumeAutoSelection,
      {
        commandId: 'resume-command',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: 8,
      },
    ],
  ] as const)('forwards the complete text selection CAS request through %s', async (method, channel, request) => {
    const invokeTextSelection = api()[method] as (value: typeof request) => Promise<unknown>
    await invokeTextSelection(request)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(channel, request)
  })

  it('forwards the explicit restore request through the narrow installation channel', async () => {
    const request = {
      registryFingerprint: 'a'.repeat(64),
      modelConfigId: 'model-1',
    }

    await api().restoreManagedProviderModel(request)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(
      PROVIDER_INSTALLATION_IPC_CHANNELS.restoreManagedProviderModel,
      request,
    )
  })

  it('forwards one atomic managed-model batch unchanged through the established enable channel', async () => {
    const request = {
      registryFingerprint: 'a'.repeat(64),
      modelConfigIds: ['model-1', 'model-2'],
      enabled: false,
    } as const

    await api().setManagedProviderModelEnabled(request)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(
      MEDIA_IPC_CHANNELS.setManagedProviderModelEnabled,
      request,
    )
  })

  it.each([
    ['retryAudioGeneration', AUDIO_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot],
    ['cancelAudioGeneration', AUDIO_GENERATION_V2_IPC_CHANNELS.cancel],
    ['getAudioGenerationNodeView', AUDIO_GENERATION_V2_IPC_CHANNELS.getNodeView],
    ['readAudioGenerationEvents', AUDIO_GENERATION_V2_IPC_CHANNELS.readEvents],
    ['pinAudioArtifact', AUDIO_GENERATION_V2_IPC_CHANNELS.pinArtifact],
    ['resumeAudioAutoSelection', AUDIO_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection],
    ['downloadAudioArtifact', AUDIO_GENERATION_V2_IPC_CHANNELS.downloadArtifact],
    ['revealAudioArtifact', AUDIO_GENERATION_V2_IPC_CHANNELS.revealArtifact],
  ] as const)('forwards %s through the isolated audio V2 channel', async (method, channel) => {
    const request = { commandId: 'audio-command-1' }
    await (api()[method] as (value: typeof request) => Promise<unknown>)(request)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(channel, request)
  })

  it('queries global audio availability without requiring an existing workflow node', async () => {
    await api().getAudioGenerationAvailability()
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(
      AUDIO_GENERATION_V2_IPC_CHANNELS.getAvailability,
    )
  })

  it('forwards one identity-only Canvas runtime-view batch request', async () => {
    const request = {
      workflowId: 'workflow-runtime',
      textNodeIds: ['text-1'],
      imageNodeIds: ['image-1'],
      videoNodeIds: ['video-1'],
    }

    await api().getCanvasRuntimeViews(request)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(
      CANVAS_RUNTIME_VIEWS_IPC_CHANNELS.getViews,
      request,
    )
  })

  it.each([
    ['startImageGeneration', IMAGE_GENERATION_V2_IPC_CHANNELS.start],
    ['retryImageGeneration', IMAGE_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot],
    ['cancelImageGeneration', IMAGE_GENERATION_V2_IPC_CHANNELS.cancel],
    ['getImageGenerationNodeView', IMAGE_GENERATION_V2_IPC_CHANNELS.getNodeView],
    ['pinImageArtifact', IMAGE_GENERATION_V2_IPC_CHANNELS.pinArtifact],
    ['resumeImageAutoSelection', IMAGE_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection],
    ['persistImageGenerationInput', IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput],
  ] as const)('forwards %s through the isolated image V2 channel', async (method, channel) => {
    const request = { commandId: 'command-1' }
    await (api()[method] as (value: typeof request) => Promise<unknown>)(request)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(channel, request)
  })

  it.each([
    ['listProviderRuntimeCatalog', MEDIA_IPC_CHANNELS.listProviderRuntimeCatalog, []],
    ['listProviderInstallationDefinitions', MEDIA_IPC_CHANNELS.listProviderInstallationDefinitions, []],
    ['listProviderInstallations', MEDIA_IPC_CHANNELS.listProviderInstallations, []],
    [
      'upsertProviderInstallation',
      MEDIA_IPC_CHANNELS.upsertProviderInstallation,
      [
        {
          registryFingerprint: 'f',
          providerDefinitionId: 'volcengine',
          displayName: 'Provider',
          enabled: true,
          endpointValues: { region: 'cn-north-1' },
          writeOnlySecretValues: { apiKey: 'secret' },
        },
      ],
    ],
    [
      'setProviderInstallationEnabled',
      MEDIA_IPC_CHANNELS.setProviderInstallationEnabled,
      [
        {
          registryFingerprint: 'f',
          providerInstallationId: 'installation',
          enabled: true,
        },
      ],
    ],
    [
      'testProviderInstallation',
      MEDIA_IPC_CHANNELS.testProviderInstallation,
      [
        {
          registryFingerprint: 'f',
          providerInstallationId: 'installation',
        },
      ],
    ],
    [
      'syncProviderModels',
      MEDIA_IPC_CHANNELS.syncProviderModels,
      [
        {
          providerInstallationId: 'installation',
        },
      ],
    ],
    ['listManagedProviderModels', MEDIA_IPC_CHANNELS.listManagedProviderModels, []],
    [
      'setManagedProviderModelEnabled',
      MEDIA_IPC_CHANNELS.setManagedProviderModelEnabled,
      [
        {
          registryFingerprint: 'f',
          modelConfigId: 'model',
          enabled: true,
        },
      ],
    ],
    [
      'setDefaultManagedProviderModel',
      MEDIA_IPC_CHANNELS.setDefaultManagedProviderModel,
      [
        {
          registryFingerprint: 'f',
          mediaKind: 'image',
          modelConfigId: 'model',
        },
      ],
    ],
    ['pickAndStageImageReferences', IMAGE_IPC_CHANNELS.pickAndStageReferences, []],
    [
      'stageImageReferences',
      IMAGE_IPC_CHANNELS.stageReferences,
      [{ entries: [{ name: 'a.png', declaredMimeType: 'image/png', bytes: new ArrayBuffer(1) }] }],
    ],
    ['stageImageArtifactReference', IMAGE_IPC_CHANNELS.stageArtifactReference, [{ artifactId: 'a' }]],
    ['releaseImageReferences', IMAGE_IPC_CHANNELS.releaseReferences, [{ referenceIds: ['r'] }]],
    [
      'createImageTask',
      IMAGE_IPC_CHANNELS.createTask,
      [
        {
          providerProfileId: 'p',
          modelConfigId: 'm',
          prompt: 'x',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
          origin: { kind: 'chat', workspaceItemId: 'chat' },
        },
      ],
    ],
    ['cancelImageTask', IMAGE_IPC_CHANNELS.cancelTask, ['t']],
    ['deleteImageTask', IMAGE_IPC_CHANNELS.deleteTask, ['t']],
    ['listImageTasks', IMAGE_IPC_CHANNELS.listTasks, []],
    ['listImageArtifacts', IMAGE_IPC_CHANNELS.listArtifacts, [{ taskId: 't' }]],
    ['downloadImageArtifact', IMAGE_IPC_CHANNELS.downloadArtifact, ['a']],
    ['revealImageArtifact', IMAGE_IPC_CHANNELS.revealArtifact, ['a']],
  ] as const)('uses the exact channel and shape for %s', async (method, channel, args) => {
    const fn = api()[method] as (...values: readonly unknown[]) => Promise<unknown>
    await fn(...args)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledOnce()
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(channel, ...args)
  })

  it.each([
    'listProviderCapabilityManifest',
    'createProviderProfile',
    'configureProviderConnectionEndpoint',
    'setProviderConnectionCredentials',
    'createMediaModelFromPreset',
    'createProviderModel',
    'setProviderModelEnabled',
    'setProviderModelDefault',
    'executeProviderConnectionTest',
  ] as const)('does not expose internal V5 provider configuration operation %s', (method) => {
    expect(api()).not.toHaveProperty(method)
  })

  it.each([
    ['listPromptTemplateCategories', PROMPT_TEMPLATE_IPC_CHANNELS.listCategories, []],
    ['upsertPromptTemplateCategory', PROMPT_TEMPLATE_IPC_CHANNELS.upsertCategory, [{ category: { name: 'Images' } }]],
    ['removePromptTemplateCategory', PROMPT_TEMPLATE_IPC_CHANNELS.removeCategory, [{ categoryId: 'category-1' }]],
    ['listPromptTemplates', PROMPT_TEMPLATE_IPC_CHANNELS.listTemplates, [{ mediaKind: 'image' }]],
    [
      'upsertPromptTemplate',
      PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate,
      [
        {
          template: {
            title: 'Template',
            prompt: 'A portrait',
            mediaKind: 'image',
            templateType: 'text_to_image',
            variables: [],
            tags: [],
            isFavorite: false,
            recommendedParams: { size: '1024x1024' },
          },
        },
      ],
    ],
    ['removePromptTemplate', PROMPT_TEMPLATE_IPC_CHANNELS.removeTemplate, [{ templateId: 'template-1' }]],
    ['importPromptTemplateFile', PROMPT_TEMPLATE_IPC_CHANNELS.importFile, []],
    [
      'exportPromptTemplatePack',
      PROMPT_TEMPLATE_IPC_CHANNELS.exportPack,
      [{ templateIds: ['template-1'], name: 'Pack' }],
    ],
  ] as const)('uses the exact template channel and shape for %s', async (method, channel, args) => {
    const fn = api()[method] as (...values: readonly unknown[]) => Promise<unknown>
    await fn(...args)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(channel, ...args)
  })

  it('forwards usage list/export through the two exact narrow channels', async () => {
    await api().listUsageRecords()
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(USAGE_IPC_CHANNELS.listRecords)

    electron.ipcRenderer.invoke.mockClear()
    const filters = { mediaKind: 'video', tokenAccuracy: 'estimated' } as const
    await api().listUsageRecords(filters)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(USAGE_IPC_CHANNELS.listRecords, filters)

    electron.ipcRenderer.invoke.mockClear()
    const request = { kind: 'video', filters } as const
    await api().exportUsageCsv(request)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(USAGE_IPC_CHANNELS.exportCsv, request)
  })

  it('forwards text-library CRUD and export without exposing ipcRenderer', async () => {
    const createRequest = { title: 'Brief', content: 'Body' }
    await api().createTextLibraryItem(createRequest)
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(TEXT_LIBRARY_IPC_CHANNELS.create, createRequest)

    electron.ipcRenderer.invoke.mockClear()
    await api().listTextLibraryItems({ search: 'brief' })
    await api().getTextLibraryItem({ id: 'text-library-1' })
    await api().removeTextLibraryItem({ id: 'text-library-1' })
    await api().exportTextDocument({ name: 'brief', content: 'Body', format: 'markdown' })

    expect(electron.ipcRenderer.invoke.mock.calls.map(([channel]) => channel)).toEqual([
      TEXT_LIBRARY_IPC_CHANNELS.list,
      TEXT_LIBRARY_IPC_CHANNELS.get,
      TEXT_LIBRARY_IPC_CHANNELS.remove,
      TEXT_LIBRARY_IPC_CHANNELS.exportDocument,
    ])
    expect(api()).not.toHaveProperty('ipcRenderer')
  })

  it('allows bytes only on the staging invoke channel', async () => {
    const bytes = new ArrayBuffer(8)
    await api().stageImageReferences({
      entries: [{ name: 'paste.png', declaredMimeType: 'image/png', bytes }],
    })
    await api().listImageArtifacts({})

    for (const call of electron.ipcRenderer.invoke.mock.calls) {
      const serialized = JSON.stringify(call.slice(1), (_key, value) =>
        value instanceof ArrayBuffer ? '__bytes__' : value,
      )
      if (serialized.includes('__bytes__')) expect(call[0]).toBe(IMAGE_IPC_CHANNELS.stageReferences)
    }
  })

  it('forwards the complete revision-safe image selection object once on the existing workflow channel', async () => {
    const request = {
      workflowId: 'workflow-image-1',
      nodeId: 'image-1',
      runId: 'image-run-1',
      expectedRevision: 7,
      outputId: 'image-output-1',
    }

    await api().selectWorkflowRun(request)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(
      WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
      request,
    )
    expect(Object.values(WORKFLOW_IPC_CHANNELS).filter((channel) => channel.includes('select-workflow-run'))).toEqual([
      WORKFLOW_IPC_CHANNELS.selectWorkflowRun,
    ])
    expect(api()).not.toHaveProperty('invoke')
  })

  it('delivers one event to one callback and subscribes only to taskEvent', () => {
    const callback = vi.fn()
    api().onImageTaskEvent(callback)
    const [channel, listener] = electron.ipcRenderer.on.mock.calls.at(0) ?? []
    const event = { type: 'created', task: { id: 'task-1' } }

    expect(listener).toBeTypeOf('function')
    ;(listener as (event: unknown, payload: unknown) => void)({}, event)

    expect(channel).toBe(IMAGE_IPC_CHANNELS.taskEvent)
    expect(callback).toHaveBeenCalledOnce()
    expect(callback).toHaveBeenCalledWith(event)
  })

  it('keeps two callbacks independent', () => {
    const first = vi.fn()
    const second = vi.fn()
    api().onImageTaskEvent(first)
    api().onImageTaskEvent(second)
    const firstListener = electron.ipcRenderer.on.mock.calls.at(0)?.[1]
    const secondListener = electron.ipcRenderer.on.mock.calls.at(1)?.[1]

    expect(firstListener).toBeTypeOf('function')
    expect(secondListener).toBeTypeOf('function')
    ;(firstListener as (event: unknown, payload: unknown) => void)({}, { type: 'updated', task: { id: 'one' } })
    ;(secondListener as (event: unknown, payload: unknown) => void)({}, { type: 'updated', task: { id: 'two' } })

    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()
    expect(first).not.toHaveBeenCalledWith(expect.objectContaining({ task: { id: 'two' } }))
  })

  it('unsubscribes the exact listener idempotently without removeAllListeners', () => {
    const unsubscribe = api().onImageTaskEvent(vi.fn())
    const listener = electron.ipcRenderer.on.mock.calls.at(0)?.[1]

    unsubscribe()
    unsubscribe()

    expect(electron.ipcRenderer.removeListener).toHaveBeenCalledOnce()
    expect(listener).toBeTypeOf('function')
    expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith(IMAGE_IPC_CHANNELS.taskEvent, listener)
    expect(electron.ipcRenderer.removeAllListeners).not.toHaveBeenCalled()
  })

  it('preserves the legacy object-storage exposure without image methods', () => {
    const hoodmagic = electron.exposed.get('hoodmagic') as { objectStorage: Record<string, unknown> }
    expect(Object.keys(hoodmagic.objectStorage).sort()).toEqual([
      'getConfig',
      'saveConfig',
      'testConnection',
      'uploadLocalFile',
    ])
    for (const method of Object.keys(api()).filter((key) => key.toLowerCase().includes('image'))) {
      expect(hoodmagic.objectStorage).not.toHaveProperty(method)
    }
  })

  it('does not expose the retired unified provider enable switch or channel', () => {
    expect(api()).not.toHaveProperty('setMediaProviderEnabled')
    expect(MEDIA_IPC_CHANNELS).not.toHaveProperty('setProviderEnabled')
  })

  it('does not expose stored media credentials to the renderer', () => {
    expect(api()).not.toHaveProperty('getMediaProviderCredential')
    expect(MEDIA_IPC_CHANNELS).not.toHaveProperty('getCredential')
  })

  it.each([
    'listMediaCatalog',
    'createMediaProvider',
    'updateMediaProvider',
    'deleteMediaProvider',
    'createMediaModel',
    'updateMediaModel',
    'setMediaModelEnabled',
    'deleteMediaModel',
    'setMediaProviderCredential',
    'deleteMediaProviderCredential',
    'getMediaProviderCredentialStatus',
    'planMediaConnectionTest',
    'confirmMediaConnectionTest',
    'setDefaultMediaModel',
  ] as const)('does not expose the retired V4 media configuration bridge method %s', (method) => {
    expect(api()).not.toHaveProperty(method)
  })
})
