import { randomUUID } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { type FileHandle, lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'

import ipaddr from 'ipaddr.js'
import { Agent } from 'undici'

import { toControlledMediaArtifactUrl } from '../media/registerMediaArtifactProtocol'
import type { MainExternalNetworkTransport } from '../network/MainExternalNetworkTransport'

export type VideoResultStoreErrorCode =
  | 'invalid_video_url'
  | 'video_address_not_public'
  | 'video_binary_invalid'
  | 'video_download_failed'
  | 'video_download_timeout'
  | 'video_mime_invalid'
  | 'video_redirect_invalid'
  | 'video_redirect_limit'
  | 'video_result_write_failed'
  | 'video_too_large'

const retryableVideoResultStoreErrorCodes = new Set<VideoResultStoreErrorCode>([
  'video_download_failed',
  'video_download_timeout',
])

export class VideoResultStoreError extends Error {
  readonly retryable: boolean

  constructor(
    readonly code: VideoResultStoreErrorCode,
    retryable = retryableVideoResultStoreErrorCodes.has(code),
  ) {
    super(code)
    this.name = 'VideoResultStoreError'
    this.retryable = retryable
  }
}

type RemoteAddress = Readonly<{
  address: string
  family: 4 | 6
}>

type VideoFetch = (url: string, init: RequestInit & { dispatcher: Agent }) => Promise<Response>

export type VideoResultStoreOptions = {
  directory: string
  fetchImpl?: VideoFetch
  networkTransport?: MainExternalNetworkTransport
  lookup?: (hostname: string, signal: AbortSignal) => Promise<readonly RemoteAddress[]>
  maxBytes?: number
  maxRedirects?: number
  timeoutMs?: number
}

export type PersistedVideoResult = Readonly<{
  filePath: string
  fileUrl: string
}>

type ValidatedRemoteUrl = Readonly<{
  address?: RemoteAddress
  url: URL
}>

const extensionByMimeType = new Map<string, string>([
  ['video/mp4', '.mp4'],
  ['video/quicktime', '.mov'],
  ['video/webm', '.webm'],
  ['video/x-m4v', '.m4v'],
  ['video/x-matroska', '.mkv'],
])
const mimeTypeByExtension = new Map(
  [...extensionByMimeType].map(([mimeType, extension]) => [extension, mimeType] as const),
)
const isoBaseMediaMimeTypes = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v'])
const ebmlMimeTypes = new Set(['video/webm', 'video/x-matroska'])
const redirectStatuses = new Set([301, 302, 303, 307, 308])
const safeTaskIdPattern = /^[a-z0-9][a-z0-9_-]{0,127}$/iu
const defaultMaximumBytes = 2 * 1024 * 1024 * 1024
const defaultTimeoutMs = 5 * 60 * 1_000
const signaturePrefixBytes = 16

export const mimeTypeForVideoResultPath = (filePath: string): string | undefined =>
  mimeTypeByExtension.get(extname(filePath).toLowerCase())

const abortable = async <T>(operation: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) throw new Error('video_operation_aborted')
  return new Promise<T>((resolvePromise, rejectPromise) => {
    const abort = (): void => rejectPromise(new Error('video_operation_aborted'))
    signal.addEventListener('abort', abort, { once: true })
    operation.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolvePromise(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        rejectPromise(error)
      },
    )
  })
}

const resolveAddresses = async (hostname: string, signal: AbortSignal): Promise<readonly RemoteAddress[]> => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true })
  if (signal.aborted) throw new Error('video_operation_aborted')
  return records.map((record) => ({
    address: record.address,
    family: record.family === 6 ? 6 : 4,
  }))
}

const normalizeIpLiteral = (hostname: string): string => hostname.replace(/^\[|\]$/g, '')

const parsePublicAddress = (remoteAddress: RemoteAddress): RemoteAddress | undefined => {
  try {
    const address = normalizeIpLiteral(remoteAddress.address)
    const parsed = ipaddr.process(address)
    const family = parsed.kind() === 'ipv6' ? 6 : 4
    if (family !== remoteAddress.family || parsed.range() !== 'unicast') return undefined
    return { address, family }
  } catch {
    return undefined
  }
}

