import type { GenerationRun, GenerationRunStatus } from '@hoodmagic/generation-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import { useEffect, useRef } from 'react'

import { getCopy } from '../../../i18n'
import type { WorkflowRuntimeState } from '../../../workflow/workflowRuntimeState'

const terminalStatuses = new Set<GenerationRunStatus>(['cancelled', 'failed', 'interrupted', 'succeeded'])

const messageFor = (run: GenerationRun, language: InterfaceLanguage): string | undefined => {
  const copy = getCopy(language).canvas
  const status = run.status
  if (status === 'succeeded') return copy.videoGenerationSucceeded
  if (status === 'failed')
    return run.error?.code === 'video_provider_reconcile_timeout'
      ? copy.videoGenerationResultTimeout
      : copy.videoGenerationFailed
  if (status === 'cancelled') return copy.videoGenerationCancelled
  if (status === 'interrupted') return copy.videoGenerationInterrupted
  return undefined
}

export type VideoGenerationNotificationTracker = Readonly<{
  collect(runs: readonly GenerationRun[], language: InterfaceLanguage): readonly Readonly<{ message: string; kind: 'success' | 'error' | 'info'; eventId: string }>[]
}>

export const createVideoGenerationNotificationTracker = (): VideoGenerationNotificationTracker => {
  const observedStatuses = new Map<string, GenerationRunStatus>()
  const notified = new Set<string>()
  let initialized = false

  return Object.freeze({
    collect(runs: readonly GenerationRun[], language: InterfaceLanguage) {
      const videoRuns = runs.filter((run) => run.mediaKind === 'video')
      if (!initialized) {
        initialized = true
        for (const run of videoRuns) {
          observedStatuses.set(run.id, run.status)
          if (terminalStatuses.has(run.status)) notified.add(`${run.id}:${run.revision}:${run.status}`)
        }
        return Object.freeze([])
      }

      const messages: { message: string; kind: 'success' | 'error' | 'info'; eventId: string }[] = []
      for (const run of videoRuns) {
        const previousStatus = observedStatuses.get(run.id)
        const notificationKey = `${run.id}:${run.revision}:${run.status}`
        if (terminalStatuses.has(run.status) && previousStatus !== run.status && !notified.has(notificationKey)) {
          const message = messageFor(run, language)
          if (message) messages.push({ message, kind: run.status === 'failed' || run.status === 'interrupted' ? 'error' : run.status === 'succeeded' ? 'success' : 'info', eventId: notificationKey })
          notified.add(notificationKey)
        }
        observedStatuses.set(run.id, run.status)
      }
      return Object.freeze(messages)
    },
  })
}

export const useCanvasVideoGenerationNotifications = ({
  languageRef,
  onToast,
  onError,
  runtimeState,
}: Readonly<{
  languageRef: Readonly<{ current: InterfaceLanguage }>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string, eventId?: string) => void
  runtimeState: WorkflowRuntimeState
}>): void => {
  const trackerRef = useRef<VideoGenerationNotificationTracker | undefined>(undefined)
  if (!trackerRef.current) trackerRef.current = createVideoGenerationNotificationTracker()

  useEffect(() => {
    if (runtimeState.status !== 'ready') return
    const runs = runtimeState.runIds
      .map((runId) => runtimeState.runsById[runId])
      .filter((run): run is GenerationRun => run !== undefined)
    for (const notice of trackerRef.current?.collect(runs, languageRef.current) ?? []) {
      if (notice.kind === 'error') onError(notice.message, notice.eventId)
      else onToast(notice.message, notice.eventId, notice.kind)
    }
  }, [languageRef, onToast, onError, runtimeState])
}
