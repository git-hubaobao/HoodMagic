import sharp from 'sharp'
import { prepareBailianLegacyReferences } from './BailianLegacyImageInput'
import { compileImageAdvancedOptions } from './imageAdvancedOptions'
import { geminiImageModelContract, geminiNativeImageSize } from '@hoodmagic/image-core'
import type { ResolvedImageReferenceInput } from '@hoodmagic/image-core'
import type {
  Image2EditImage,
  Image2EditRequest,
  Image2Fetch,
  Image2GenerateRequest,
  Image2GenerateResult,
  Image2RequestOptions,
} from '@hoodmagic/provider-adapters'
import {
  generateBailianImage,
  generateBailianLegacyImage,
  getBailianLegacyImageEndpoint,
  isBailianLegacyImageModel,
  generateKlingImage,
  generateKlingImageService,
  generateGeminiImage,
  generateGeminiInteractionsImage,
  generateMiniMaxImage as generateMiniMaxImageWithProviderAdapter,
  generateVolcengineArkImage as generateVolcengineArkImageWithProviderAdapter,
} from '@hoodmagic/provider-adapters'

import { fail, ImageProviderServiceError, sanitizeGatewayError } from './imageProviderService.errors'
import { compileImageGenerationIntent } from './imageGenerationIntent'
import { compileThirdPartyImage2Prompt } from './thirdPartyImage2PromptPolicy'
import type {
  ImageProviderExecutionOptions,
  ImageProviderGateway,
  PreparedImageProviderRequest,
} from './imageProviderService.types'

const DEFAULT_MAX_PROVIDER_RESPONSE_BYTES = 70 * 1024 * 1024

const resolveExecutionTimeoutMs = (preparedTimeoutMs: number, override: number | undefined): number => {
  if (override === undefined) return preparedTimeoutMs
  if (!Number.isSafeInteger(override) || override < 1 || override > preparedTimeoutMs) {
    fail('image_provider_timeout_invalid', 'Image provider timeout is invalid.')
  }
  return override
}

const triggerBestEffortCancel = (cancel: () => unknown | Promise<unknown>): void => {
  try {
    void Promise.resolve(cancel()).catch(() => undefined)
  } catch {
    // Cancellation is observational cleanup and cannot replace the bounded response error.
  }
}

export const createBoundedProviderFetch = (
  fetchImpl: Image2Fetch,
  maxBytes = DEFAULT_MAX_PROVIDER_RESPONSE_BYTES,
  preserveStreaming = false,
): Image2Fetch => {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    fail('image_provider_response_limit_invalid', 'Image provider response limit is invalid.')
  }

  return async (input, init) => {
    const response = await fetchImpl(input, init)
    const contentLengthValue = response.headers.get('content-length')
    if (contentLengthValue !== null) {
      const contentLength = Number(contentLengthValue)
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        const responseBody = response.body
        if (responseBody) {
          triggerBestEffortCancel(() => responseBody.cancel())
        }
        return fail('image_provider_response_too_large', 'Image provider response exceeds the allowed size.')
      }
    }
    if (!response.body) return response

    if (preserveStreaming && response.redirected) {
      triggerBestEffortCancel(() => response.body!.cancel())
      return fail('image_provider_response_redirected', 'Streaming image redirects are not permitted.')
    }
    const reader = response.body.getReader()
    if (preserveStreaming && response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() === 'text/event-stream') {
      let received = 0
      let closed = false
      const release = () => { if (!closed) { closed = true; try { reader.releaseLock() } catch { /* best-effort */ } } }
      return new Response(new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const chunk = await reader.read()
            if (chunk.done) { release(); controller.close(); return }
            received += chunk.value.byteLength
            if (received > maxBytes) {
              triggerBestEffortCancel(() => reader.cancel())
              fail('image_provider_response_too_large', 'Image provider response exceeds the allowed size.')
            }
            controller.enqueue(chunk.value)
          } catch (error) {
            triggerBestEffortCancel(() => reader.cancel())
            release()
            controller.error(error instanceof ImageProviderServiceError ? error : new ImageProviderServiceError({ code: 'image_provider_response_read_failed', message: 'Image provider response could not be read.' }))
          }
        },
        cancel(reason) { triggerBestEffortCancel(() => reader.cancel(reason)); release() },
      }), { status: response.status, statusText: response.statusText, headers: response.headers })
    }
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    try {
      while (true) {
        const result = await reader.read()
        if (result.done) break
        totalBytes += result.value.byteLength
        if (totalBytes > maxBytes) {
          triggerBestEffortCancel(() => reader.cancel())
          return fail('image_provider_response_too_large', 'Image provider response exceeds the allowed size.')
        }
        chunks.push(result.value)
      }
    } catch (error) {
      if (error instanceof ImageProviderServiceError) throw error
      triggerBestEffortCancel(() => reader.cancel())
      return fail('image_provider_response_read_failed', 'Image provider response could not be read.')
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // Releasing a failed stream is best-effort and must not replace the stable response error.
      }
    }

    const body = totalBytes === 0 ? null : new Uint8Array(totalBytes)
    if (body) {
      let offset = 0
      for (const chunk of chunks) {
        body.set(chunk, offset)
        offset += chunk.byteLength
      }
    }

    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
}

