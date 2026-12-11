import type { CanonicalUsageRecord } from '../../../../shared/usage/canonicalUsageTypes'

/** Only actual output facts from Main; request parameters and token metrics are not fallback facts. */
export function taskOutputSummary(record: Pick<CanonicalUsageRecord, 'mediaKind' | 'status' | 'outputs'>, language: 'zh' | 'en'): string {
  const zh = language === 'zh'
  const outputs = record.outputs?.filter(output => output.state !== 'pending' && output.state !== 'unavailable') ?? []
  if (!outputs.length) {
    if (record.status === 'failed') return zh ? '失败 · 暂无输出' : 'Failed · No output'
    if (['queued', 'running', 'accepted', 'submission_unknown'].includes(record.status)) return zh ? '处理中' : 'Processing'
    return record.outputs === undefined ? (zh ? '输出信息待提供' : 'Output details unavailable') : (zh ? '暂无输出' : 'No output')
  }
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 2 })
  const parts: string[] = []
  if (record.mediaKind === 'image') parts.push(zh ? `${outputs.length} 张` : `${outputs.length} ${outputs.length === 1 ? 'image' : 'images'}`)
  const durations = outputs.map(output => output.durationSeconds).filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)
  if ((record.mediaKind === 'video' || record.mediaKind === 'audio') && durations.length === outputs.length) {
    parts.push(`${format.format(durations.reduce((total, duration) => total + duration, 0))} ${zh ? '秒' : 's'}`)
  }
  const sizes = [...new Set(outputs.flatMap(output => output.width && output.height && output.width > 0 && output.height > 0 ? [`${output.width}×${output.height}`] : []))]
  if (sizes.length === 1 && outputs.every(output => output.width && output.height)) parts.push(sizes[0]!)
  else if (sizes.length > 1) parts.push(zh ? '多种尺寸' : 'Mixed sizes')
  const formats = [...new Set(outputs.flatMap(output => output.format ? [output.format.toUpperCase()] : []))]
  if (formats.length) parts.push(formats.join('/'))
  if (!parts.length) parts.push(zh ? '已有输出' : 'Output available')
  if (outputs.some(output => output.state === 'missing' || output.state === 'save_failed')) parts.push(zh ? '原件待恢复' : 'Original needs recovery')
  return parts.join(' · ')
}
