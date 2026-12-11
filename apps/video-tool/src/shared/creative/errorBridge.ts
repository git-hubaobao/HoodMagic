import type { CreativeAssistantError } from './assistant'

// Electron contextBridge copies Error.message but drops custom Error fields.
// Carry only the safe product DTO, never the underlying IPC/runtime exception.
// This is presentation metadata; lifecycle, retry and authorization use Main state.
export const CREATIVE_ERROR_PREFIX = 'hoodmagic_creative_error:'
const scopes = new Set(['runtime', 'model', 'session', 'input', 'permission'])
const actions = new Set(['install_runtime', 'choose_model', 'test_model', 'open_settings', 'review_operation'])

function safeDetail(value: unknown): CreativeAssistantError | undefined {
  if (!value || typeof value !== 'object') return undefined
  const detail = value as Record<string, unknown>
  if (typeof detail.code !== 'string' || !/^[a-z][a-z0-9_]{0,99}$/u.test(detail.code)
    || typeof detail.messageZh !== 'string' || !detail.messageZh || detail.messageZh.length > 2000
    || typeof detail.messageEn !== 'string' || !detail.messageEn || detail.messageEn.length > 2000
    || typeof detail.retryable !== 'boolean' || typeof detail.scope !== 'string' || !scopes.has(detail.scope)
    || (detail.action !== undefined && (typeof detail.action !== 'string' || !actions.has(detail.action)))) return undefined
  return {
    code: detail.code, messageZh: detail.messageZh, messageEn: detail.messageEn,
    retryable: detail.retryable, scope: detail.scope as CreativeAssistantError['scope'],
    ...(detail.action === undefined ? {} : { action: detail.action as NonNullable<CreativeAssistantError['action']> }),
  }
}

export function creativeBridgeError(detail: CreativeAssistantError): Error {
  const safe = safeDetail(detail) ?? {
    code: 'assistant_operation_failed', messageZh: '操作未完成，草稿已保留。',
    messageEn: 'The operation did not complete. Your draft is preserved.', retryable: false, scope: 'input' as const,
  }
  return Object.assign(new Error(CREATIVE_ERROR_PREFIX + JSON.stringify(safe)), { assistantError: safe })
}

export function readCreativeBridgeError(cause: unknown): CreativeAssistantError | undefined {
  let current = cause
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const value = current as { assistantError?: unknown; message?: unknown; cause?: unknown }
    const direct = safeDetail(value.assistantError)
    if (direct) return direct
    if (typeof value.message === 'string' && value.message.startsWith(CREATIVE_ERROR_PREFIX) && value.message.length <= 13000) {
      try { return safeDetail(JSON.parse(value.message.slice(CREATIVE_ERROR_PREFIX.length))) } catch { return undefined }
    }
    current = value.cause
  }
  return undefined
}
