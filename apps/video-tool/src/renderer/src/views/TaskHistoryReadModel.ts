import { taskHistoryCopy } from '../i18n/features/taskHistory'

/** AppRuntimeState and CanonicalUsagePanel consume this route contract; the legacy history page does not. */
export type TaskHistoryFocusRequest = import('../../../shared/usage/canonicalTaskDetails').CanonicalTaskTarget & Readonly<{ requestId?: string | number }>
type HistoryDetailValue = readonly [label: string, value: string]
const historyRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
/** Only presentation scalars, never a locator, JSON response, credential or content identity. */
const historyScalar = (value: unknown): string | undefined => {
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined
  if (
    typeof value !== 'string' ||
    value.length > 500 ||
    /(?:https?:|file:|data:|sha256:|bearer\s|api[_-]?key|authorization|[a-z]:[\\/]|\\\\)/iu.test(value) ||
    /^\s*[{[]/u.test(value)
  )
    return undefined
  return value.trim() || undefined
}

/** Used by CanonicalTaskDetails on Main's bounded safe output DTO, not by a legacy run/snapshot renderer. */
export const historyOutputFacts = (metadata: unknown, language: 'zh' | 'en'): HistoryDetailValue[] => {
  const c = taskHistoryCopy(language),
    m = historyRecord(metadata),
    video = historyRecord(m.videoInputMediaFacts)
  const width = number(m.displayWidth ?? m.width ?? video.displayWidth ?? video.width)
  const height = number(m.displayHeight ?? m.height ?? video.displayHeight ?? video.height)
  const durationMs = number(m.durationMs)
  const seconds =
    number(m.durationSeconds ?? video.durationSeconds) ?? (durationMs === undefined ? undefined : durationMs / 1000)
  const facts: HistoryDetailValue[] = []
  if (width && height) facts.push([c.actualSize, `${width} × ${height} px`])
  if (seconds !== undefined) facts.push([c.actualDuration, `${Number(seconds.toFixed(3))} ${c.seconds}`])
  const format = historyScalar(m.format ?? m.mimeType)
  if (format) facts.push([c.actualFormat, format])
  for (const [key, label, unit] of [
    ['sampleRate', c.sampleRate, ' Hz'],
    ['channels', c.channels, ''],
    ['sizeBytes', c.bytes, ' B'],
  ] as const) {
    const value = number(m[key])
    if (value !== undefined) facts.push([label, `${value}${unit}`])
  }
  return facts
}

const identity = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= 256 &&
  ![...value].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
  !/[\\/]|^(?:https?|file|data|hoodmagic[^:]*):/iu.test(value)
export const parseTaskHistoryFocusRequest = (value: unknown): TaskHistoryFocusRequest | undefined => {
  const candidate = historyRecord(value)
  if (
    Object.keys(candidate).some(
      (key) => !['workspaceItemId', 'bookId', 'cellId', 'taskId', 'runId', 'attemptId', 'requestId'].includes(key),
    ) ||
    !(identity(candidate.workspaceItemId) && candidate.bookId === undefined && candidate.cellId === undefined || candidate.workspaceItemId === undefined && identity(candidate.bookId) && identity(candidate.cellId)) ||
    (candidate.taskId !== undefined && !identity(candidate.taskId)) ||
    (candidate.runId !== undefined && !identity(candidate.runId)) ||
    (candidate.attemptId !== undefined && !identity(candidate.attemptId))
  )
    return undefined
  return {
    ...(candidate.bookId === undefined ? { workspaceItemId: candidate.workspaceItemId as string } : { bookId: candidate.bookId as string, cellId: candidate.cellId as string }),
    ...(candidate.taskId ? { taskId: candidate.taskId as string } : {}),
    ...(candidate.runId ? { runId: candidate.runId as string } : {}),
    ...(candidate.attemptId ? { attemptId: candidate.attemptId as string } : {}),
    ...((typeof candidate.requestId === 'string' && candidate.requestId.length <= 256) ||
    (typeof candidate.requestId === 'number' && Number.isFinite(candidate.requestId))
      ? { requestId: candidate.requestId as string | number }
      : {}),
  }
}
