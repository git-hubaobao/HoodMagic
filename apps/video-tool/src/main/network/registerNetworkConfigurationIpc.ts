import { createHmac, randomBytes } from 'node:crypto'
import type { NetworkConfiguration } from '@hoodmagic/storage'
import { ProviderTransportError } from '@hoodmagic/video-core'
import { type IpcMainInvokeEvent, ipcMain } from 'electron'

import {
  NETWORK_CONFIGURATION_IPC_CHANNELS,
  type NetworkTestDirectoryProtocol,
  type NetworkTestRequest,
  type NetworkTestResult,
} from '../../shared/ipc/networkConfiguration'
import { googleGeminiModelsUrl } from '../media/discovery/GoogleGeminiModelDiscoveryAdapter'
import { openAiModelsUrl } from '../media/discovery/OpenAiModelDiscoveryAdapter'
import { ProviderModelDiscoveryError } from '../media/discovery/ProviderModelDiscoveryAdapterRegistry'
import { type MainNetworkResponseMetadata, networkResponseMetadata } from '../media/runtime/ProviderHttpTransportPolicy'
import type { NetworkConfigurationService } from './NetworkConfigurationService'

export type NetworkTestTarget = Readonly<{
  endpoint: string
  headers: Readonly<Record<string, string>>
  /** Only a reviewed directory contract may turn a response into directory-valid. */
  directoryProtocol?: NetworkTestDirectoryProtocol
  /** Main-only connection/endpoint/credential version identity, never echoed raw. */
  connectionIdentity?: string
}>
type FailureReason = Extract<NetworkTestResult, { status: 'failed' }>['reasonCode']
type TestOwner = {
  sender: IpcMainInvokeEvent['sender']
  tests: Map<string, AbortController>
  release: () => void
}

const TEST_TIMEOUT_MS = 20_000
const MAX_DIRECTORY_BYTES = 1_048_576
const MAX_DIRECTORY_ENTRIES = 10_000
const MAX_ACTIVE_TESTS = 32
const MAX_OWNER_TESTS = 4
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))
const validIdentity = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9_-]{1,200}$/iu.test(value)

const containsAsciiControl = (value: string): boolean => {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

const validateRequest = (value: unknown, service: NetworkConfigurationService): NetworkTestRequest => {
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) =>
      ['testId', 'draftVersion', 'draft', 'providerInstallationId', 'useSavedProviderCredential'].includes(key),
    ) ||
    !validIdentity(value.testId) ||
    !Number.isSafeInteger(value.draftVersion) ||
    (value.draftVersion as number) < 0 ||
    (value.providerInstallationId !== undefined && !validIdentity(value.providerInstallationId)) ||
    typeof value.useSavedProviderCredential !== 'boolean'
  )
    throw new Error('network_test_request_invalid')
  const request = value as unknown as NetworkTestRequest
  service.validateDraft(request.draft)
  // Renderer-local draftVersion and persisted expectedRevision are independent.
  return structuredClone(request)
}

const isTrusted = (event: IpcMainInvokeEvent, checker?: (value: unknown) => boolean): void => {
  if (checker && !checker(event)) throw new Error('Untrusted renderer.')
}
const cancelBody = (response: Response): void => {
  try {
    void response.body?.cancel().catch(() => undefined)
  } catch {
    /* Already consumed. */
  }
}

const safeErrorMetadata = (
  error: unknown,
): Partial<Pick<NetworkTestResult, 'requestId' | 'networkRevision' | 'networkStage'>> => {
  if (!(error instanceof ProviderTransportError)) return {}
  const details = error.details
  if (!isRecord(details)) return {}
  return {
    ...(validIdentity(details.requestId) ? { requestId: details.requestId } : {}),
    ...(Number.isSafeInteger(details.networkRevision) && (details.networkRevision as number) >= 0
      ? { networkRevision: details.networkRevision as number }
      : {}),
    ...(['route', 'dns', 'connection', 'request'].includes(details.networkStage as string)
      ? { networkStage: details.networkStage as 'route' | 'dns' | 'connection' | 'request' }
      : {}),
  }
}

