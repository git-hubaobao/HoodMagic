import type { InterfaceLanguage } from '@hoodmagic/storage'
import { readCanvasTransferFailure } from '../../features/canvasTransfer/canvasTransferTypes'

const zh = {
  title: '添加到画板', target: '目标画板', chooseTarget: '选择已有画板', newCanvas: '新建画板',
  rootFolder: '根目录', sameName: '同名 {number}',
  name: '画板名称', namePlaceholder: '输入画板名称', empty: '暂无可用画板，可以新建一个。',
  loading: '正在读取画板…', retry: '重试', adding: '正在添加…', recovering: '正在确认结果…',
  recover: '查询并重试', check: '查询结果', cancel: '取消', close: '关闭', openCanvas: '打开画板',
  opening: '正在打开…', added: '已添加到「{title}」', pending: '添加结果尚未确认。',
  pendingHint: '请先确认这次添加的结果，再发起新的添加。', continue: '继续确认',
  image: '图片', video: '视频', audio: '音频', speech: '语音', music: '音乐', video_to_sound: '视频转音效', text_to_sound: '文本转音效',
  imageResult: '图片结果', videoResult: '视频结果', audioResult: '音频结果',
} as const
const en: Record<keyof typeof zh, string> = {
  title: 'Add to Canvas', target: 'Target Canvas', chooseTarget: 'Choose an existing Canvas', newCanvas: 'New Canvas',
  rootFolder: 'Root', sameName: 'Same name {number}',
  name: 'Canvas name', namePlaceholder: 'Enter a Canvas name', empty: 'No available Canvases. Create a new one.',
  loading: 'Loading Canvases…', retry: 'Retry', adding: 'Adding…', recovering: 'Checking the result…',
  recover: 'Check and retry', check: 'Check result', cancel: 'Cancel', close: 'Close', openCanvas: 'Open Canvas',
  opening: 'Opening…', added: 'Added to “{title}”', pending: 'The addition is not confirmed yet.',
  pendingHint: 'Confirm this addition before starting another.', continue: 'Continue',
  image: 'Image', video: 'Video', audio: 'Audio', speech: 'Speech', music: 'Music', video_to_sound: 'Video to sound', text_to_sound: 'Text to sound',
  imageResult: 'Image result', videoResult: 'Video result', audioResult: 'Audio result',
}
export const canvasTransferCopy = (language: InterfaceLanguage): Readonly<Record<keyof typeof zh, string>> =>
  language === 'zh' ? zh : en

