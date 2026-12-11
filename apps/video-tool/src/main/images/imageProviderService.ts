import { createHash } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import {
  sanitizeImageAdvancedOptions,
  type CreateImageTaskRequest,
  createImageTask,
  type MediaProviderProfile,
  type ResolvedImageProviderRequest,
  validateImage2ProviderSize,
} from '@hoodmagic/image-core'
import {
  generateImageEditWithImage2,
  generateImageWithImage2,
  type Image2GenerateResult,
} from '@hoodmagic/provider-adapters'

import {
  adaptUnifiedProviderAndModel,
  createConnectionTestPlan,
  resolveProviderAndModel,
  stableConfigurationFingerprint,
} from './imageProviderService.configuration'
import { fail } from './imageProviderService.errors'
import { executePreparedImageRequest } from './imageProviderService.transport'
import type {
  ImageConnectionTestExecutionSnapshot,
  ImageConnectionTestPlan,
  ImageProviderExecutionOptions,
  ImageProviderGateway,
  ImageProviderPreparationContext,
  ImageProviderServiceDependencies,
  RuntimeMediaImageModelConfig,
  PreparedImageProviderRequest,
} from './imageProviderService.types'
import {
  assertExactResolvedMatching,
  resolveValidatedReferences,
  validateRequest,
} from './imageProviderService.validation'

export { ImageProviderServiceError } from './imageProviderService.errors'
export { createBoundedProviderFetch } from './imageProviderService.transport'
export type {
  ImageConnectionTestExecutionSnapshot,
  ImageConnectionTestPlan,
  ImageCredentialReader,
  ImageProviderExecutionOptions,
  ImageProviderGateway,
  ImageProviderPreparationContext,
  PreparedImageProviderRequest,
} from './imageProviderService.types'

export class ImageProviderService {
  private readonly dependencies: ImageProviderServiceDependencies

  constructor(dependencies: ImageProviderServiceDependencies) {
    this.dependencies = dependencies
  }