/** One deadline also bounds dependencies that do not cooperate with cancellation. */
const withinTest = <T>(operation: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(new Error(signal.reason === 'network_timeout' ? 'network_timeout' : 'network_cancelled'))
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    operation.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })

const directoryUrl = (target: NetworkTestTarget, protocol: NetworkTestDirectoryProtocol): URL => {
  const endpoint = new URL(target.endpoint)
  if (endpoint.protocol !== 'https:' || !endpoint.hostname || endpoint.username || endpoint.password || endpoint.hash) {
    throw new Error('network_target_invalid')
  }
  if (protocol === 'unavailable') return endpoint
  if (protocol === 'openai') return openAiModelsUrl(target.endpoint)
  if (protocol === 'google') {
    const url = googleGeminiModelsUrl(target.endpoint)
    url.searchParams.set('pageSize', '1000')
    return url
  }
  // Same reviewed DashScope first-page route as BailianModelDiscoveryAdapter.
  if (endpoint.search || !['', '/api/v1', '/compatible-mode/v1'].includes(endpoint.pathname.replace(/\/$/u, ''))) {
    throw new Error('network_request_incompatible')
  }
  endpoint.pathname = '/api/v1/models'
  endpoint.searchParams.set('page_no', '1')
  endpoint.searchParams.set('page_size', '100')
  return endpoint
}

const validModelId = (id: unknown): id is string =>
  typeof id === 'string' && Boolean(id.trim()) && id.length <= 1024 && !containsAsciiControl(id)

const validDirectory = (parsed: unknown, protocol: NetworkTestDirectoryProtocol): boolean => {
  if (!isRecord(parsed)) return false
  if (protocol === 'openai') {
    return (
      Array.isArray(parsed.data) &&
      parsed.data.length <= MAX_DIRECTORY_ENTRIES &&
      parsed.data.every((entry) => isRecord(entry) && validModelId(entry.id))
    )
  }
  if (protocol === 'google') {
    return (
      Array.isArray(parsed.models) &&
      parsed.models.length <= 1000 &&
      parsed.models.every(
        (entry) =>
          isRecord(entry) &&
          typeof entry.name === 'string' &&
          entry.name.length <= 1024 &&
          /^models\/[A-Za-z0-9._-]+$/u.test(entry.name),
      ) &&
      (parsed.nextPageToken === undefined ||
        (typeof parsed.nextPageToken === 'string' &&
          parsed.nextPageToken.length <= 512 &&
          !containsAsciiControl(parsed.nextPageToken)))
    )
  }
  if (protocol === 'bailian') {
    const output = parsed.output
    return (
      isRecord(output) &&
      Array.isArray(output.models) &&
      Number.isSafeInteger(output.total) &&
      (output.total as number) >= 0 &&
      output.page_no === 1 &&
      Number.isSafeInteger(output.page_size) &&
      (output.page_size as number) >= 1 &&
      (output.page_size as number) <= 100 &&
      output.models.length <= (output.page_size as number) &&
      output.models.length <= (output.total as number) &&
      (output.models.length > 0 || output.total === 0) &&
      output.models.every((entry) => isRecord(entry) && validModelId(entry.model))
    )
  }
  return false
}

const readDirectory = async (
  response: Response,
  signal: AbortSignal,
  protocol: NetworkTestDirectoryProtocol,
): Promise<void> => {
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]!.trim()
  const length = response.headers.get('content-length')
  if (
    !/^application\/(?:json|[a-z0-9!#$&^_.+-]+\+json)$/iu.test(contentType) ||
    (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_DIRECTORY_BYTES))
  ) {
    cancelBody(response)
    throw new Error('network_directory_invalid')
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error('network_directory_invalid')
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const next = await withinTest(reader.read(), signal)
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_DIRECTORY_BYTES) throw new Error('network_directory_invalid')
      chunks.push(next.value)
    }
    const body = new Uint8Array(bytes)
    let offset = 0
    for (const chunk of chunks) {
      body.set(chunk, offset)
      offset += chunk.byteLength
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
    } catch {
      throw new Error('network_directory_invalid')
    }
    if (!validDirectory(parsed, protocol)) throw new Error('network_directory_invalid')
  } catch (error) {
    // Cleanup itself may hang. Do not leave the settings UI waiting for it.
    try {
      void reader.cancel().catch(() => undefined)
    } catch {
      /* Preserve original error. */
    }
    throw error
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* A cancelled read may still be settling. */
    }
  }
}