const validateRemoteUrl = async (
  value: string | URL,
  lookup: NonNullable<VideoResultStoreOptions['lookup']>,
  signal: AbortSignal,
  useNetworkTransport = false,
): Promise<ValidatedRemoteUrl> => {
  let parsed: URL
  try {
    parsed = value instanceof URL ? new URL(value) : new URL(value)
  } catch {
    throw new VideoResultStoreError('invalid_video_url')
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    !parsed.hostname
  ) {
    throw new VideoResultStoreError('invalid_video_url')
  }

  const hostname = normalizeIpLiteral(parsed.hostname)
  if (useNetworkTransport) {
    if (ipaddr.isValid(hostname) && !parsePublicAddress({
      address: hostname, family: ipaddr.process(hostname).kind() === 'ipv6' ? 6 : 4,
    })) throw new VideoResultStoreError('video_address_not_public')
    return { url: parsed }
  }
  let addresses: readonly RemoteAddress[]
  try {
    if (ipaddr.isValid(hostname)) {
      const parsedLiteral = ipaddr.process(hostname)
      addresses = [{ address: hostname, family: parsedLiteral.kind() === 'ipv6' ? 6 : 4 }]
    } else {
      addresses = await abortable(lookup(parsed.hostname, signal), signal)
    }
  } catch (error) {
    if (signal.aborted) throw error
    throw new VideoResultStoreError('video_download_failed')
  }

  const publicAddresses = addresses.map(parsePublicAddress)
  if (publicAddresses.length === 0 || publicAddresses.some((address): address is undefined => address === undefined)) {
    throw new VideoResultStoreError('video_address_not_public')
  }
  const address = publicAddresses[0]
  if (!address) throw new VideoResultStoreError('video_address_not_public')
  return { address, url: parsed }
}

/**
 * Keep the validated address pinned through the socket connection as well as
 * the initial DNS check. Node requests `all: true` for this lookup, so the
 * callback must return an address record array in that mode; returning the
 * scalar lookup shape leaves the transport waiting on an invalid address.
 */
export const createPinnedVideoDownloadDispatcher = (remote: ValidatedRemoteUrl): Agent => {
  const address = remote.address
  if (!address) throw new VideoResultStoreError('video_address_not_public')
  return new Agent({
    connect: {
      lookup: (_hostname, options, callback) => {
        if (options.all) {
          callback(null, [address])
          return
        }
        callback(null, address.address, address.family)
      },
    },
  })
}

const cancelResponseBody = (response: Response): void => {
  void response.body?.cancel().catch(() => undefined)
}

const normalizedContentType = (response: Response): string | undefined =>
  response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()

const contentLength = (response: Response): number | undefined => {
  const value = response.headers.get('content-length')
  if (value === null) return undefined
  if (!/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new VideoResultStoreError('video_download_failed')
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw new VideoResultStoreError('video_too_large')
  }
  return parsed
}

const boundedInteger = (value: number | undefined, fallback: number, minimum: number, maximum: number): number => {
  if (value === undefined || !Number.isSafeInteger(value)) return fallback
  return Math.max(minimum, Math.min(maximum, value))
}

const hasValidContainerSignature = (mimeType: string, prefix: Uint8Array): boolean => {
  if (isoBaseMediaMimeTypes.has(mimeType)) {
    return (
      prefix.byteLength >= 8 && prefix[4] === 0x66 && prefix[5] === 0x74 && prefix[6] === 0x79 && prefix[7] === 0x70
    )
  }
  if (ebmlMimeTypes.has(mimeType)) {
    return (
      prefix.byteLength >= 4 && prefix[0] === 0x1a && prefix[1] === 0x45 && prefix[2] === 0xdf && prefix[3] === 0xa3
    )
  }
  return false
}

const existingRegularFile = async (path: string): Promise<boolean> => {
  try {
    const info = await lstat(path)
    return info.isFile() && !info.isSymbolicLink()
  } catch {
    return false
  }
}

const writeAll = async (handle: FileHandle, chunk: Uint8Array): Promise<void> => {
  let offset = 0
  while (offset < chunk.byteLength) {
    const result = await handle.write(chunk, offset, chunk.byteLength - offset)
    if (result.bytesWritten <= 0) throw new Error('video_write_stalled')
    offset += result.bytesWritten
  }
}

