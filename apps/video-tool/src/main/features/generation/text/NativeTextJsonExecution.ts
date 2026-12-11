import { createHash } from 'node:crypto'
import type { GenerationTextDiagnostic } from '@hoodmagic/generation-core'
import type { ProviderHttpClient, ProviderHttpRequest, ProviderHttpResponse, ProviderHttpTimeoutPolicy } from '@hoodmagic/video-core'

export type NativeTextJsonExecutionOptions = Readonly<{
  timeoutMs?: number
  timeouts?: Partial<ProviderHttpTimeoutPolicy>
  maxResponseBytes?: number
}>

type NativeTextErrorCode = 'native_text_provider_error' | 'native_text_incomplete' |
  'native_text_output_unsupported' | 'native_text_no_visible_content' | 'native_text_payload_invalid'

/** Only observed, explicit provider outcomes receive a terminal kind. */
export function failNativeText(
  code: NativeTextErrorCode,
  message: string,
  terminalKind?: GenerationTextDiagnostic['terminalKind'],
): never {
  throw Object.assign(new Error(message), { code, ...(terminalKind ? { nativeTextTerminalKind: terminalKind } : {}) })
}

export const assertNativeTextFinish = (
  reason: unknown,
  completed: readonly string[],
  message: string,
  incomplete: readonly string[] = [],
  unsupported: readonly string[] = [],
  refused: readonly string[] = [],
): void => {
  if (typeof reason === 'string' && completed.includes(reason)) return
  if (typeof reason === 'string' && incomplete.includes(reason)) failNativeText('native_text_incomplete', message, 'incomplete')
  if (typeof reason === 'string' && unsupported.includes(reason)) failNativeText('native_text_output_unsupported', message, 'unsupported')
  if (typeof reason === 'string' && refused.includes(reason)) failNativeText('native_text_provider_error', message, 'refused')
  failNativeText('native_text_payload_invalid', message)
}

export const assertNativeTextGoogleBlockReason = (reason: unknown): void => {
  if (reason === undefined || reason === null || reason === '' || reason === 'BLOCK_REASON_UNSPECIFIED') return
  if (typeof reason === 'string' && ['SAFETY', 'OTHER', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'IMAGE_SAFETY'].includes(reason))
    failNativeText('native_text_provider_error', 'Google text is incomplete or blocked.', 'refused')
  failNativeText('native_text_payload_invalid', 'Google text returned an unrecognized block reason.')
}

const safeId = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(value) ? value : undefined

/** Buffered native JSON keeps its reviewed wire protocol; it is never converted to SSE.
 * For this transport firstEventMs means first body byte, and streamIdleMs means
 * body-byte inactivity. A valid provider terminal is known only after JSON parsing.
 */