const failureReason = (error: unknown, depth = 0): FailureReason => {
  const reasons: readonly FailureReason[] = [
    'network_proxy_unreachable',
    'network_connection',
    'network_proxy_authentication',
    'network_dns',
    'network_fake_ip',
    'network_tls',
    'network_timeout',
    'network_cancelled',
    'network_capacity',
    'network_directory_invalid',
    'network_target_invalid',
    'network_target_forbidden',
    'network_unsupported_proxy',
    'network_provider_authentication',
    'network_provider_forbidden',
    'network_directory_not_available',
    'network_configuration_conflict',
    'network_proxy_credentials_unavailable',
    'network_provider_rate_limited',
    'network_provider_unavailable',
    'network_request_incompatible',
    'network_unknown',
  ]
  if (!error || typeof error !== 'object') return 'network_unknown'
  const entry = error as { messageKey?: unknown; message?: unknown; code?: unknown; name?: unknown; cause?: unknown }
  // A closed classification list crosses IPC; error text and bodies never do.
  for (const key of [entry.messageKey, entry.message]) {
    if (key === 'provider_transport_target_forbidden') return 'network_target_forbidden'
    if (key === 'provider_transport_target_invalid') return 'network_target_invalid'
    if (typeof key === 'string' && reasons.includes(key as FailureReason)) return key as FailureReason
    if (key === 'network_proxy_password_required') return 'network_proxy_authentication'
  }
  if (entry.name === 'AbortError') return 'network_cancelled'
  if (entry.name === 'TimeoutError') return 'network_timeout'
  if (typeof entry.code === 'string') {
    if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL'].includes(entry.code)) return 'network_dns'
    if (/^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE)/u.test(entry.code))
      return 'network_tls'
    if (
      ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(entry.code)
    )
      return 'network_timeout'
  }
  return depth < 4 && entry.cause ? failureReason(entry.cause, depth + 1) : 'network_unknown'
}