  async prepare(
    request: CreateImageTaskRequest,
    context: ImageProviderPreparationContext,
  ): Promise<PreparedImageProviderRequest> {
    const { profile, model, baseUrl, sizing } = await resolveProviderAndModel(
      this.dependencies,
      request.providerProfileId,
      request.modelConfigId,
    )
    if (profile.adapterKind.startsWith('moyu-')) return fail('image_adapter_unsupported', '该服务已停用，请重新选择模型。')
    validateRequest(request, model, profile.adapterKind, sizing, context.resolvedReferences[0])
    assertExactResolvedMatching(request, context)

    const { resolvedReferences, resolvedMask } = await resolveValidatedReferences(
      request,
      context,
      this.dependencies.readReferenceFile ?? readFile,
    )
    // Optional API size does not mean preserve-source. Freeze validated source pixels explicitly.
    const source = resolvedReferences[0]
    const preservedSize =
      resolvedMask && profile.adapterKind !== 'bailian-images' && request.editSizeOverride === undefined && source ? `${source.width}x${source.height}` : undefined
    const arbitrarySourceSize =
      profile.adapterKind === 'openai-images-compatible' &&
      sizing?.sourceSizeContract === 'gpt-image-2-arbitrary-v1' &&
      preservedSize !== undefined &&
      validateImage2ProviderSize(preservedSize).ok
    if (preservedSize && !model.supportedSizes.includes(preservedSize) && !arbitrarySourceSize) {
      fail('image_size_unsupported', 'The original image size is not supported; choose an edit size.')
    }
    const editSizeOverride = request.editSizeOverride ?? preservedSize ?? (resolvedMask && profile.adapterKind === 'bailian-images' ? request.size : undefined)
    const normalizedEditMode = resolvedMask ? ('masked_edit' as const) : request.editMode
    const needsRemoteScope = profile.adapterKind === 'kling-images' || (profile.adapterKind === 'bailian-images' && ['wanx-x-painting','wanx-sketch-to-image-lite'].includes(model.upstreamModel))
    const scopedKey = needsRemoteScope ? await this.dependencies.credentialStore.get(profile.credentialId) : undefined
    if (needsRemoteScope && !scopedKey) return fail('image_credential_missing', 'Image provider credential is missing.')
    const credentialScope = scopedKey ? createHash('sha256').update(JSON.stringify([profile.adapterKind, baseUrl, profile.id, profile.credentialId, scopedKey])).digest('hex') : undefined
    const resolvedRequest: ResolvedImageProviderRequest = {
      ...(request.advancedOptions ? { advancedOptions: sanitizeImageAdvancedOptions(request.advancedOptions) } : {}),
      ...(request.parameterSelection ? { parameterSelection: { ...request.parameterSelection } } : {}),
      providerProfileId: profile.id,
      modelConfigId: model.id,
      prompt: request.prompt,
      size: request.size,
      quality: request.quality,
      outputFormat: request.outputFormat,
      count: request.count,
      origin:
        request.origin.kind === 'chat'
          ? { kind: 'chat', workspaceItemId: request.origin.workspaceItemId }
          : {
              kind: 'workflow',
              workflowId: request.origin.workflowId,
              nodeId: request.origin.nodeId,
              runId: request.origin.runId,
            },
      upstreamModel: model.upstreamModel,
      configurationFingerprint: stableConfigurationFingerprint(profile, model, baseUrl, credentialScope),
      ...(normalizedEditMode !== undefined ? { editMode: normalizedEditMode } : {}),
      ...(editSizeOverride !== undefined ? { editSizeOverride } : {}),
      ...(resolvedReferences.length > 0 ? { referenceImages: resolvedReferences } : {}),
      ...(resolvedMask ? { mask: resolvedMask } : {}),
    }

    return {
      task: createImageTask(resolvedRequest, { taskId: context.taskId }),
      resolvedRequest,
      execution: {
        adapterId:
          profile.adapterKind === 'kling-images'
            ? model.upstreamModel === 'image-expand' ? 'kling.image-expand' : model.upstreamModel === 'subject-completion' ? 'kling.subject-completion' : 'kling.images'
            : profile.adapterKind === 'bailian-images'
            ? 'bailian.images'
            : profile.adapterKind === 'minimax-images'
            ? 'minimax.images'
            : profile.adapterKind === 'volcengine-ark-images'
              ? 'volcengine.ark-images'
              : profile.adapterKind === 'google-gemini-interactions'
                ? 'google.gemini-interactions'
                : profile.adapterKind === 'google-gemini-images'
                  ? 'google.gemini-images'
                  : 'openai.images',
        baseUrl,
        credentialId: profile.credentialId,
        ...(credentialScope ? { credentialScope } : {}),
        timeoutMs: profile.timeoutMs,
        sendOutputFormat: profile.sendOutputFormat,
        sendResponseFormat: profile.sendResponseFormat,
        ...(profile.responseFormat !== undefined ? { responseFormat: profile.responseFormat } : {}),
      },
    }
  }

  async execute(
    prepared: PreparedImageProviderRequest,
    options: ImageProviderExecutionOptions = {},
  ): Promise<Image2GenerateResult> {
    let apiKey: string | undefined
    try {
      apiKey = await this.dependencies.credentialStore.get(prepared.execution.credentialId)
    } catch {
      return fail('image_credential_unavailable', 'Image provider credential is unavailable.')
    }
    if (!apiKey) {
      return fail('image_credential_missing', 'Image provider credential is missing.')
    }

    if (prepared.execution.credentialScope) {
      const kind = prepared.execution.adapterId.startsWith('kling.') ? 'kling-images' : 'bailian-images'
      const current = createHash('sha256').update(JSON.stringify([kind, prepared.execution.baseUrl, prepared.resolvedRequest.providerProfileId, prepared.execution.credentialId, apiKey])).digest('hex')
      if (current !== prepared.execution.credentialScope) return fail('image_task_configuration_changed', 'The image task account changed; it cannot be queried with a different credential.')
    }
    return this.executeWithCredential(prepared, apiKey, options)
  }

