import type { InterfaceLanguage } from '@hoodmagic/storage'
import { readCanvasTransferFailure } from '../../features/canvasTransfer/canvasTransferTypes'

const zh = {
  menu: '节点操作',
  convert: '转为生成节点',
  converting: '正在转换…',
  recovering: '正在确认转换结果…',
  recover: '查询并重试',
  check: '查询结果',
  published: '已转为生成节点',
  uncertain: '转换结果尚未确认。',
}
const en: Record<keyof typeof zh, string> = {
  menu: 'Node actions',
  convert: 'Convert to generation node',
  converting: 'Converting…',
  recovering: 'Checking the conversion…',
  recover: 'Check and retry',
  check: 'Check result',
  published: 'Converted to a generation node',
  uncertain: 'The conversion is not confirmed yet.',
}
export const legacyCanvasConversionCopy = (language: InterfaceLanguage): Readonly<Record<keyof typeof zh, string>> =>
  language === 'zh' ? zh : en

const errors: Record<string, readonly [string, string]> = {
  legacy_canvas_save_failed: [
    '画板尚未保存，未执行转换，请重试。',
    'The Canvas could not be saved. Nothing was converted. Try again.',
  ],
  canvas_revision_conflict: ['画板已更新，请重试。', 'The Canvas has changed. Try again.'],
  transfer_target_changed: ['节点所属画板已变化，未执行转换。', 'The node’s Canvas changed. Nothing was converted.'],
  transfer_target_missing: ['节点所属画板已不可用。', 'The node’s Canvas is unavailable.'],
  transfer_legacy_source_unavailable: [
    '无法确认 Chat 来源，旧节点仍保留。',
    'Cannot verify the Chat source. The old node is preserved.',
  ],
  transfer_recipe_unavailable: [
    '历史配方不可用，旧节点仍保留。',
    'The historical recipe is unavailable. The old node is preserved.',
  ],
  transfer_source_missing: [
    '原结果不可用，旧节点仍保留。',
    'The original result is unavailable. The old node is preserved.',
  ],
  transfer_source_owner_missing: [
    '原 Chat 已不可用，旧节点仍保留。',
    'The original Chat is unavailable. The old node is preserved.',
  ],
  transfer_original_missing: ['原件不可用，旧节点仍保留。', 'The original is unavailable. The old node is preserved.'],
  transfer_original_changed: ['原件已变化，旧节点仍保留。', 'The original has changed. The old node is preserved.'],
  transfer_operation_conflict: ['请先查询上次转换结果。', 'Check the previous conversion first.'],
  transfer_bridge_unavailable: [
    '桌面连接不可用，请重新打开应用。',
    'The desktop connection is unavailable. Reopen the app.',
  ],
  runtime_closing: ['应用正在关闭，请重新打开后查询。', 'The app is closing. Reopen it to check the result.'],
}
export function legacyCanvasConversionError(error: unknown, language: InterfaceLanguage): string {
  const failure = readCanvasTransferFailure(error)
  const pair: readonly [string, string] = errors[failure.code] ?? [
    '转换未确认，请查询结果。',
    'The conversion is not confirmed. Check the result.',
  ]
  return pair[language === 'zh' ? 0 : 1]
}