const streamResponseToFile = async (
  response: Response,
  temporaryPath: string,
  mimeType: string,
  maximumBytes: number,
  signal: AbortSignal,
): Promise<void> => {
  if (!response.body) throw new VideoResultStoreError('video_download_failed')
  let declaredLength: number | undefined
  try {
    declaredLength = contentLength(response)
  } catch (error) {
    cancelResponseBody(response)
    throw error
  }
  if (declaredLength !== undefined && declaredLength > maximumBytes) {
    cancelResponseBody(response)
    throw new VideoResultStoreError('video_too_large')
  }

  let reader: ReadableStreamDefaultReader<Uint8Array>
  try {
    reader = response.body.getReader()
  } catch {
    cancelResponseBody(response)
    throw new VideoResultStoreError('video_download_failed')
  }

  let handle: FileHandle
  try {
    handle = await open(temporaryPath, 'wx', 0o600)
  } catch {
    reader.releaseLock()
    cancelResponseBody(response)
    throw new VideoResultStoreError('video_result_write_failed')
  }

  const prefix = new Uint8Array(signaturePrefixBytes)
  let prefixLength = 0
  let totalBytes = 0
  try {
    while (true) {
      let next: ReadableStreamReadResult<Uint8Array>
      try {
        next = await abortable(reader.read(), signal)
      } catch {
        void reader.cancel().catch(() => undefined)
        throw new VideoResultStoreError('video_download_failed')
      }
      if (next.done) break

      totalBytes += next.value.byteLength
      if (totalBytes > maximumBytes) {
        void reader.cancel().catch(() => undefined)
        throw new VideoResultStoreError('video_too_large')
      }
      if (prefixLength < prefix.byteLength) {
        const length = Math.min(prefix.byteLength - prefixLength, next.value.byteLength)
        prefix.set(next.value.subarray(0, length), prefixLength)
        prefixLength += length
      }
      try {
        await writeAll(handle, next.value)
      } catch {
        throw new VideoResultStoreError('video_result_write_failed')
      }
    }

    if (!hasValidContainerSignature(mimeType, prefix.subarray(0, prefixLength))) {
      throw new VideoResultStoreError('video_binary_invalid')
    }
    try {
      await handle.sync()
      await handle.close()
    } catch {
      throw new VideoResultStoreError('video_result_write_failed')
    }
  } finally {
    await handle.close().catch(() => undefined)
    try {
      reader.releaseLock()
    } catch {
      // A timed-out custom stream may still have a pending read; the file handle is already closed.
    }
  }
}

export class VideoResultStore {
  private readonly directory: string
  private readonly fetchImpl: VideoFetch
  private readonly networkTransport: MainExternalNetworkTransport | undefined
  private readonly lookup: NonNullable<VideoResultStoreOptions['lookup']>
  private readonly maximumBytes: number
  private readonly maximumRedirects: number
  private readonly timeoutMs: number

  constructor(options: VideoResultStoreOptions) {
    this.directory = resolve(options.directory)
    this.fetchImpl = options.fetchImpl ?? (fetch as VideoFetch)
    this.networkTransport = options.networkTransport
    this.lookup = options.lookup ?? resolveAddresses
    this.maximumBytes = boundedInteger(options.maxBytes, defaultMaximumBytes, 1, Number.MAX_SAFE_INTEGER)
    this.maximumRedirects = boundedInteger(options.maxRedirects, 3, 0, 10)
    this.timeoutMs = boundedInteger(options.timeoutMs, defaultTimeoutMs, 1, 30 * 60 * 1_000)
  }

  /** Main-only inline result persistence. No network, credentials, or renderer URLs. */
  async persistBytes(taskId: string, bytes: Uint8Array, mimeType: string, beforeStart?: () => Promise<void>): Promise<PersistedVideoResult> {
    if (!safeTaskIdPattern.test(taskId) || mimeType !== 'video/mp4' || !bytes.length || bytes.length > this.maximumBytes || !hasValidContainerSignature(mimeType, bytes))
      throw new VideoResultStoreError('video_binary_invalid')
    const filePath=join(this.directory, taskId+'.mp4'), temporaryPath=join(this.directory, `.hoodmagic-video.${process.pid}.${randomUUID()}.tmp`)
    const result={filePath,fileUrl:toControlledMediaArtifactUrl(taskId)}
    if(await existingRegularFile(filePath))return result
    if (beforeStart) await beforeStart()
    await mkdir(this.directory, {recursive:true})
    try {
      const handle=await open(temporaryPath,'wx')
      try { await writeAll(handle,bytes);await handle.sync() } finally {await handle.close()}
      if(!(await existingRegularFile(filePath)))await rename(temporaryPath,filePath)
      return result
    }finally {await unlink(temporaryPath).catch(()=>undefined)}
  }

