import type { TosClient } from '@volcengine/tos-sdk'
import type { MainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'

type AliyunRequestParams = Readonly<{
  method?: string
  headers?: Readonly<Record<string, string>>
  content?: unknown
  stream?: unknown
  timeout?: number
  customResponse?: boolean
}>

type AliyunResponse = Readonly<{
  status: number
  headers: Record<string, string>
  data: Buffer
  res: { status: number; statusCode: number; headers: Record<string, string> }
}>

type AliyunUrllib = Readonly<{
  request(url: string, params: AliyunRequestParams): Promise<AliyunResponse>
  getTransportFailure(): unknown
}>

export type TosRequestAdapter = NonNullable<TosClient['axiosInst']['defaults']['adapter']>

const requestBody = (params: AliyunRequestParams): unknown => params.stream ?? params.content

const isNodeReadable = (value: unknown): boolean =>
  Boolean(value && typeof value === 'object' && typeof (value as { pipe?: unknown }).pipe === 'function')

const headersRecord = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object') return {}
  const maybeToJSON = (value as { toJSON?: () => unknown }).toJSON
  const source = typeof maybeToJSON === 'function' ? maybeToJSON.call(value) : value
  if (!source || typeof source !== 'object') return {}
  return Object.fromEntries(
    Object.entries(source as Record<string, unknown>).flatMap(([name, item]) =>
      // These are transport framing, never vendor signature headers. Fetch
      // chooses framing for the stream and rejects transfer-encoding itself.
      ['transfer-encoding', 'connection', 'keep-alive', 'proxy-connection'].includes(name.toLowerCase())
        ? []
        : typeof item === 'string' || typeof item === 'number'
          ? [[name, String(item)]]
          : [],
    ),
  )
}

const bodyInit = (value: unknown): BodyInit | undefined => {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string' || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value as BodyInit
  return value as BodyInit
}

const abortable = <T>(operation: Promise<T>, signal: AbortSignal, late?: (value: T) => void): Promise<T> =>
  new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason ?? new DOMException('Cancelled.', 'AbortError'))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    operation.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) late?.(value)
        else resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })

const readBoundedBody = async (response: Response, signal: AbortSignal): Promise<Buffer> => {
  const limit = 1_048_576 // SDK operations here return metadata, never object contents.
  if (Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error('object_storage_response_too_large')
  }
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const next = await abortable(reader.read(), signal)
      if (next.done) return Buffer.concat(chunks, size)
      size += next.value.byteLength
      if (size > limit) throw new Error('object_storage_response_too_large')
      chunks.push(Buffer.from(next.value))
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
}

const requestWithBoundedSignal = async (
  transport: MainExternalNetworkTransport,
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number | undefined,
  signal: AbortSignal | undefined,
): Promise<{ response: Response; data: Buffer }> => {
  const controller = new AbortController()
  const forwardAbort = (): void => controller.abort(signal?.reason)
  if (signal?.aborted) forwardAbort()
  else signal?.addEventListener('abort', forwardAbort, { once: true })
  const budget = Number.isFinite(timeoutMs) && (timeoutMs ?? 0) > 0 ? Math.min(timeoutMs!, 120_000) : 120_000
  const timeout = setTimeout(() => controller.abort(new DOMException('object_storage_timeout', 'TimeoutError')), budget)
  try {
    controller.signal.throwIfAborted()
    const response = await abortable(
      transport.fetch(input, { ...init, signal: controller.signal }, { purpose: 'object-storage' }),
      controller.signal,
      (value) => {
        void value.body?.cancel().catch(() => undefined)
      },
    )
    return { response, data: await readBoundedBody(response, controller.signal) }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', forwardAbort)
  }
}

export const createAliyunOssUrllib = (transport: MainExternalNetworkTransport, signal?: AbortSignal): AliyunUrllib => {
  let transportFailure: unknown
  return {
    getTransportFailure: () => transportFailure,
    request: async (url, params) => {
      transportFailure = undefined
      try {
        const body = requestBody(params)
        const requestInit: RequestInit = {
          method: params.method ?? 'GET',
          redirect: 'manual',
        }
        if (params.headers) requestInit.headers = headersRecord(params.headers)
        if (body !== undefined) requestInit.body = bodyInit(body) ?? null
        if (isNodeReadable(body)) (requestInit as RequestInit & { duplex?: 'half' }).duplex = 'half'
        const { response, data } = await requestWithBoundedSignal(transport, url, requestInit, params.timeout, signal)
        const headers = Object.fromEntries(response.headers.entries())
        return {
          status: response.status,
          headers,
          data,
          res: { status: response.status, statusCode: response.status, headers },
        }
      } catch (error) {
        transportFailure = error
        throw error
      }
    },
  }
}

export const createTosRequestAdapter =
  (transport: MainExternalNetworkTransport): TosRequestAdapter =>
  async (config) => {
    const controller = new AbortController()
    const externalSignal = (config as typeof config & { signal?: AbortSignal }).signal
    const onExternalAbort = (): void => controller.abort(externalSignal?.reason)
    if (externalSignal?.aborted) onExternalAbort()
    else externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

    const cancelToken = config.cancelToken
    const onCancel = (): void => controller.abort(new DOMException('Object storage request cancelled.', 'AbortError'))
    // Axios 0.21's official CancelToken exposes a promise (not subscribe).
    let active = true
    void cancelToken?.promise.then(() => {
      if (active) onCancel()
    })
    try {
      const target = new URL(config.url ?? '', config.baseURL)
      const method = config.method?.toUpperCase() ?? 'GET'
      const data = ['GET', 'HEAD'].includes(method) ? undefined : bodyInit(config.data)
      const init: RequestInit & { duplex?: 'half' } = {
        method,
        headers: headersRecord(config.headers),
        ...(data === undefined ? {} : { body: data }),
        ...(isNodeReadable(config.data) ? { duplex: 'half' as const } : {}),
        redirect: 'manual',
      }
      const { response, data: bytes } = await requestWithBoundedSignal(
        transport,
        target,
        init,
        config.timeout,
        controller.signal,
      )
      const result = {
        data: config.responseType === 'arraybuffer' ? bytes : bytes.toString('utf8'),
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers.entries()),
        config,
      }
      if (config.validateStatus && !config.validateStatus(response.status)) {
        // Axios transforms this response's JSON and the SDK translates it to its
        // vendor error. Neither signatures nor credentials are logged here.
        throw Object.assign(new Error(`object_storage_http_${response.status}`), {
          isAxiosError: true,
          response: result,
          config,
        })
      }
      return result
    } finally {
      active = false
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }
  }

export const bindTosNetworkTransport = (
  client: Pick<TosClient, 'axiosInst'>,
  transport: MainExternalNetworkTransport,
): void => {
  const adapter = createTosRequestAdapter(transport)
  // Public Axios instance: runs after the SDK has normalized request options,
  // so its overwritten constructor requestAdapter cannot bypass this bridge.
  client.axiosInst.interceptors.request.use((config) => ({ ...config, adapter }))
}
