import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { DiagnosticLatencySummary } from '../../../../shared/ipc/diagnostics'

export const diagnosticCopy = (language: InterfaceLanguage) => {
  const zh = language === 'zh'
  return {
    status: zh ? '基础状态' : 'Status',
    metrics: zh ? '任务与性能 · 本机统计' : 'Tasks & performance · local metrics',
    connections: zh ? '命名服务连接' : 'Named service connections',
    connectionNote: zh ? '凭据已配置不代表连接已验证可用。刷新不会测试供应商。' : 'Configured credentials do not imply a verified connection. Refresh does not test providers.',
    latency: zh ? '延迟详情' : 'Latency details',
    advanced: zh ? '高级诊断' : 'Advanced diagnostics',
    stage: zh ? '阶段' : 'Stage',
    count: zh ? '样本数' : 'Samples',
    average: zh ? '平均 · ms' : 'Average · ms',
    maximum: zh ? '最大 · ms' : 'Maximum · ms',
    noSamples: zh ? '暂无样本' : 'No samples',
    unknown: zh ? '未知 / 暂不可用' : 'Unknown / unavailable',
    active: zh ? '活动任务' : 'Active tasks',
    running: zh ? '运行中' : 'Running',
    queued: zh ? '排队' : 'Queued',
    orphan: zh ? '孤立任务' : 'Orphan tasks',
    terminal: zh ? '终态任务' : 'Terminal tasks',
    heap: zh ? '堆内存 · MiB' : 'Heap · MiB',
    rss: zh ? '进程内存 · MiB' : 'RSS · MiB',
    captured: zh ? '采集时间' : 'Captured',
    started: zh ? '统计开始' : 'Metrics started',
    recovery: zh ? '启动恢复' : 'Startup recovery',
    circuit: zh ? '熔断状态' : 'Circuit state',
    unavailableCircuit: zh ? '未提供状态（不能判断是否正常）' : 'Not exposed (health cannot be determined)',
    cancelled: zh ? '已取消导出；未写入诊断包。' : 'Export cancelled; no diagnostic bundle written.',
    stale: zh ? '刷新失败；以下是上次采集结果。' : 'Refresh failed; showing the previous snapshot.',
    stages: [
      ['queueWait', zh ? '队列等待' : 'Queue wait'],
      ['submit', zh ? '提交' : 'Submission'],
      ['provider', zh ? '供应商响应' : 'Provider'],
      ['materialization', zh ? '结果落盘' : 'Materialization'],
      ['databaseQuery', zh ? '数据库查询' : 'Database query'],
    ] as const,
  }
}

export function diagnosticNumber(value: number | undefined, language: InterfaceLanguage, fractionDigits = 0): string {
  return value !== undefined && Number.isFinite(value) && value >= 0
    ? new Intl.NumberFormat(language === 'zh' ? 'zh-CN' : 'en-US', { maximumFractionDigits: fractionDigits }).format(value)
    : diagnosticCopy(language).unknown
}

export function diagnosticTime(value: string | undefined, language: InterfaceLanguage): string {
  const date = value ? new Date(value) : undefined
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US') : diagnosticCopy(language).unknown
}

export function diagnosticState(value: string, language: InterfaceLanguage): string {
  const zh = language === 'zh'
  const states: Record<string, string> = {
    ok: zh ? '检查通过' : 'Check passed',
    failed: zh ? '失败' : 'Failed',
    unavailable: zh ? '暂不可用（未完成检查）' : 'Unavailable (not checked)',
    completed: zh ? '已完成' : 'Completed',
    not_started: zh ? '未开始' : 'Not started',
    not_exposed: diagnosticCopy(language).unavailableCircuit,
    sqlite: 'SQLite',
    legacy: zh ? '旧版存储' : 'Legacy storage',
    rollback_read_only: zh ? '回退只读' : 'Rollback read-only',
    succeeded: zh ? '成功' : 'Succeeded',
    cancelled: zh ? '已取消' : 'Cancelled',
    interrupted: zh ? '已中断' : 'Interrupted',
    audio: zh ? '音频' : 'Audio',
    image: zh ? '图片' : 'Image',
    text: zh ? '文本' : 'Text',
    video: zh ? '视频' : 'Video',
    main: zh ? '主进程' : 'Main',
    renderer: zh ? '界面进程' : 'Renderer',
    uncaught_exception: zh ? '未捕获异常' : 'Uncaught exception',
    unhandled_rejection: zh ? '未处理的异步错误' : 'Unhandled rejection',
    renderer_error_boundary: zh ? '界面错误边界' : 'Renderer error boundary',
    renderer_window_error: zh ? '界面窗口错误' : 'Renderer window error',
  }
  return states[value] ?? diagnosticCopy(language).unknown
}

/** Count zero means no measurement, not a measured zero-latency result. */
export function diagnosticLatency(summary: DiagnosticLatencySummary, language: InterfaceLanguage) {
  const sampled = Number.isFinite(summary.count) && summary.count > 0
  return {
    count: diagnosticNumber(summary.count, language),
    average: sampled ? diagnosticNumber(summary.averageMs, language, 1) : diagnosticCopy(language).noSamples,
    maximum: sampled ? diagnosticNumber(summary.maxMs, language, 1) : '—',
  }
}