  async persist(taskId: string, remoteUrl: string, beforeStart?: () => Promise<void>): Promise<PersistedVideoResult> {
    if (!safeTaskIdPattern.test(taskId)) {
      throw new VideoResultStoreError('video_result_write_failed')
    }

    const controller = new AbortController()
    let timedOut = false
    let admissionFailure: { error: unknown } | undefined
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, this.timeoutMs)

    try {
      let current = await validateRemoteUrl(remoteUrl, this.lookup, controller.signal, Boolean(this.networkTransport))
      // Native URL/DNS preparation completed; this is the final await before GET.
      if (beforeStart) {
        try { await beforeStart() } catch (error) { admissionFailure = { error }; throw error }
      }
      for (let redirects = 0; ; redirects += 1) {
        const dispatcher = this.networkTransport ? undefined : createPinnedVideoDownloadDispatcher(current)
        try {
          let response: Response
          try {
            const init: RequestInit = {
                method: 'GET',
                redirect: 'manual',
                signal: controller.signal,
              }
            const pending = this.networkTransport
              ? this.networkTransport.fetch(current.url, init, { purpose: 'remote-video-download' })
              : this.fetchImpl(current.url.toString(), { ...init, dispatcher: dispatcher! })
            void pending.then(value => { if (controller.signal.aborted) cancelResponseBody(value) }, () => undefined)
            response = await abortable(
              pending,
              controller.signal,
            )
          } catch {
            throw new VideoResultStoreError('video_download_failed')
          }

          if (redirectStatuses.has(response.status)) {
            const location = response.headers.get('location')
            cancelResponseBody(response)
            if (redirects >= this.maximumRedirects) {
              throw new VideoResultStoreError('video_redirect_limit')
            }
            if (!location) throw new VideoResultStoreError('video_redirect_invalid')

            let nextUrl: URL
            try {
              nextUrl = new URL(location, current.url)
            } catch {
              throw new VideoResultStoreError('video_redirect_invalid')
            }
            if (current.url.protocol === 'https:' && nextUrl.protocol !== 'https:') {
              throw new VideoResultStoreError('video_redirect_invalid')
            }
            try {
              current = await validateRemoteUrl(nextUrl, this.lookup, controller.signal, Boolean(this.networkTransport))
            } catch (error) {
              if (error instanceof VideoResultStoreError && error.code === 'invalid_video_url') {
                throw new VideoResultStoreError('video_redirect_invalid')
              }
              throw error
            }
            continue
          }

          if (!response.ok || !response.body) {
            cancelResponseBody(response)
            throw new VideoResultStoreError('video_download_failed')
          }

          const mimeType = normalizedContentType(response)
          const extension = mimeType ? extensionByMimeType.get(mimeType) : undefined
          if (!mimeType || !extension) {
            cancelResponseBody(response)
            throw new VideoResultStoreError('video_mime_invalid')
          }

          const filePath = join(this.directory, `${taskId}${extension}`)
          const result = { filePath, fileUrl: toControlledMediaArtifactUrl(taskId) }
          try {
            await mkdir(this.directory, { recursive: true })
          } catch {
            cancelResponseBody(response)
            throw new VideoResultStoreError('video_result_write_failed')
          }
          if (await existingRegularFile(filePath)) {
            cancelResponseBody(response)
            return result
          }

          const temporaryPath = join(this.directory, `.hoodmagic-video.${process.pid}.${randomUUID()}.tmp`)
          let published = false
          try {
            await streamResponseToFile(response, temporaryPath, mimeType, this.maximumBytes, controller.signal)
            if (await existingRegularFile(filePath)) return result
            try {
              await rename(temporaryPath, filePath)
              published = true
            } catch {
              throw new VideoResultStoreError('video_result_write_failed')
            }
            return result
          } finally {
            if (!published) await unlink(temporaryPath).catch(() => undefined)
          }
        } finally {
          await dispatcher?.close().catch(() => undefined)
        }
      }
    } catch (error) {
      if (admissionFailure?.error === error) throw error
      if (controller.signal.aborted) {
        throw new VideoResultStoreError(timedOut ? 'video_download_timeout' : 'video_download_failed')
      }
      if (error instanceof VideoResultStoreError) throw error
      throw new VideoResultStoreError('video_download_failed')
    } finally {
      clearTimeout(timeout)
    }
  }
}
