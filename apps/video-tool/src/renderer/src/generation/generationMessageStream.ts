import type { ImageTask } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'

import { formatDate, formatMessage, formatNumber, getCopy, localeForLanguage } from '../i18n'
import type { ChatGenerationTimelineEntry } from './generationTimeline'

export type GenerationDateGroup = Readonly<{
  key: string
  label: string
  entries: readonly ChatGenerationTimelineEntry[]
}>

export type GenerationScrollMetrics = Readonly<{
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}>

const parsedTimestamp = (createdAt: string): number | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(createdAt)) {
    return undefined
  }
  const timestamp = Date.parse(createdAt)
  if (!Number.isFinite(timestamp)) return undefined
  return new Date(timestamp).toISOString() === createdAt ? timestamp : undefined
}

const compareCodePoints = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

const compareEntriesOldestFirst = (
  left: ChatGenerationTimelineEntry,
  right: ChatGenerationTimelineEntry,
): number => {
  const leftTime = parsedTimestamp(left.createdAt)
  const rightTime = parsedTimestamp(right.createdAt)

  if (leftTime !== undefined && rightTime === undefined) return -1
  if (leftTime === undefined && rightTime !== undefined) return 1
  if (leftTime !== undefined && rightTime !== undefined && leftTime !== rightTime) {
    return leftTime - rightTime
  }

  return compareCodePoints(left.kind, right.kind) || compareCodePoints(left.id, right.id)
}

const localDateKey = (timestamp: number): string => {
  const date = new Date(timestamp)
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export const buildGenerationDateGroups = (
  entries: readonly ChatGenerationTimelineEntry[],
  language: InterfaceLanguage,
): GenerationDateGroup[] => {
  const groups = new Map<string, { label: string; entries: ChatGenerationTimelineEntry[] }>()
  const copy = getCopy(language).generate.messageStream

  for (const entry of [...entries].sort(compareEntriesOldestFirst)) {
    const timestamp = parsedTimestamp(entry.createdAt)
    const key = timestamp === undefined ? 'unknown' : localDateKey(timestamp)
    const label = timestamp === undefined ? copy.unknownDate : formatDate(entry.createdAt, language)
    const current = groups.get(key)
    if (current) current.entries.push(entry)
    else groups.set(key, { label, entries: [entry] })
  }

  return [...groups].map(([key, group]) => ({
    key,
    label: group.label,
    entries: group.entries,
  }))
}

export const formatGenerationEntryTime = (createdAt: string, language: InterfaceLanguage): string => {
  const timestamp = parsedTimestamp(createdAt)
  if (timestamp === undefined) return '-'
  return new Intl.DateTimeFormat(localeForLanguage(language), {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp))
}

export const imageGenerationMetadata = (task: ImageTask, language: InterfaceLanguage): string[] => {
  const copy = getCopy(language).generate.messageStream
  return [
    task.request.upstreamModelSnapshot,
    task.request.generationMode === 'video_to_image' ? language === 'zh' ? '视频生图' : 'Video to image' : '',
    task.request.parameterSelection?.aspectRatio && task.request.parameterSelection?.aspectRatio !== 'smart'
      ? task.request.parameterSelection?.aspectRatio
      : '',
    task.request.parameterSelection?.resolutionTier?.toUpperCase() ?? '',
    copy.quality[task.request.quality],
    task.request.outputFormat.toUpperCase(),
    formatMessage(copy.imageCount, { count: formatNumber(task.request.count, language) }),
  ].filter((value) => value.trim().length > 0)
}

export const videoGenerationMetadata = (task: VideoTask, language: InterfaceLanguage): string[] => {
  const copy = getCopy(language).generate.messageStream
  const request = task.request
  const model = task.upstreamModel ?? request?.model ?? task.model
  return [
    model,
    request && Number.isFinite(request.duration)
      ? formatMessage(copy.durationSeconds, {
          count: formatNumber(request.duration, language),
        })
      : undefined,
    request?.ratio,
    request?.resolution,
    request ? (request.generateAudio ? copy.audioOn : copy.audioOff) : undefined,
  ].filter((value): value is string => value !== undefined && value.trim().length > 0)
}

export const isTerminalImageTask = (task: ImageTask): boolean => task.status !== 'queued' && task.status !== 'running'

export const isTerminalVideoTask = (task: VideoTask): boolean => task.status !== 'queued' && task.status !== 'running'

export const isNearGenerationBottom = (
  { scrollTop, clientHeight, scrollHeight }: GenerationScrollMetrics,
  threshold = 96,
): boolean => scrollHeight - clientHeight - scrollTop <= threshold