export const executeNativeTextJson = async <T>(input: Readonly<{
  request: Omit<ProviderHttpRequest, 'timeoutMs' | 'timeouts' | 'maxResponseBytes' | 'expectedContent'>
  protocol: GenerationTextDiagnostic['protocol']
  client: ProviderHttpClient
  onSubmission: () => void
  options?: NativeTextJsonExecutionOptions | undefined
  parse: (payload: Record<string, unknown>, response: ProviderHttpResponse) => Promise<T> | T
}>): Promise<T> => {
  input.request.signal?.throwIfAborted()
  const startedAt = Date.now()
  const options = input.options ?? {}
  let response: ProviderHttpResponse | undefined
  let payloadRequestId: string | undefined
  try {
    input.onSubmission()
    response = await input.client.request({
      ...input.request,
      expectedContent: 'json',
      timeoutMs: options.timeoutMs ?? 600_000,
      timeouts: {
        responseHeadersMs: options.timeoutMs ?? 120_000,
        firstEventMs: options.timeoutMs ?? 120_000,
        streamIdleMs: options.timeoutMs ?? 120_000,
        totalMs: options.timeoutMs ?? 600_000,
        ...options.timeouts,
      },
      maxResponseBytes: options.maxResponseBytes ?? 2 * 1024 * 1024,
    })
    if (response.status < 200 || response.status >= 300) {
      throw Object.assign(new Error('Text request failed; no protocol fallback or automatic resubmission.'), {
        code: 'http', status: response.status,
      })
    }
    let payload: unknown
    try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body)) }
    catch { return failNativeText('native_text_payload_invalid', 'Text provider returned invalid JSON.') }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return failNativeText('native_text_payload_invalid', 'Text provider returned an invalid JSON object.')
    const root = payload as Record<string, unknown>
    payloadRequestId = safeId(root.responseId) ?? safeId(root.request_id) ?? safeId(root.id)
    return await input.parse(root, response)
  } catch (error) {
    // Rejected fetch implementations may throw strings or plain objects. Retain
    // only closed transport facts; never turn their arbitrary payload into a DTO.
    const source = error && typeof error === 'object' ? error as Record<string, unknown> : undefined
    const sourceDetails = source?.details && typeof source.details === 'object' ? source.details as Record<string, unknown> : undefined
    const sourceDiagnostic = source?.diagnostic && typeof source.diagnostic === 'object' ? source.diagnostic as Record<string, unknown> : undefined
    const sourceTimeoutStage = sourceDetails?.timeoutStage
    const sourceStatus = source?.status ?? sourceDiagnostic?.httpStatus
    const failure = error instanceof Error ? error : Object.assign(new Error('Text provider execution ended without a valid result.'), {
      code: ['http', 'CANCELED', 'PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'PROVIDER_PROTOCOL_ERROR'].includes(String(source?.code))
        ? source!.code : 'native_text_payload_invalid',
      ...(typeof sourceStatus === 'number' && Number.isInteger(sourceStatus) && sourceStatus >= 100 && sourceStatus <= 599 ? { status: sourceStatus } : {}),
      ...(['request_headers', 'first_event', 'stream_idle', 'total'].includes(String(sourceTimeoutStage)) ? { details: { timeoutStage: sourceTimeoutStage } } : {}),
      ...(safeId(source?.providerRequestId) ? { providerRequestId: safeId(source?.providerRequestId) } : {}),
    })
    {
      const transport = failure as Error & {
        status?: number; details?: { timeoutStage?: unknown }; diagnostic?: { httpStatus?: number }
        providerRequestId?: unknown; requestId?: unknown; nativeTextTerminalKind?: GenerationTextDiagnostic['terminalKind']
      }
      const timeoutStage = transport.details?.timeoutStage
      const status = response?.status ?? transport.diagnostic?.httpStatus ?? transport.status
      const stage = ['request_headers', 'first_event', 'stream_idle', 'total'].includes(String(timeoutStage))
        ? timeoutStage as 'request_headers' | 'first_event' | 'stream_idle' | 'total'
        : response ? 'protocol' : status === undefined ? 'request_headers' : 'first_event'
      const requestId = safeId(response?.providerRequestId) ?? safeId(transport.providerRequestId) ??
        safeId(transport.requestId) ?? payloadRequestId
      const correlationId = input.request.correlationId
      const terminalKind = ['completed', 'incomplete', 'failed', 'refused', 'unsupported'].includes(String(transport.nativeTextTerminalKind))
        ? transport.nativeTextTerminalKind : undefined
      Object.assign(failure, { textDiagnostic: {
        diagnosticId: safeId(correlationId) ?? `text:${createHash('sha256').update(correlationId).digest('hex')}`,
        stage, protocol: input.protocol, terminal: terminalKind !== undefined,
        ...(terminalKind ? { terminalKind } : {}),
        ...(Number.isInteger(status) && status! >= 100 && status! <= 599 ? { httpStatus: status } : {}),
        // An interrupted buffered request does not expose partial-byte counts.
        ...(response ? { receivedBytes: response.body.byteLength } : {}),
        elapsedMs: Math.max(0, Date.now() - startedAt),
        sawResponse: response !== undefined || status !== undefined,
        ...(requestId ? { providerRequestId: requestId } : {}),
      } satisfies GenerationTextDiagnostic })
    }
    throw failure
  }
}