  private executeWithCredential(
    prepared: PreparedImageProviderRequest,
    apiKey: string,
    options: ImageProviderExecutionOptions,
  ): Promise<Image2GenerateResult> {
    return executePreparedImageRequest(
      this.dependencies.gateway,
      prepared,
      apiKey,
      options,
      this.dependencies.providerFetch,
      this.dependencies.maxProviderResponseBytes,
      this.dependencies.unifiedRequestExecutionTimeoutMs,
      this.dependencies.uploadReferenceImages,
      this.dependencies.resolveElementReceipts,
      this.dependencies.resolveVideoInput,
    )
  }

  async planConnectionTest(profileId: string, modelId: string): Promise<ImageConnectionTestPlan> {
    const { model } = await resolveProviderAndModel(this.dependencies, profileId, modelId)
    return createConnectionTestPlan(profileId, modelId, model)
  }

  createConnectionTestExecutionSnapshot(
    provider: MediaProviderProfile,
    mediaModel: RuntimeMediaImageModelConfig,
    apiKey: string,
  ): ImageConnectionTestExecutionSnapshot {
    if (!apiKey.trim()) {
      return fail('image_credential_missing', 'Image provider credential is missing.')
    }
    const { profile, model, baseUrl } = adaptUnifiedProviderAndModel(
      { provider: structuredClone(provider), model: structuredClone(mediaModel) },
      provider.id,
      mediaModel.id,
    )
    const plan = createConnectionTestPlan(profile.id, model.id, model)
    const resolvedRequest: ResolvedImageProviderRequest = {
      providerProfileId: profile.id,
      modelConfigId: model.id,
      prompt: plan.prompt,
      size: plan.size,
      quality: plan.quality,
      outputFormat: plan.outputFormat,
      count: 1,
      origin: { kind: 'chat', workspaceItemId: '__image_connection_test__' },
      upstreamModel: model.upstreamModel,
      configurationFingerprint: stableConfigurationFingerprint(profile, model, baseUrl),
    }
    const prepared: PreparedImageProviderRequest = {
      task: createImageTask(resolvedRequest, {
        taskId: (this.dependencies.createTaskId ?? randomUUID)(),
      }),
      resolvedRequest,
      execution: {
        adapterId:
          profile.adapterKind === 'kling-images'
            ? model.upstreamModel === 'image-expand' ? 'kling.image-expand' : model.upstreamModel === 'subject-completion' ? 'kling.subject-completion' : 'kling.images'
            : profile.adapterKind === 'bailian-images'
            ? 'bailian.images'
            : profile.adapterKind === 'minimax-images'
            ? 'minimax.images'
            : profile.adapterKind === 'volcengine-ark-images'
              ? 'volcengine.ark-images'
              : profile.adapterKind === 'google-gemini-interactions'
                ? 'google.gemini-interactions'
                : profile.adapterKind === 'google-gemini-images'
                  ? 'google.gemini-images'
                  : 'openai.images',
        baseUrl,
        credentialId: profile.credentialId,
        timeoutMs: profile.timeoutMs,
        sendOutputFormat: profile.sendOutputFormat,
        sendResponseFormat: profile.sendResponseFormat,
        ...(profile.responseFormat !== undefined ? { responseFormat: profile.responseFormat } : {}),
      },
    }
    return { plan, prepared, apiKey }
  }

  async executeConnectionTest(
    snapshot: ImageConnectionTestExecutionSnapshot,
    options: ImageProviderExecutionOptions & { confirmed: boolean },
  ): Promise<Image2GenerateResult> {
    if (options.confirmed !== true) {
      return fail(
        'connection_test_confirmation_required',
        'Connection test requires explicit confirmation because it is billable.',
      )
    }

    const { confirmed: _confirmed, ...executionOptions } = options
    return this.executeWithCredential(snapshot.prepared, snapshot.apiKey, executionOptions)
  }
}

export const defaultImageProviderGateway: ImageProviderGateway = {
  generate: generateImageWithImage2,
  edit: generateImageEditWithImage2,
}