export const registerNetworkConfigurationIpc = (dependencies: {
  service: NetworkConfigurationService
  fetchWithNetworkConfiguration: (
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    configuration: NetworkConfiguration,
    proxyCredential?: { username?: string; password?: string },
  ) => Promise<Response>
  resolveTestTarget: (providerInstallationId?: string) => Promise<NetworkTestTarget | undefined>
  isTrustedRenderer?: (value: unknown) => boolean
}): Readonly<{ dispose: () => void }> => {
  const owners = new Map<IpcMainInvokeEvent['sender'], Map<string, TestOwner>>()
  const identityKey = randomBytes(32)
  let activeCount = 0
  let disposed = false
  const channels = Object.values(NETWORK_CONFIGURATION_IPC_CHANNELS)
  for (const channel of channels) ipcMain.removeHandler(channel)

  const frameKey = (event: IpcMainInvokeEvent): string => {
    const frame = event.senderFrame
    if (!frame || event.sender.isDestroyed()) throw new Error('network_test_request_invalid')
    return `${frame.processId}:${frame.routingId}`
  }
  const findOwner = (event: IpcMainInvokeEvent): TestOwner | undefined => owners.get(event.sender)?.get(frameKey(event))
  const createOwner = (event: IpcMainInvokeEvent): TestOwner => {
    const existing = findOwner(event)
    if (existing) return existing
    const key = frameKey(event)
    const sender = event.sender
    const tests = new Map<string, AbortController>()
    const abort = () => {
      for (const controller of tests.values()) controller.abort('network_cancelled')
    }
    const navigate = (
      _event: unknown,
      _url: string,
      inPlace: boolean,
      mainFrame: boolean,
      processId: number,
      routingId: number,
    ) => {
      if (!inPlace && (mainFrame || key === `${processId}:${routingId}`)) abort()
    }
    const owner: TestOwner = {
      sender,
      tests,
      release: () => {
        sender.removeListener('destroyed', abort)
        sender.removeListener('render-process-gone', abort)
        sender.removeListener('did-start-navigation', navigate)
        const frames = owners.get(sender)
        frames?.delete(key)
        if (!frames?.size) owners.delete(sender)
      },
    }
    sender.once('destroyed', abort)
    sender.once('render-process-gone', abort)
    sender.on('did-start-navigation', navigate)
    let frames = owners.get(sender)
    if (!frames) {
      frames = new Map()
      owners.set(sender, frames)
    }
    frames.set(key, owner)
    return owner
  }

  ipcMain.handle(NETWORK_CONFIGURATION_IPC_CHANNELS.get, async (event) => {
    isTrusted(event, dependencies.isTrustedRenderer)
    return dependencies.service.publicDto()
  })
  ipcMain.handle(NETWORK_CONFIGURATION_IPC_CHANNELS.save, async (event, draft) => {
    isTrusted(event, dependencies.isTrustedRenderer)
    return dependencies.service.save(draft)
  })
  ipcMain.handle(NETWORK_CONFIGURATION_IPC_CHANNELS.cancelTest, async (event, testId: unknown) => {
    isTrusted(event, dependencies.isTrustedRenderer)
    if (!validIdentity(testId)) throw new Error('network_test_request_invalid')
    findOwner(event)?.tests.get(testId)?.abort('network_cancelled')
  })
  ipcMain.handle(NETWORK_CONFIGURATION_IPC_CHANNELS.test, async (event, input: unknown): Promise<NetworkTestResult> => {
    isTrusted(event, dependencies.isTrustedRenderer)
    const request = validateRequest(input, dependencies.service)
    const startedAt = Date.now()
    const route = request.draft.mode === 'manual' ? 'proxy' : request.draft.mode === 'direct' ? 'direct' : 'system'
    let directoryProtocol: NetworkTestDirectoryProtocol = 'unavailable'
    let targetHost: string | undefined
    let targetIdentity: string | undefined
    let transportMetadata: MainNetworkResponseMetadata | undefined
    let errorMetadata: ReturnType<typeof safeErrorMetadata> = {}
    const context = () =>
      ({
        testId: request.testId,
        draftRevision: request.draftVersion,
        configurationRevision: request.draft.expectedRevision,
        directoryProtocol,
        ...(request.providerInstallationId ? { providerInstallationId: request.providerInstallationId } : {}),
        useSavedProviderCredential: request.useSavedProviderCredential,
        ...(targetIdentity ? { targetIdentity } : {}),
        route,
        ...transportMetadata,
        ...errorMetadata,
        ...(targetHost ? { targetHost } : {}),
        durationMs: Date.now() - startedAt,
      }) as const
    const fail = (reasonCode: FailureReason, httpStatus?: number): NetworkTestResult => ({
      ...context(),
      status: 'failed',
      reasonCode,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
    })
    if (disposed || activeCount >= MAX_ACTIVE_TESTS) return fail('network_capacity')
    const owner = createOwner(event)
    if (owner.tests.has(request.testId)) throw new Error('network_test_unavailable')
    if (owner.tests.size >= MAX_OWNER_TESTS) return fail('network_capacity')
    const controller = new AbortController()
    owner.tests.set(request.testId, controller)
    activeCount++
    const timer = setTimeout(() => controller.abort('network_timeout'), TEST_TIMEOUT_MS)
    try {
      const draft = await withinTest(dependencies.service.prepareDraft(request.draft), controller.signal)
      const target = await withinTest(dependencies.resolveTestTarget(request.providerInstallationId), controller.signal)
      if (!target) return fail('network_directory_not_available')
      if (
        target.directoryProtocol !== undefined &&
        !['openai', 'google', 'bailian', 'unavailable'].includes(target.directoryProtocol)
      ) {
        return fail('network_request_incompatible')
      }
      directoryProtocol = target.directoryProtocol ?? 'unavailable'
      let endpoint: URL
      try {
        endpoint = directoryUrl(target, directoryProtocol)
      } catch (error) {
        return fail(
          (error instanceof Error && error.message === 'network_request_incompatible') ||
            (error instanceof ProviderModelDiscoveryError &&
              error.reasonCode === 'provider_model_discovery_request_incompatible')
            ? 'network_request_incompatible'
            : 'network_target_invalid',
        )
      }
      targetHost = endpoint.hostname
      const headers = new Headers(request.useSavedProviderCredential ? target.headers : undefined)
      headers.set('Accept', 'application/json')
      targetIdentity = createHmac('sha256', identityKey)
        .update(
          JSON.stringify({
            endpoint: endpoint.toString(),
            headers: [...headers.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')),
            directoryProtocol,
            providerInstallationId: request.providerInstallationId,
            connectionIdentity: target.connectionIdentity,
            configuration: draft.configuration,
            proxyCredential: draft.proxyCredential,
          }),
        )
        .digest('base64url')
      const fetching = dependencies.fetchWithNetworkConfiguration(
        endpoint.toString(),
        {
          method: directoryProtocol === 'unavailable' ? 'HEAD' : 'GET',
          headers,
          redirect: 'error',
          signal: controller.signal,
        },
        draft.configuration,
        draft.proxyCredential,
      )
      // Release a response arriving after cancellation; it must not replace a
      // newer test's state, even when the fetch dependency ignores its signal.
      void fetching.then(
        (response) => {
          if (controller.signal.aborted) cancelBody(response)
        },
        () => undefined,
      )
      const response = await withinTest(fetching, controller.signal)
      transportMetadata = networkResponseMetadata(response)
      if (
        directoryProtocol === 'unavailable' &&
        (response.ok || [301, 302, 303, 307, 308, 400, 404, 405, 422].includes(response.status))
      ) {
        cancelBody(response)
        return {
          ...context(),
          targetHost,
          status: 'passed',
          connectivity: 'connected',
          authentication: 'not_checked',
          directory: 'not_available',
        }
      }
      if (!response.ok) {
        cancelBody(response)
        if (response.status === 401 && !request.useSavedProviderCredential) {
          return {
            ...context(),
            targetHost,
            status: 'passed',
            connectivity: 'connected',
            authentication: 'rejected',
            directory: 'not_checked',
          }
        }
        const reason: FailureReason =
          response.status === 401
            ? 'network_provider_authentication'
            : response.status === 403
              ? 'network_provider_forbidden'
              : response.status === 407
                ? 'network_proxy_authentication'
                : [404, 405].includes(response.status)
                  ? 'network_directory_not_available'
                  : response.status === 429
                    ? 'network_provider_rate_limited'
                    : response.status >= 500
                      ? 'network_provider_unavailable'
                      : [400, 422].includes(response.status)
                        ? 'network_request_incompatible'
                        : 'network_directory_invalid'
        return fail(reason, response.status)
      }
      await readDirectory(response, controller.signal, directoryProtocol)
      if (controller.signal.aborted) throw new Error('network_cancelled')
      // Directory success is not a model generation capability verification.
      return {
        ...context(),
        targetHost,
        status: 'passed',
        connectivity: 'connected',
        authentication:
          request.useSavedProviderCredential &&
          ['authorization', 'x-goog-api-key', 'x-api-key', 'api-key'].some((header) => headers.has(header))
            ? 'accepted'
            : 'not_checked',
        directory: 'valid',
      }
    } catch (error) {
      errorMetadata = safeErrorMetadata(error)
      return fail(
        controller.signal.aborted
          ? controller.signal.reason === 'network_timeout'
            ? 'network_timeout'
            : 'network_cancelled'
          : failureReason(error),
      )
    } finally {
      clearTimeout(timer)
      owner.tests.delete(request.testId)
      activeCount--
      if (!owner.tests.size) owner.release()
    }
  })

  return {
    dispose: () => {
      disposed = true
      for (const frames of [...owners.values()])
        for (const owner of [...frames.values()]) {
          for (const controller of owner.tests.values()) controller.abort('network_cancelled')
          owner.release()
        }
      for (const channel of channels) ipcMain.removeHandler(channel)
    },
  }
}
