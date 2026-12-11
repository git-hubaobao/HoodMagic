import { type ImageSseEvent, imageStreamProtocolError } from './boundedSse'
import { normalizeImages } from './response'
import type { Image2GeneratedImage, Image2RequestOptions, Image2RequestSummary } from './types'

const eventType = ({ event, data }: ImageSseEvent): string => {
  const type = data.type
  if (typeof type !== 'string' || (event !== undefined && event !== type)) throw imageStreamProtocolError()
  return type
}

const completeImage = (data: Record<string, unknown>): Image2GeneratedImage => {
  let image: Image2GeneratedImage | undefined
  try {
    image = normalizeImages({ data: [data] })[0]
  } catch {
    throw imageStreamProtocolError()
  }
  if (!image) throw imageStreamProtocolError()
  if (typeof data.size === 'string') {
    const match = /^([1-9]\d{0,4})x([1-9]\d{0,4})$/u.exec(data.size)
    if (!match) throw imageStreamProtocolError()
    image.width = Number(match[1])
    image.height = Number(match[2])
  }
  return image
}

/** OpenAI's partial images are presentation only; only completed.b64_json can become an output. */
export const createOpenAIImageStream = (
  operation: 'generation' | 'edit',
  summary: Image2RequestSummary,
  options: Image2RequestOptions,
) => {
  let completed: Record<string, unknown> | undefined
  let lastPartial = -1
  const prefix = operation === 'edit' ? 'image_edit' : 'image_generation'
  return {
    async onEvent(event: ImageSseEvent): Promise<void> {
      if (completed)
        throw imageStreamProtocolError('Image stream included events after completion; upstream acceptance is unknown.')
      const type = eventType(event)
      const data = event.data
      if (type === 'error')
        throw imageStreamProtocolError('Image provider reported a stream error; upstream acceptance is unknown.')
      if (type === `${prefix}.partial_image`) {
        const index = data.partial_image_index
        if (
          !Number.isInteger(index) ||
          Number(index) < 0 ||
          Number(index) >= (summary.partialImages ?? 3) ||
          Number(index) !== lastPartial + 1 ||
          typeof data.b64_json !== 'string'
        )
          throw imageStreamProtocolError()
        const image = completeImage(data)
        if (!image.b64Json) throw imageStreamProtocolError()
        lastPartial = Number(index)
        await options.onPreview?.({
          b64Json: image.b64Json,
          outputIndex: 0,
          partialIndex: lastPartial,
          kind: 'partial',
        })
        return
      }
      if (type !== `${prefix}.completed` || typeof data.b64_json !== 'string') throw imageStreamProtocolError()
      const image = completeImage(data)
      if (!image.b64Json) throw imageStreamProtocolError()
      completed = data
    },
    finish(): Record<string, unknown> {
      if (!completed)
        throw imageStreamProtocolError('Image stream ended without completion; upstream acceptance is unknown.')
      return { ...completed, data: [{ b64_json: completed.b64_json }] }
    },
  }
}

/** Seedream emits completed individual outputs before the request's terminal summary. */
export const createArkImageStream = (model: string, maxImages: number, options: Image2RequestOptions) => {
  let completed: Record<string, unknown> | undefined
  const outputs = new Map<number, Image2GeneratedImage>()
  const seen = new Set<number>()
  return {
    async onEvent(event: ImageSseEvent): Promise<void> {
      if (completed)
        throw imageStreamProtocolError('Image stream included events after completion; upstream acceptance is unknown.')
      // Ark may omit the type field on its documented top-level error object.
      if (event.event === 'error' || (event.data.error && event.data.type === undefined))
        throw imageStreamProtocolError('Image provider reported a stream error; upstream acceptance is unknown.')
      const type = eventType(event)
      const data = event.data
      if (type === 'error')
        throw imageStreamProtocolError('Image provider reported a stream error; upstream acceptance is unknown.')
      if (data.model !== model) throw imageStreamProtocolError()
      if (type === 'image_generation.completed') {
        const usage = data.usage as Record<string, unknown> | undefined
        if (
          !usage ||
          !Number.isSafeInteger(usage.generated_images) ||
          usage.generated_images !== outputs.size ||
          seen.size === 0
        )
          throw imageStreamProtocolError()
        // Index gaps would leave ambiguous missing events. Explicit failures do not shift successful outputs.
        if ([...seen].some((index) => index >= seen.size)) throw imageStreamProtocolError()
        completed = data
        return
      }
      if (type !== 'image_generation.partial_succeeded' && type !== 'image_generation.partial_failed')
        throw imageStreamProtocolError()
      const index = data.image_index
      if (!Number.isInteger(index) || Number(index) < 0 || Number(index) >= maxImages || seen.has(Number(index)))
        throw imageStreamProtocolError()
      seen.add(Number(index))
      if (type === 'image_generation.partial_failed') {
        if (!data.error || typeof data.error !== 'object' || Array.isArray(data.error)) throw imageStreamProtocolError()
        return
      }
      // The requested wire response format is b64_json, never fetch an event URL here.
      if (typeof data.b64_json !== 'string' || data.url !== undefined) throw imageStreamProtocolError()
      const image = { ...completeImage(data), outputIndex: Number(index) }
      if (!image.b64Json) throw imageStreamProtocolError()
      outputs.set(Number(index), image)
      await options.onPreview?.({ b64Json: image.b64Json, outputIndex: Number(index), kind: 'completed_output' })
    },
    finish(): { body: Record<string, unknown>; images: Image2GeneratedImage[] } {
      if (!completed)
        throw imageStreamProtocolError('Image stream ended without completion; upstream acceptance is unknown.')
      return { body: completed, images: [...outputs.entries()].sort(([a], [b]) => a - b).map(([, image]) => image) }
    },
  }
}
