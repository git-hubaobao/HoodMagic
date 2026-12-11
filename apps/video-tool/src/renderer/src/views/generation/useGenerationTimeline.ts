const scrollPositions = new Map<string, number>()
import type { ImageTask } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetItem, VideoTask } from '@hoodmagic/video-core'
import { isVideoGenerationAsset } from '@hoodmagic/video-core'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { buildGenerationDateGroups, isNearGenerationBottom } from '../../generation/generationMessageStream'
import type { ChatGenerationTimelineEntry } from '../../generation/generationTimeline'
import { mergeGenerationTimeline } from '../../generation/generationTimeline'

export function useGenerationTimeline({
  entries,
  loading = false,
  workspaceItemId,
  assetSearch,
  assets,
  tasks,
  imageTasks,
  language,
}: Readonly<{
  loading?: boolean
  entries?: readonly ChatGenerationTimelineEntry[]
  workspaceItemId?: string
  assetSearch: string
  assets: readonly AssetItem[]
  tasks: readonly VideoTask[]
  imageTasks: readonly ImageTask[]
  language: InterfaceLanguage
}>) {
  const referenceAssets = useMemo(() => {
    const search = assetSearch.trim().toLowerCase()
    return assets
      .filter(isVideoGenerationAsset)
      .filter((asset) => {
        if (!search) {
          return true
        }

        return asset.name.toLowerCase().includes(search) || asset.assetUrl.toLowerCase().includes(search)
      })
      .slice(0, 80)
  }, [assetSearch, assets])

  const timeline = useMemo(() => entries ?? mergeGenerationTimeline(tasks, imageTasks), [tasks, imageTasks, entries])

  const messageGroups = useMemo(() => buildGenerationDateGroups(timeline, language), [language, timeline])

  const messageAreaRef = useRef<HTMLElement | null>(null)

  const pinnedToBottomRef = useRef(true)

  const previousTimelineLengthRef = useRef<number | undefined>(undefined)

  const [showBackToBottom, setShowBackToBottom] = useState(false)

  const restoreScroll = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    previousTimelineLengthRef.current = undefined
    const area = messageAreaRef.current
    if (!area || !workspaceItemId) return
    const top = scrollPositions.get(workspaceItemId)
    restoreScroll.current = top
    pinnedToBottomRef.current = top === undefined
    if (top !== undefined) area.scrollTop = top
    return () => { scrollPositions.set(workspaceItemId, area.scrollTop) }
  }, [workspaceItemId])
  const updateMessageScrollState = useCallback((): void => {
    const messageArea = messageAreaRef.current
    if (!messageArea) return
    const pinned = isNearGenerationBottom(messageArea)
    pinnedToBottomRef.current = pinned
    setShowBackToBottom(!pinned)
  }, [])

  const scrollToMessageBottom = useCallback((): void => {
    const messageArea = messageAreaRef.current
    if (!messageArea) return
    pinnedToBottomRef.current = true
    setShowBackToBottom(false)
    messageArea.scrollTo({ top: messageArea.scrollHeight, behavior: 'smooth' })
  }, [])

  useLayoutEffect(() => {
    const messageArea = messageAreaRef.current
    if (messageArea && timeline.length > 0 && !loading && restoreScroll.current !== undefined) {
      messageArea.scrollTop = restoreScroll.current
      restoreScroll.current = undefined
      previousTimelineLengthRef.current = timeline.length
      updateMessageScrollState()
      return
    }
    const previousLength = previousTimelineLengthRef.current
    previousTimelineLengthRef.current = timeline.length
    const initialLoad = previousLength === undefined && timeline.length > 0
    const timelineGrew = previousLength !== undefined && timeline.length > previousLength
    if (!messageArea || (!initialLoad && !timelineGrew) || !pinnedToBottomRef.current) {
      return
    }
    messageArea.scrollTop = messageArea.scrollHeight
    setShowBackToBottom(false)
  }, [timeline.length, loading])

  return {
    referenceAssets,
    timeline,
    messageGroups,
    messageAreaRef,
    pinnedToBottomRef,
    previousTimelineLengthRef,
    showBackToBottom,
    setShowBackToBottom,
    updateMessageScrollState,
    scrollToMessageBottom,
  }
}
