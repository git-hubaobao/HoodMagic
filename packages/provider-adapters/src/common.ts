import type { VideoContentItem, VideoTaskUsage } from '@hoodmagic/video-core'

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export class VideoProviderError extends Error {
  code: string
  status?: number
  responseBody?: unknown
  transportCode?: string
  retryable?: boolean
  correlationId?: string
  providerRequestId?: string
  retryAfterMs?: number
  contractPath?: string
  contractExpected?: string

  constructor(
    code: string,
    message: string,
    options: {
      status?: number
      responseBody?: unknown
      transportCode?: string
      retryable?: boolean
      correlationId?: string
      providerRequestId?: string
      retryAfterMs?: number
      contractPath?: string
      contractExpected?: string
    } = {},
  ) {
    super(message)
    this.name = 'VideoProviderError'
    this.code = code
    if (options.status !== undefined) {
      this.status = options.status
    }
    if (options.responseBody !== undefined) {
      this.responseBody = options.responseBody
    }
    if (options.transportCode !== undefined) {
      this.transportCode = options.transportCode
    }
    if (options.retryable !== undefined) {
      this.retryable = options.retryable
    }
    if (options.correlationId !== undefined) {
      this.correlationId = options.correlationId
    }
    if (options.providerRequestId !== undefined) {
      this.providerRequestId = options.providerRequestId
    }
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs
    }
    if (options.contractPath !== undefined) {
      this.contractPath = options.contractPath
    }
    if (options.contractExpected !== undefined) {
      this.contractExpected = options.contractExpected
    }
  }
}

export const getFetch = (fetchLike?: FetchLike): FetchLike => {
  if (fetchLike) {
    return fetchLike
  }

  if (typeof fetch === 'function') {
    return fetch
  }

  throw new VideoProviderError('fetch_unavailable', 'fetch is not available in this runtime.')
}

export const authHeaders = (apiKey: string): Record<string, string> => ({
  Authorization: `Bearer ${apiKey}`,
  'Content-Type': 'application/json; charset=utf-8',
})

export const asRecord = (value: unknown): Record<string, unknown> => {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export const getPath = (value: unknown, path: readonly string[]): unknown => {
  let current: unknown = value
  for (const part of path) {
    const record = asRecord(current)
    current = record[part]
  }

  return current
}

export const stringValue = (value: unknown): string | undefined => {
  return typeof value === 'string' && value.trim() ? value : undefined
}

export const numberValue = (value: unknown): number | undefined => {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export const secondsToIso = (value: unknown): string | undefined => {
  const seconds = numberValue(value)
  return seconds === undefined ? undefined : new Date(seconds * 1000).toISOString()
}

export const extractUsage = (value: unknown): VideoTaskUsage | undefined => {
  const usage = asRecord(value)
  const totalTokens = numberValue(usage.total_tokens)
  const completionTokens = numberValue(usage.completion_tokens)
  const webSearch = numberValue(getPath(usage, ['tool_usage', 'web_search']))

  if (totalTokens === undefined && completionTokens === undefined && webSearch === undefined) {
    return undefined
  }

  return {
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(webSearch !== undefined ? { toolUsage: { webSearch } } : {}),
  }
}

export const toProviderContent = (content: readonly VideoContentItem[]): VideoContentItem[] => {
  return content.map((item) => {
    if (item.type === 'text') {
      return { type: item.type, text: item.text }
    }

    if (item.type === 'image_url') {
      return {
        type: item.type,
        image_url: { url: item.image_url.url },
        ...(item.role ? { role: item.role } : {}),
      }
    }

    if (item.type === 'video_url') {
      return {
        type: item.type,
        video_url: { url: item.video_url.url },
        role: item.role,
      }
    }

    return {
      type: item.type,
      audio_url: { url: item.audio_url.url },
      role: item.role,
    }
  })
}
