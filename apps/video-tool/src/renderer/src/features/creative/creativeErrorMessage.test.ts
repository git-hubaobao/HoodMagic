import { expect, it } from 'vitest'
import { creativeErrorMessage } from './creativeErrorMessage'
import { creativeBridgeError, readCreativeBridgeError } from '../../../../shared/creative/errorBridge'

it('selects one structured error locale while preserving the original error and detail', () => {
  const detail = { code: 'receipt_unknown', messageZh: '执行结果待核对。', messageEn: 'Reconcile the execution outcome.', action: 'reconcile' }
  const error = Object.assign(new Error(`${detail.messageZh} / ${detail.messageEn}`), { assistantError: detail })
  expect(creativeErrorMessage(error, 'zh')).toBe(detail.messageZh)
  expect(creativeErrorMessage(error, 'en')).toBe(detail.messageEn)
  expect(error.assistantError).toBe(detail)
  expect(creativeErrorMessage(new Error('Outer error', { cause: error }), 'zh')).toBe(detail.messageZh)
})

it('keeps intentional UI strings while hiding unstructured transport exception details', () => {
  expect(creativeErrorMessage('项目文档暂不可读，请刷新后重试。', 'zh')).toBe('项目文档暂不可读，请刷新后重试。')
  expect(creativeErrorMessage(new Error('Error invoking remote method hoodmagic:private at C:/private/file'), 'en')).toBe('The operation did not complete. Your draft is preserved.')
  expect(creativeErrorMessage(new Error('Cannot read project/object'), 'zh')).toBe('操作未完成，草稿已保留。')
})

it('recovers both locales and error classification after contextBridge drops custom Error properties', () => {
  const detail = { code: 'runtime_network_failed', messageZh: '下载连接失败，请重试。', messageEn: 'Download failed. Retry installation.', scope: 'runtime' as const, retryable: true, action: 'install_runtime' as const }
  const serialized = new Error(creativeBridgeError({ ...detail, runtimePayload: { secret: 'must not cross bridge' } } as typeof detail).message)
  expect(serialized).not.toHaveProperty('assistantError')
  expect(readCreativeBridgeError(serialized)).toEqual(detail)
  expect(creativeErrorMessage(serialized, 'zh')).toBe(detail.messageZh)
  expect(creativeErrorMessage(serialized, 'en')).toBe(detail.messageEn)
  expect(serialized.message).not.toContain('runtimePayload')
  expect(serialized.message).not.toContain('must not cross bridge')
  expect(creativeErrorMessage(new Error('hoodmagic_creative_error:{broken'), 'zh')).toBe('操作未完成，草稿已保留。')
})