const toEditImage = (reference: ResolvedImageReferenceInput, kind: 'reference' | 'mask'): Image2EditImage => ({
  name: reference.name,
  mimeType: reference.mimeType,
  buffer:
    reference.bytes instanceof Uint8Array || reference.bytes instanceof ArrayBuffer
      ? reference.bytes
      : fail(
          kind === 'mask' ? 'image_mask_content_invalid' : 'image_reference_content_invalid',
          kind === 'mask' ? 'Resolved image mask content is invalid.' : 'Resolved image reference content is invalid.',
        ),
})

export const executePreparedImageRequest = async (
  gateway: ImageProviderGateway,
  prepared: PreparedImageProviderRequest,
  apiKey: string,
  options: ImageProviderExecutionOptions,
  providerFetch?: Image2Fetch,
  maxProviderResponseBytes?: number,
  executionTimeoutOverrideMs?: number,
  uploadReferenceImages?: (
    references: readonly ResolvedImageReferenceInput[],
    signal?: AbortSignal,
  ) => Promise<readonly string[]>,
  resolveElementReceipts?: import('./imageProviderService.types').ImageElementResolver,
  resolveVideoInput?: import('./imageProviderService.types').ImageVideoInputResolver,
): Promise<Image2GenerateResult> => {
  const request = prepared.resolvedRequest
  const intent = compileImageGenerationIntent(request, prepared.execution.adapterId)
  const advanced = compileImageAdvancedOptions(request.advancedOptions, prepared.execution.adapterId, request.upstreamModel, !!request.referenceImages?.length)
  const upstreamPrompt =
    prepared.execution.adapterId === 'openai.images' &&
    prepared.execution.image2PromptPolicy?.id === 'third-party-image2-visual-v2'
      ? compileThirdPartyImage2Prompt(request.prompt, prepared.execution.image2PromptPolicy)
      : intent.prompt
  const fetchImpl = options.fetch ?? providerFetch ?? globalThis.fetch
  if (advanced.stream && prepared.execution.adapterId === 'openai.images' && (request.count !== 1 || prepared.execution.image2PromptPolicy || prepared.execution.thirdPartyProtocol)) {
    return fail('image_adapter_parameter_unsupported', 'Official OpenAI streaming requires one output and cannot inherit a relay contract.')
  }
  const boundedFetch = createBoundedProviderFetch(fetchImpl, maxProviderResponseBytes, advanced.stream === true)
  const gatewayOptions: Image2RequestOptions = {
    onRequestSummary: (summary) => {
      options.onRequestSummary?.(summary)
      const expected = prepared.execution.adapterId === 'volcengine.ark-images' && advanced.layerDecomposition ? advanced.layerResolution ?? 'auto' : request.editMode === 'masked_edit' ? request.editSizeOverride : request.size
      if (expected !== undefined && summary.size !== expected) {
        throw new ImageProviderServiceError({
          code: 'image_request_contract_mismatch',
          message: 'Serialized image size differs from the frozen request.',
        })
      }
      if (
        (prepared.execution.adapterId === 'google.gemini-images' ||
          prepared.execution.adapterId === 'google.gemini-interactions') &&
        (summary.nativeThinkingLevel !== advanced.thinkingLevel ||
          summary.nativeImageConfig?.aspectRatio !== intent.aspectRatio ||
          summary.nativeImageConfig?.imageSize !==
            (geminiImageModelContract(
              request.upstreamModel,
              prepared.execution.adapterId === 'google.gemini-interactions' ? 'interactions' : 'generateContent',
            )?.sendsImageSize && intent.resolutionTier
              ? geminiNativeImageSize(intent.resolutionTier)
              : undefined) ||
          summary.transport?.size !== 'not_sent')
      ) {
        throw new ImageProviderServiceError({
          code: 'image_request_contract_mismatch',
          message: 'Serialized native image parameters differ from the frozen request.',
        })
      }
    },
    ...(options.resumeTask ? { resumeTask: options.resumeTask } : {}),
    ...(options.onSubmitted ? { onSubmitted: options.onSubmitted } : {}),
    fetch: boundedFetch,
    timeoutMs: resolveExecutionTimeoutMs(prepared.execution.timeoutMs, executionTimeoutOverrideMs),
    ...(options.onUsage ? { onUsage: options.onUsage } : {}),
    ...(options.onPreview ? { onPreview: options.onPreview } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  }

  try {
    if (
      prepared.execution.adapterId === 'google.gemini-images' ||
      prepared.execution.adapterId === 'google.gemini-interactions'
    ) {
      if (request.mask || request.editMode === 'masked_edit' || request.editSizeOverride || request.count !== 1) {
        return fail('image_adapter_parameter_unsupported', 'This image model does not support the selected operation.')
      }
      const verifiedVideoInput = advanced.videoInputReceipt
        ? resolveVideoInput && request.runtimeBinding && !request.referenceImages?.length
          ? await resolveVideoInput(request.modelConfigId, advanced.videoInputReceipt, {providerConnectionId:request.runtimeBinding.providerConnectionId,apiKey,baseUrl:prepared.execution.baseUrl}, options.signal)
          : fail('image_video_input_unavailable','Native video input requires its Main-owned receipt and cannot mix image references.')
        : undefined
      const generate =
        prepared.execution.adapterId === 'google.gemini-interactions'
          ? generateGeminiInteractionsImage
          : generateGeminiImage
      return await generate(
        {
          provider: { baseUrl: prepared.execution.baseUrl, apiKey },
          ...(prepared.execution.thirdPartyProtocol === 'gemini-generate-content'
            ? { transportProtocol: 'third-party-generate-content' as const }
            : {}),
          model: request.upstreamModel,
          ...(verifiedVideoInput ? { verifiedVideoInput } : {}),
          ...(advanced.thinkingLevel ? { thinkingLevel: advanced.thinkingLevel } : {}),
          prompt: intent.prompt,
          size: request.size,
          n: 1,
          ...(intent.aspectRatio ? { aspectRatio: intent.aspectRatio } : {}),
          ...(intent.resolutionTier ? { resolutionTier: intent.resolutionTier } : {}),
          ...(request.referenceImages?.length
            ? { images: request.referenceImages.map((reference) => toEditImage(reference, 'reference')) }
            : {}),
        },
        gatewayOptions,
      )
    }
    if (prepared.execution.adapterId === 'kling.images' || prepared.execution.adapterId === 'kling.image-expand' || prepared.execution.adapterId === 'kling.subject-completion') {
      if (request.mask || request.editMode === 'masked_edit') return fail('image_adapter_parameter_unsupported', 'Kling images do not support mask edits.')
      for (const image of request.referenceImages ?? []) {
        if (!image.width || !image.height || image.width < 300 || image.height < 300 || image.width / image.height < 1/2.5 || image.width / image.height > 2.5) return fail('image_reference_dimensions_unsupported', 'Kling reference dimensions exceed the documented limits.')
      }
      if (prepared.execution.adapterId !== 'kling.images') return await generateKlingImageService({ provider: { baseUrl: prepared.execution.baseUrl, apiKey }, model: request.upstreamModel, prompt: intent.prompt, size: request.size, n: request.count, ...advanced, images: (request.referenceImages ?? []).map(reference => toEditImage(reference, 'reference')) }, gatewayOptions)
      const elements = advanced.elements?.length && !options.resumeTask
        ? resolveElementReceipts && request.runtimeBinding
          ? await resolveElementReceipts(request.modelConfigId, advanced.elements.map(item => item.receiptId), { providerConnectionId: request.runtimeBinding.providerConnectionId, apiKey, baseUrl: prepared.execution.baseUrl })
          : fail('image_element_unavailable', 'Main element receipt resolution is unavailable.')
        : []
      if (elements.some(item => item.referenceType !== 'image_refer')) return fail('image_element_unavailable', 'Image generation accepts image-based elements only.')
      return await generateKlingImage({ provider: { baseUrl: prepared.execution.baseUrl, apiKey }, model: request.upstreamModel, prompt: intent.prompt, size: request.size, n: request.count, ...advanced, elements: elements.map((item, index) => ({ elementId: item.elementId, alias: advanced.elements![index]!.alias })),
        ...(request.referenceImages?.length ? { images: request.referenceImages.map(reference => toEditImage(reference, 'reference')) } : {}) }, gatewayOptions)
    }
    if (prepared.execution.adapterId === 'bailian.images' && isBailianLegacyImageModel(request.upstreamModel)) {
      getBailianLegacyImageEndpoint(prepared.execution.baseUrl)
      const referenceUrls = options.resumeTask ? undefined : uploadReferenceImages
        ? await uploadReferenceImages(await prepareBailianLegacyReferences(request.upstreamModel, request.referenceImages ?? [], request.mask), options.signal)
        : fail('image_reference_storage_unavailable', 'These legacy image operations require configured public object storage.')
      return await generateBailianLegacyImage({ provider: { baseUrl: prepared.execution.baseUrl, apiKey }, model: request.upstreamModel, prompt: intent.prompt, size: request.editSizeOverride ?? request.size, n: request.count, ...advanced, ...(referenceUrls ? { referenceUrls } : {}) }, gatewayOptions)
    }
    if (prepared.execution.adapterId === 'bailian.images' || prepared.execution.adapterId === 'minimax.images') {
      if (request.mask || request.editMode === 'masked_edit') return fail('image_adapter_parameter_unsupported', 'This provider does not support masks.')
      if (prepared.execution.adapterId === 'bailian.images') {
        const wan = request.upstreamModel.startsWith('wan2.7')
        const references = request.referenceImages ?? []
        if (advanced.boundingBoxes && (advanced.boundingBoxes.length !== references.length || advanced.boundingBoxes.some((boxes, index) => boxes.some(box => box[2] > (references[index]?.width ?? 0) || box[3] > (references[index]?.height ?? 0))))) return fail('image_reference_dimensions_unsupported', 'Bounding boxes must fit the original pixels of every reference in order.')
        for (const image of references) {
          if (!image.width || !image.height || image.width < (wan ? 240 : 1) || image.height < (wan ? 240 : 1) || image.width > 8000 || image.height > 8000 || image.width / image.height < 1/(wan ? 8 : 10) || image.width / image.height > (wan ? 8 : 10)) return fail('image_reference_dimensions_unsupported', 'Bailian reference dimensions exceed the documented limits.')
        }
      }
      const generate = prepared.execution.adapterId === 'bailian.images' ? generateBailianImage : generateMiniMaxImageWithProviderAdapter
      return await generate({
        provider: { baseUrl: prepared.execution.baseUrl, apiKey }, model: request.upstreamModel, prompt: intent.prompt,
        size: request.size, n: request.count,
        ...advanced,
        ...(advanced.styleType ? { style: { type: advanced.styleType, ...(advanced.styleWeight !== undefined ? { weight: advanced.styleWeight } : {}) } } : {}),
        ...(request.referenceImages?.length ? { images: request.referenceImages.map(reference => toEditImage(reference, 'reference')) } : {}),
      }, gatewayOptions)
    }
    if (prepared.execution.adapterId === 'volcengine.ark-images' && !request.mask) {
      if (advanced.layerDecomposition) {
        const image = request.referenceImages?.[0]
        if (request.referenceImages?.length !== 1 || !image || !['image/png','image/jpeg'].includes(image.mimeType) || !image.width || !image.height || image.width * image.height < 262144 || image.width / image.height < 1/16 || image.width / image.height > 16 || image.size > 30 * 1024 * 1024) return fail('image_reference_dimensions_unsupported', 'Layer decomposition requires one PNG/JPEG of at least 512 square pixels and supported dimensions.')
      }
      if (advanced.background === 'transparent') {
        const reference = request.referenceImages?.[0]
        if (request.referenceImages?.length !== 1 || !reference || reference.mimeType !== 'image/png' || !(await sharp(Buffer.from(toEditImage(reference, 'reference').buffer as Uint8Array), { limitInputPixels: 20_000_000 }).metadata()).hasAlpha) return fail('image_reference_content_invalid', 'Transparent Seedream edits require an alpha-channel PNG.')
      }
      if (request.outputFormat === 'webp')
        return fail('image_adapter_parameter_unsupported', 'Seedream does not support WebP output.')
      const publicReferences =
        prepared.execution.thirdPartyProtocol === 'seedream-images' && request.referenceImages?.length
          ? uploadReferenceImages
            ? await uploadReferenceImages(request.referenceImages, options.signal)
            : fail(
                'image_reference_storage_unavailable',
                'Public object storage is required for this reference protocol.',
              )
          : undefined
      return await generateVolcengineArkImageWithProviderAdapter(
        {
          provider: { baseUrl: prepared.execution.baseUrl, apiKey },
          model: request.upstreamModel,
          ...(prepared.execution.thirdPartyProtocol === 'seedream-images'
            ? { transportProtocol: 'third-party-images' as const }
            : {}),
          prompt: intent.prompt,
          size: request.size,
          outputFormat: request.outputFormat,
          n: request.count,
          ...advanced,
          ...(publicReferences
            ? { referenceImageUrls: publicReferences }
            : request.referenceImages?.length
              ? {
                  referenceImageDataUrls: request.referenceImages.map((reference) => {
                    const image = toEditImage(reference, 'reference')
                    return `data:${image.mimeType};base64,${Buffer.from(image.buffer instanceof Uint8Array ? image.buffer : new Uint8Array(image.buffer)).toString('base64')}`
                  }),
                }
              : {}),
        },
        gatewayOptions,
      )
    }
    if ((request.referenceImages?.length ?? 0) > 0 || request.mask) {
      if (prepared.execution.adapterId !== 'openai.images') {
        return fail(
          'image_adapter_edit_unsupported',
          'This image provider adapter supports text-to-image generation only.',
        )
      }
      const isMaskedEdit = request.editMode === 'masked_edit'
      const editRequest: Image2EditRequest = {
        ...advanced,
        ...(prepared.execution.imageEditEncoding === 'json-images' ||
        (prepared.execution.imageEditEncoding === undefined &&
          [
            'gpt-image-2.5-flare',
            'gpt-image-2.5-sunburst',
            'gpt-image-2.5-flare-2026-09-08',
            'gpt-image-2.5-sunburst-2026-09-08',
          ].includes(request.upstreamModel))
          ? { encoding: 'json-images' as const }
          : {}),
        provider: { baseUrl: prepared.execution.baseUrl, apiKey },
        model: request.upstreamModel,
        prompt: upstreamPrompt,
        images: (request.referenceImages ?? []).map((reference) => toEditImage(reference, 'reference')),
        ...(request.mask ? { mask: toEditImage(request.mask, 'mask') } : {}),
        ...(isMaskedEdit
          ? request.editSizeOverride
            ? { size: request.editSizeOverride }
            : {}
          : { size: request.size }),
        quality: request.quality,
        n: request.count,
        outputFormat: request.outputFormat,
        ...(!request.upstreamModel.startsWith('gpt-image-') && prepared.execution.responseFormat !== undefined
          ? { responseFormat: prepared.execution.responseFormat }
          : {}),
        sendOutputFormat: prepared.execution.sendOutputFormat,
        sendResponseFormat: !request.upstreamModel.startsWith('gpt-image-') && prepared.execution.sendResponseFormat,
      }
      return await gateway.edit(editRequest, gatewayOptions)
    }

    if (prepared.execution.adapterId === 'volcengine.ark-images' && request.outputFormat === 'webp') {
      return fail(
        'image_adapter_parameter_unsupported',
        'Volcengine Ark image generation does not support WebP output.',
      )
    }

    const generateRequest = {
      ...advanced,
      provider: { baseUrl: prepared.execution.baseUrl, apiKey },
      model: request.upstreamModel,
      prompt: upstreamPrompt,
      size: request.size,
      ...(prepared.execution.adapterId === 'openai.images'
        ? {
            quality: request.quality,
            n: request.count,
            outputFormat: prepared.execution.sendOutputFormat ? request.outputFormat : undefined,
            responseFormat:
              !request.upstreamModel.startsWith('gpt-image-') && prepared.execution.sendResponseFormat
                ? prepared.execution.responseFormat
                : undefined,
          }
        : {}),
      ...(prepared.execution.adapterId === 'volcengine.ark-images' ? { outputFormat: request.outputFormat } : {}),
    } as Image2GenerateRequest
    switch (prepared.execution.adapterId) {
      case 'openai.images':
        return await gateway.generate(generateRequest, gatewayOptions)
      case 'volcengine.ark-images':
        return await generateVolcengineArkImageWithProviderAdapter(generateRequest, gatewayOptions)
      default: return fail('model_protocol_retired', '该服务已停用，请重新选择模型。')
    }
  } catch (error) {
    throw sanitizeGatewayError(error, apiKey)
  }
}
