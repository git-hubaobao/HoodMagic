import type { CanonicalUsageRecord } from '../../../../shared/usage/canonicalUsageTypes'

export const usageLabels = (language: 'zh' | 'en') => language === 'zh' ? {
  updateIncomplete: '更新未完成；当前记录可能不完整，请使用页头刷新重试。', incompleteEmpty: '尚无可显示的有效记录；历史更新未完成。', lastUpdated: '最近完整更新', diagnostics: '读取诊断', incompleteHint: (count: number) => count ? `${count} 条记录或回执待修复。` : '请检查存储后重试。', noMatch: '没有匹配当前筛选的记录',
  unsavedSettings: '请先保存或放弃其他设置页的修改，再返回任务来源。', tasksTitle: '任务', tasksSubtitle: '查看所有生成记录，返回原始 Chat 或画板', search: '搜索模型、服务商或任务编号', media: '媒体', source: '来源', status: '任务状态', all: '全部', model: '模型配置 ID', connection: '连接 ID', workspace: '所属项目', from: '开始日期', through: '结束日期', timezone: '时区', filter: '应用筛选', reset: '重置', refresh: '刷新', loading: '正在读取记录…', empty: '还没有生成记录', unavailable: '记录暂时无法读取；原始数据没有被清空。', changed: '记录已更新，请刷新后继续翻页。', previous: '上一页', next: '下一页', locate: '返回来源', deleted: '来源已删除', unresolved: '来源未能确认', failed: '失败', succeeded: '完成', cancelled: '已取消', interrupted: '已中断', active: '进行中', accepted: '已接收', close: '收起', page: '页', count: '条记录', invalidDate: '请检查日期范围和时区。', sourceError: '无法打开来源，当前工作项目保持不变。', kinds: { text: '文本', image: '图片', video: '视频', audio: '音频' },
} : {
  updateIncomplete: 'Update incomplete. Records may be incomplete; retry with the page refresh.', incompleteEmpty: 'No valid records are available yet; history update is incomplete.', lastUpdated: 'Last complete update', diagnostics: 'Read diagnostics', incompleteHint: (count: number) => count ? `${count} records or receipts need repair.` : 'Check storage and retry.', noMatch: 'No records match the current filters',
  unsavedSettings: 'Save or discard changes on the other settings pages before returning to the source.', tasksTitle: 'Tasks', tasksSubtitle: 'All generation attempts, linked to their original Chat or Canvas', search: 'Search model, provider or attempt ID', media: 'Media', source: 'Source', status: 'Task status', all: 'All', model: 'Model configuration ID', connection: 'Connection ID', workspace: 'Project', from: 'From date', through: 'Through date', timezone: 'Timezone', filter: 'Apply filters', reset: 'Reset', refresh: 'Refresh', loading: 'Reading history…', empty: 'No generation attempts yet', unavailable: 'History is temporarily unavailable. Original data has not been cleared.', changed: 'History changed. Refresh before continuing to the next page.', previous: 'Previous', next: 'Next', locate: 'Return to source', deleted: 'Source deleted', unresolved: 'Source unresolved', failed: 'Failed', succeeded: 'Completed', cancelled: 'Cancelled', interrupted: 'Interrupted', active: 'In progress', accepted: 'Accepted', close: 'Collapse', page: 'Page', count: 'records', invalidDate: 'Check the date range and timezone.', sourceError: 'The source could not be opened. Your current project is unchanged.', kinds: { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio' },
}
export function usageStatusLabel(record: Pick<CanonicalUsageRecord, 'status'>, language: 'zh' | 'en'): string {
  const copy = usageLabels(language)
  switch (record.status) {
    case 'submission_unknown': return language === 'zh' ? '提交结果待确认' : 'Submission unknown'
    case 'accepted': return copy.accepted
    case 'succeeded': return copy.succeeded
    case 'failed': return copy.failed
    case 'cancelled': return copy.cancelled
    case 'interrupted': return copy.interrupted
    default: return copy.active
  }
}
/** Auxiliary task labels are explicit; they are never presented as final audio. */
export function usageOperationLabel(record: Pick<CanonicalUsageRecord, 'operation' | 'mediaKind'>, language: 'zh' | 'en'): string {
  const labels: Record<string, readonly [string, string]> = {
    video_to_image: ['视频生图','Video to image'],
    chat_audio_lyrics: ['歌词生成', 'Lyrics generation'],
    canvas_audio_lyrics: ['歌词生成', 'Lyrics generation'],
    canvas_audio_cover: ['Cover 预处理', 'Cover preprocessing'],
    chat_audio_cover: ['Cover 预处理', 'Cover preprocessing'],
    kling_element_create: ['主体创建', 'Element creation'],
  kling_element_delete: ['远端主体删除', 'Remote element deletion'],
  animate_anyone_template_create: ['动作模板创建', 'Motion template creation'],
  voice_clone: ['音色创建', 'Voice creation'],
    voice_design: ['音色设计', 'Voice design'],
  }
  return labels[record.operation]?.[language === 'zh' ? 0 : 1] ?? usageLabels(language).kinds[record.mediaKind]
}
export function usageSourceLabel(record: CanonicalUsageRecord, labels: ReadonlyMap<string, string>, language: 'zh' | 'en'): string {
  if (record.owner?.kind === 'storyboard') return `${language === 'zh' ? '分镜本' : 'Storyboard'} · ${record.owner.bookId} · ${record.owner.cellId}`
  const workspace = record.owner?.workspaceItemId ?? record.auxiliaryWorkspaceItemId
  if (workspace) return labels.get(workspace) ?? workspace
  if ((record.operation === 'voice_clone' || record.operation === 'voice_design') && record.connectionId) return `${language === 'zh' ? '连接音色资源' : 'Connection voice resource'} · ${record.connectionId}`
  return usageLabels(language).unresolved
}
