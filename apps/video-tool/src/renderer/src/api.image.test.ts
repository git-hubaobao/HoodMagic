import { describe, expect, expectTypeOf, it, vi } from 'vitest'

import type { VideoToolApi } from '../../shared/video'
import { hasVideoToolBridge } from './api'

const imageMethods = [
  'pickAndStageImageReferences',
  'stageImageReferences',
  'stageImageArtifactReference',
  'stageLocalAssetReference',
  'releaseImageReferences',
  'createImageTask',
  'cancelImageTask',
  'deleteImageTask',
  'listImageTasks',
  'listImageArtifacts',
  'downloadImageArtifact',
  'revealImageArtifact',
  'onImageTaskEvent',
] as const

const promptTemplateMethods = [
  'listPromptTemplateCategories',
  'upsertPromptTemplateCategory',
  'removePromptTemplateCategory',
  'listPromptTemplates',
  'upsertPromptTemplate',
  'removePromptTemplate',
  'importPromptTemplateFile',
  'exportPromptTemplatePack',
] as const

const usageMethods = ['listUsageRecords', 'exportUsageCsv'] as const
const textGenerationMethods = [
  'startTextGeneration',
  'importTextGenerationInput',
  'retryTextGeneration',
  'cancelTextGeneration',
  'getTextGenerationNodeView',
  'readTextGenerationEvents',
  'pinTextArtifact',
  'resumeTextAutoSelection',
] as const
const imageGenerationMethods = [
  'startImageGeneration',
  'retryImageGeneration',
  'cancelImageGeneration',
  'getImageGenerationNodeView',
  'pinImageArtifact',
  'resumeImageAutoSelection',
  'persistImageGenerationInput',
] as const
const audioGenerationMethods = [
  'getAudioGenerationAvailability',
  'retryAudioGeneration',
  'cancelAudioGeneration',
  'getAudioGenerationNodeView',
  'readAudioGenerationEvents',
  'pinAudioArtifact',
  'resumeAudioAutoSelection',
  'downloadAudioArtifact',
  'revealAudioArtifact',
] as const

const providerRuntimeMethods = ['listProviderRuntimeCatalog'] as const

const providerSettingsFacadeMethods = [
  'listProviderInstallationDefinitions',
  'listProviderInstallations',
  'upsertProviderInstallation',
  'setProviderInstallationEnabled',
  'testProviderInstallation',
  'syncProviderModels',
  'listManagedProviderModels',
  'setManagedProviderModelEnabled',
  'setDefaultManagedProviderModel',
] as const

const internalProviderConfigurationMethods = [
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
  'listProviderCapabilityManifest',
  'createProviderProfile',
  'configureProviderConnectionEndpoint',
  'setProviderConnectionCredentials',
  'createMediaModelFromPreset',
  'createProviderModel',
  'setProviderModelEnabled',
  'setProviderModelDefault',
  'executeProviderConnectionTest',
] as const

const existingRequiredMethods = [
  'getSettings',
  'saveSettings',
  'getSessionState',
  'createConversation',
  'setActiveConversation',
  'setActiveProject',
  'createProject',
  'deleteProject',
  'deleteConversation',
  'moveConversation',
  'createVideoTask',
  'createAsset',
  'uploadLocalAssetFile',
  'getObjectStorageConfig',
  'saveObjectStorageConfig',
  'testObjectStorageUploadFile',
  'listAssetGroups',
  'listAssets',
  'listVideoTasks',
  'onVideoTaskEvent',
  'getPrimaryWorkflow',
  'saveWorkflow',
  'runWorkflowNode',
  'retryWorkflowRun',
  'listWorkflowRuns',
  'selectWorkflowRun',
  'cancelWorkflowRun',
  'onWorkflowEvent',
  'getDiagnosticSnapshot',
  'exportDiagnosticBundle',
  'reportRendererCrash',
] as const

const completeBridge = (): VideoToolApi =>
  Object.fromEntries(
    [
      ...existingRequiredMethods,
      ...imageMethods,
      ...promptTemplateMethods,
      ...usageMethods,
      ...providerRuntimeMethods,
      ...providerSettingsFacadeMethods,
      ...textGenerationMethods,
      ...audioGenerationMethods,
      ...imageGenerationMethods,
    ].map((method) => [method, vi.fn()]),
  ) as unknown as VideoToolApi

describe('hasVideoToolBridge image contract', () => {
  it('accepts a complete existing and image bridge', () => {
    expect(hasVideoToolBridge(completeBridge())).toBe(true)
  })

  it.each(imageMethods)('rejects the bridge when %s is missing', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(imageGenerationMethods)('requires the image V2 bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(audioGenerationMethods)('requires the audio V2 bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(textGenerationMethods)('requires the text V2 bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(imageMethods)('rejects the bridge when %s is not a function', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    bridge[method] = true
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(promptTemplateMethods)('requires the prompt-template bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(usageMethods)('requires the usage bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(usageMethods)('rejects a non-function usage bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    bridge[method] = true
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(providerRuntimeMethods)('requires the provider runtime bridge method %s', (method) => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge[method]
    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
  })

  it.each(providerSettingsFacadeMethods)(
    'keeps the core Chat and Canvas bridge available when provider settings method %s is missing',
    (method) => {
      const bridge = completeBridge() as unknown as Record<string, unknown>
      delete bridge[method]
      expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(true)
    },
  )

  it.each(providerSettingsFacadeMethods)(
    'keeps the core Chat and Canvas bridge available when provider settings method %s is not a function',
    (method) => {
      const bridge = completeBridge() as unknown as Record<string, unknown>
      bridge[method] = true
      expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(true)
    },
  )

  it.each(internalProviderConfigurationMethods)(
    'does not expose internal provider configuration method %s',
    (method) => {
      const bridge = completeBridge() as unknown as Record<string, unknown>
      expect(bridge).not.toHaveProperty(method)
      expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(true)
    },
  )

  it('does not permit raw V5 provider configuration methods in VideoToolApi', () => {
    expectTypeOf<
      Extract<(typeof internalProviderConfigurationMethods)[number], keyof VideoToolApi>
    >().toEqualTypeOf<never>()
  })

  it.each(['getSettings', 'createVideoTask', 'saveWorkflow', 'onWorkflowEvent'] as const)(
    'continues to require the existing %s method',
    (method) => {
      const bridge = completeBridge() as unknown as Record<string, unknown>
      delete bridge[method]
      expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
    },
  )

  it('keeps revision-safe workflow selection mandatory alongside every Foundation image method', () => {
    const bridge = completeBridge() as unknown as Record<string, unknown>
    delete bridge.selectWorkflowRun

    expect(hasVideoToolBridge(bridge as unknown as VideoToolApi)).toBe(false)
    for (const method of imageMethods) {
      expect(typeof completeBridge()[method]).toBe('function')
    }
  })
})
