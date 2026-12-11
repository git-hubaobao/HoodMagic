import { CREATIVE_ERROR_PREFIX, readCreativeBridgeError } from '../../../../shared/creative/errorBridge'

/** Translate safe errors after the real contextBridge has copied the Error. */
export function creativeErrorMessage(cause: unknown, language: 'zh' | 'en'): string {
  const detail = readCreativeBridgeError(cause)
  if (detail) return language === 'zh' ? detail.messageZh : detail.messageEn
  let current = cause
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const value = current as { assistantError?: { messageZh?: unknown; messageEn?: unknown }; cause?: unknown }
    const message = language === 'zh' ? value.assistantError?.messageZh : value.assistantError?.messageEn
    if (typeof message === 'string' && message) return message
    current = value.cause
  }
  // Unstructured exceptions can include IPC method names, paths and runtime
  // payloads. Only intentional local UI strings bypass the safe domain DTO.
  if (typeof cause === 'string' && !cause.startsWith(CREATIVE_ERROR_PREFIX) && !/Error invoking remote method|ipcRenderer|hoodmagic:/u.test(cause)) return cause
  return language === 'zh' ? '操作未完成，草稿已保留。' : 'The operation did not complete. Your draft is preserved.'
}