// Only reviewed, reader-facing messages leave this boundary. Never use Error.message.
const errors: Record<string, readonly [string, string]> = {
  transfer_targets_unavailable: ['画板列表读取失败，请重试。', 'Could not load Canvases. Try again.'],
  transfer_target_required: ['请选择目标画板。', 'Choose a target Canvas.'],
  transfer_title_required: ['请输入画板名称。', 'Enter a Canvas name.'],
  transfer_title_invalid: ['名称最多 120 个字符，不能包含换行。', 'Use up to 120 characters without line breaks.'],
  transfer_revision_conflict: ['画板已更新，请重试。', 'The Canvas has changed. Try again.'],
  graph_revision_conflict: ['画板已更新，请重试。', 'The Canvas has changed. Try again.'],
  canvas_revision_conflict: ['画板已更新，请重试。', 'The Canvas has changed. Try again.'],
  transfer_target_missing: ['目标画板已不可用，请重新选择。', 'The target Canvas is unavailable. Choose another.'],
  transfer_target_unavailable: ['目标画板已不可用，请重新选择。', 'The target Canvas is unavailable. Choose another.'],
  transfer_source_missing: ['原结果已不可用，请在任务历史中检查。', 'The original result is unavailable. Check task history.'],
  transfer_original_missing: ['原件读取失败，请在任务历史中检查。', 'Could not read the original. Check task history.'],
  transfer_recipe_missing: ['历史配方不可用，请在任务历史中检查。', 'The historical recipe is unavailable. Check task history.'],
  transfer_recipe_unavailable: ['历史配方不可用，请在任务历史中检查。', 'The historical recipe is unavailable. Check task history.'],
  transfer_source_owner_missing: ['原聊天项目已不可用，请在任务历史中检查。', 'The original Chat is unavailable. Check task history.'],
  transfer_original_changed: ['原件已变化，请重新选择结果。', 'The original has changed. Select the result again.'],
  source_changed: ['原结果已变化，请重新选择。', 'The original result has changed. Select it again.'],
  content_missing: ['原件已不可用，请在任务历史中检查。', 'The original is unavailable. Check task history.'],
  content_integrity_failed: ['原件读取失败，请在任务历史中检查。', 'Could not read the original. Check task history.'],
  transfer_target_invalid: ['目标画板已不可用，请重新选择。', 'The target Canvas is unavailable. Choose another.'],
  transfer_target_changed: ['目标画板已变化，请重新选择。', 'The target Canvas has changed. Choose it again.'],
  transfer_source_invalid: ['无法确认此结果的来源，请在任务历史中检查。', 'Could not verify the result’s source. Check task history.'],
  transfer_source_ambiguous: ['无法确认要添加的结果，请重新选择。', 'Could not identify the result. Select it again.'],
  transfer_storage_unavailable: ['本地存储暂不可用，请稍后重试。', 'Local storage is unavailable. Try again later.'],
  transfer_request_invalid: ['无法添加此结果，请重新选择结果与画板。', 'Cannot add this result. Select the result and Canvas again.'],
  transfer_operation_conflict: ['请先确认上次添加的结果。', 'Confirm the previous addition first.'],
  transfer_operation_unknown: ['添加结果尚未确认，请查询并重试。', 'The addition is not confirmed. Check and retry.'],
  transfer_recovery_pending: ['上次添加正在恢复，请稍后查询。', 'The previous addition is recovering. Check again shortly.'],
  transfer_prepared_invalid: ['添加暂时无法完成，请查询结果。', 'The addition cannot finish yet. Check the result.'],
  transfer_receipt_invalid: ['添加结果尚未确认，请查询结果。', 'The addition is not confirmed. Check the result.'],
  transfer_identity_unconfirmed: ['添加结果尚未确认，请查询结果。', 'The addition is not confirmed. Check the result.'],
  runtime_closing: ['应用正在关闭，请重新打开后查询结果。', 'The app is closing. Reopen it to check the result.'],
  transfer_reply_invalid: ['添加结果尚未确认，请查询结果。', 'The addition is not confirmed. Check the result.'],
  transfer_outcome_unknown: ['添加结果尚未确认，请查询并重试。', 'The addition is not confirmed. Check and retry.'],
  transfer_publish_failed: ['添加未完成，请重试。', 'The addition did not finish. Try again.'],
  transfer_bridge_unavailable: ['桌面连接不可用，请重新打开应用。', 'The desktop connection is unavailable. Reopen the app.'],
  transfer_open_failed: ['画板暂时无法打开，已添加的结果仍保留。', 'Could not open the Canvas. The added result is preserved.'],
}
export function canvasTransferErrorMessage(error: unknown, language: InterfaceLanguage, pending = false): string {
  const failure = readCanvasTransferFailure(error)
  const pendingPair = pending && failure.code === 'transfer_target_changed' ? [
    '目标画板已变化，请先查询这次添加的结果。',
    'The target Canvas changed. Check this addition’s result first.',
  ] : pending && ['transfer_target_missing', 'transfer_target_invalid', 'transfer_target_unavailable'].includes(failure.code) ? [
    '目标画板不可用，请先查询这次添加的结果。',
    'The target Canvas is unavailable. Check this addition’s result first.',
  ] : undefined
  const pair = pendingPair ?? (Object.hasOwn(errors, failure.code) ? errors[failure.code] : undefined) ?? [
    '添加未完成，请检查原结果和目标画板后重试。',
    'The addition did not finish. Check the original result and target Canvas, then retry.',
  ]
  return pair[language === 'zh' ? 0 : 1]!
}
