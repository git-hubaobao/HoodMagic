import type { InterfaceLanguage } from '@hoodmagic/storage'
import { formatMessage, formatNumber, getCopy } from '../../i18n'
import {
  mergeStagedImageReferences,
  removeStagedImageReference,
  type StagedReferenceTrayItem,
} from '../../image/imageReferenceModel'
import type { ReferenceImageTrayProps } from './ReferenceImageTrayContracts'

export type AcceptStagedReferenceBatchResult =
  | Readonly<{
      ok: true
      items: readonly StagedReferenceTrayItem[]
    }>
  | Readonly<{
      ok: false
      code: 'reference_limit'
      items: readonly StagedReferenceTrayItem[]
    }>

export const acceptStagedReferenceBatch = async (
  options: Readonly<{
    current: readonly StagedReferenceTrayItem[]
    incoming: readonly StagedReferenceTrayItem[]
    maxReferenceImages: number
    release: (referenceIds: readonly string[]) => Promise<void>
  }>,
): Promise<AcceptStagedReferenceBatchResult> => {
  const merged = mergeStagedImageReferences(options.current, options.incoming)
  if (merged.length <= options.maxReferenceImages) {
    return { ok: true, items: merged }
  }

  const retainedIds = new Set(options.current.map((item) => item.referenceId))
  const releaseIds: string[] = []
  const seen = new Set<string>()
  for (const item of options.incoming) {
    if (retainedIds.has(item.referenceId) || seen.has(item.referenceId)) continue
    seen.add(item.referenceId)
    releaseIds.push(item.referenceId)
  }
  if (releaseIds.length > 0) await options.release(releaseIds)

  return {
    ok: false,
    code: 'reference_limit',
    items: options.current,
  }
}

export type ReferenceTrayFeedback = Readonly<{
  kind: 'progress' | 'error'
  message: string
}>

export type ReferenceImageTrayControllerOptions = Readonly<{
  language: InterfaceLanguage
  maxReferenceImages: number
  getItems: () => readonly StagedReferenceTrayItem[]
  getContext?: () => unknown
  isDisabled: () => boolean
  onPickReferences: ReferenceImageTrayProps['onPickReferences']
  onStageFiles: ReferenceImageTrayProps['onStageFiles']
  onReleaseReferences: ReferenceImageTrayProps['onReleaseReferences']
  onChange: ReferenceImageTrayProps['onChange']
  onFeedback: (feedback: ReferenceTrayFeedback | undefined) => void
  onBusyChange: (busy: boolean) => void
  onFocusTarget: (referenceId: string | undefined) => void
}>

export type ReferenceImageTrayController = Readonly<{
  pick: () => Promise<void>
  stageFiles: (files: readonly File[]) => Promise<void>
  remove: (referenceId: string) => Promise<void>
}>

export const createReferenceImageTrayController = (
  options: ReferenceImageTrayControllerOptions,
): ReferenceImageTrayController => {
  let operationInFlight = false

  const run = async (operation: () => Promise<void>): Promise<void> => {
    if (operationInFlight || options.isDisabled()) return
    operationInFlight = true
    options.onBusyChange(true)
    try {
      await operation()
    } finally {
      operationInFlight = false
      options.onBusyChange(false)
    }
  }

  const acceptIncoming = async (incoming: readonly StagedReferenceTrayItem[], context: unknown): Promise<void> => {
    if (context !== options.getContext?.()) {
      const retained = new Set(options.getItems().map((item) => item.referenceId))
      const ids = [...new Set(incoming.map((item) => item.referenceId))].filter((id) => !retained.has(id))
      if (ids.length) await options.onReleaseReferences(ids)
      return
    }
    if (incoming.length === 0) {
      options.onFeedback(undefined)
      return
    }

    const result = await acceptStagedReferenceBatch({
      current: options.getItems(),
      incoming,
      maxReferenceImages: options.maxReferenceImages,
      release: options.onReleaseReferences,
    })
    if (context !== options.getContext?.()) {
      const retained = new Set(options.getItems().map((item) => item.referenceId))
      const ids = [...new Set(incoming.map((item) => item.referenceId))].filter((id) => !retained.has(id))
      if (result.ok && ids.length) await options.onReleaseReferences(ids)
      return
    }
    if (result.ok) {
      options.onChange(result.items)
      options.onFeedback(undefined)
      return
    }

    options.onFeedback({
      kind: 'error',
      message: formatMessage(getCopy(options.language).generate.image.referenceLimit, {
        count: formatNumber(options.maxReferenceImages, options.language),
      }),
    })
  }

  const stage = async (getIncoming: () => Promise<readonly StagedReferenceTrayItem[]>): Promise<void> =>
    run(async () => {
      const context = options.getContext?.()
      options.onFeedback({
        kind: 'progress',
        message: getCopy(options.language).generate.image.stagingReferences,
      })
      try {
        await acceptIncoming(await getIncoming(), context)
      } catch {
        if (context === options.getContext?.())
          options.onFeedback({
            kind: 'error',
            message: getCopy(options.language).generate.image.stagingFailed,
          })
      }
    })

  return {
    pick: async () => stage(options.onPickReferences),
    stageFiles: async (files) => {
      if (files.length === 0) return
      await run(async () => {
        const context = options.getContext?.()
        const currentUniqueCount = new Set(options.getItems().map((item) => item.referenceId)).size
        if (currentUniqueCount + files.length > options.maxReferenceImages) {
          options.onFeedback({
            kind: 'error',
            message: formatMessage(getCopy(options.language).generate.image.referenceLimit, {
              count: formatNumber(options.maxReferenceImages, options.language),
            }),
          })
          return
        }

        options.onFeedback({
          kind: 'progress',
          message: getCopy(options.language).generate.image.stagingReferences,
        })
        try {
          await acceptIncoming(await options.onStageFiles(files), context)
        } catch {
          if (context === options.getContext?.())
            options.onFeedback({
              kind: 'error',
              message: getCopy(options.language).generate.image.stagingFailed,
            })
        }
      })
    },
    remove: async (referenceId) =>
      run(async () => {
        const context = options.getContext?.()
        const current = options.getItems()
        const mutation = removeStagedImageReference(current, referenceId)
        if (!mutation.releaseReferenceIds.length) return
        try {
          await options.onReleaseReferences(mutation.releaseReferenceIds)
          if (context !== options.getContext?.()) return
          // Release may finish after an external reorder/addition. Keep the latest list and remove only this ID.
          const latest = options.getItems()
          const removedIndex = latest.findIndex((item) => item.referenceId === referenceId)
          const next = removeStagedImageReference(latest, referenceId).items
          options.onChange(next)
          options.onFeedback(undefined)
          const focusTarget = removedIndex >= 0 ? next[removedIndex]?.referenceId : undefined
          options.onFocusTarget(focusTarget)
        } catch {
          if (context === options.getContext?.())
            options.onFeedback({
              kind: 'error',
              message: getCopy(options.language).generate.image.releaseFailed,
            })
        }
      }),
  }
}
