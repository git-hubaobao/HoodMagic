import type { CreateImageTaskRequest, ImageTask } from '@hoodmagic/image-core'
import { invalidChatImageField } from '../../../../shared/nativeTools/chatImageParameters'
import { isStagedImageReferenceExpired, mergeStagedImageReferences, type StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import type {
  ImageSubmissionResult,
  PendingReferenceAcceptance,
  RuntimeImageSubmissionState,
  RuntimeImageValidationCode,
} from './imageComposerContracts'

export type {
  RuntimeImageSubmissionState,
  RuntimeImageValidationCode,
} from './imageComposerContracts'

export type ImageComposerActionControllerDependencies = Readonly<{
  preserveDraftReferencesOnDispose?: boolean
  createImageTask: (request: CreateImageTaskRequest) => Promise<ImageTask>
  stageArtifactReference: (artifactId: string) => Promise<StagedReferenceTrayItem>
  releaseReferences: (referenceIds: readonly string[]) => Promise<void>
  getMaxReferenceImages: () => number
  getDraftRevision?: () => number
  getCallbackGeneration?: () => number
  isCallbackGenerationCurrent?: (generation: number) => boolean
  runIfCallbackGenerationCurrent?: (generation: number, callback: () => void) => void
  onReferencesChange: (items: readonly StagedReferenceTrayItem[]) => void
  onPromptChange: (prompt: string) => void
  onTaskCreated: (task: ImageTask) => void
  onSubmittingChange: (submitting: boolean) => void
}>

type RuntimeImageRequestResult =
  | Readonly<{ ok: true; request: CreateImageTaskRequest }>
  | Readonly<{ ok: false; code: RuntimeImageValidationCode }>

const buildRuntimeImageTaskRequest = (
  state: RuntimeImageSubmissionState,
  workspaceItemId: string,
): RuntimeImageRequestResult => {
  const layerPromptOptional = state.advancedOptions?.layerDecomposition === true && state.referenceImages.length === 1 && state.providerProfiles.some(profile => profile.id === state.providerProfileId && profile.models.some(model => model.id === state.modelConfigId && model.advancedOptions?.reference.includes('layerDecomposition')))
  const selectedModel = state.providerProfiles.find(profile => profile.id === state.providerProfileId)?.models.find(model => model.id === state.modelConfigId)
  const servicePromptOptional = state.referenceImages.length === 1 && (selectedModel?.promptRequirement === 'optional' || selectedModel?.promptRequirement === 'none')
  if (selectedModel?.promptRequirement === 'none' && state.prompt.trim()) return { ok: false, code: 'prompt_required' }
  if (state.prompt.trim().length === 0 && !layerPromptOptional && !servicePromptOptional) return { ok: false, code: 'prompt_required' }
  if (workspaceItemId.trim().length === 0) return { ok: false, code: 'workspace_required' }

  const profile = state.providerProfiles.find(
    (candidate) => candidate.id === state.providerProfileId && candidate.enabled,
  )
  if (!profile) return { ok: false, code: 'provider_required' }

  const model = profile.models.find((candidate) => candidate.id === state.modelConfigId)
  if (!model) return { ok: false, code: 'model_required' }
  const invalidField = invalidChatImageField(model, model.capabilities, state, state.referenceImages.length)
  if (invalidField) return { ok: false, code: invalidField === 'count' ? 'invalid_count' : 'model_required' }
  if (
    state.referenceImages.some(
      isStagedImageReferenceExpired,
    )
  ) {
    return { ok: false, code: 'reference_expired' }
  }

  const request: CreateImageTaskRequest = {
    ...(state.advancedOptions ? { advancedOptions: { ...state.advancedOptions } } : {}),
    providerProfileId: state.providerProfileId,
    modelConfigId: state.modelConfigId,
    prompt: state.prompt,
    size: state.size,
    ...(state.parameterSelection ? { parameterSelection: { ...state.parameterSelection } } : {}),
    quality: state.quality,
    outputFormat: state.outputFormat,
    count: state.count,
    origin: { kind: 'chat', workspaceItemId },
  }
  return state.referenceImages.length === 0
    ? { ok: true, request }
    : {
        ok: true,
        request: {
          ...request,
          referenceImages: state.referenceImages.map(({ referenceId }) => ({
            source: 'staged_file' as const,
            referenceId,
          })),
          editMode: 'reference' as const,
        },
      }
}

export type ImageReferenceReplacementResult = Readonly<{ ok: true }> | Readonly<{ ok: false; code: 'reference_limit' }>

export type ImageReferenceReplacement = Readonly<{
  replace: (items: readonly StagedReferenceTrayItem[]) => Promise<ImageReferenceReplacementResult>
}>

export type ImageComposerActionController = Readonly<{
  syncReferences: (items: readonly StagedReferenceTrayItem[]) => void
  beginReferenceReplacement: () => ImageReferenceReplacement
  acceptPendingReferences: (items: readonly StagedReferenceTrayItem[]) => PendingReferenceAcceptance
  replaceReferences: (items: readonly StagedReferenceTrayItem[]) => Promise<void>
  releaseReferences: (referenceIds: readonly string[]) => Promise<void>
  submit: (
    options: Readonly<{
      state: RuntimeImageSubmissionState
      workspaceItemId: string
    }>,
  ) => Promise<ImageSubmissionResult | undefined>
  stageArtifact: (artifactId: string) => Promise<boolean>
  dispose: () => Promise<void>
}>

class ImageReferenceReleaseBusyError extends Error {
  readonly code = 'reference_release_busy'

  constructor() {
    super('Reference release is blocked while image submission is active')
    this.name = 'ImageReferenceReleaseBusyError'
  }
}

export const createImageComposerActionController = (
  dependencies: ImageComposerActionControllerDependencies,
): ImageComposerActionController => {
  let latestReferences: readonly StagedReferenceTrayItem[] = []
  let mounted = true
  let submitInFlight = false
  let submitEpoch = 0
  let disposalPromise: Promise<void> | undefined
  let resolveDisposal: (() => void) | undefined
  let rejectDisposal: ((error: unknown) => void) | undefined
  let disposalReleaseStarted = false
  const settledReferenceIds = new Set<string>()
  const referenceReleasePromises = new Map<string, Promise<void>>()
  const submittedReferenceIds = new Set<string>()
  const captureCallbackGeneration = (): number => dependencies.getCallbackGeneration?.() ?? 0
  const isCallbackGenerationCurrent = (callbackGeneration: number): boolean =>
    dependencies.isCallbackGenerationCurrent?.(callbackGeneration) ?? true
  const runCallback = (callbackGeneration: number, callback: () => void): void => {
    if (!isCallbackGenerationCurrent(callbackGeneration)) return
    if (dependencies.runIfCallbackGenerationCurrent) {
      dependencies.runIfCallbackGenerationCurrent(callbackGeneration, callback)
      return
    }
    callback()
  }

  const uniqueReferenceIds = (referenceIds: readonly string[]): readonly string[] => [...new Set(referenceIds)]

  const releaseReferencesOnce = async (referenceIds: readonly string[]): Promise<void> => {
    const uniqueIds = uniqueReferenceIds(referenceIds)
    if (uniqueIds.some((referenceId) => submittedReferenceIds.has(referenceId))) {
      throw new ImageReferenceReleaseBusyError()
    }

    const pendingReleases = new Set<Promise<void>>()
    const nextReferenceIds: string[] = []
    for (const referenceId of uniqueIds) {
      if (settledReferenceIds.has(referenceId)) continue
      const pendingRelease = referenceReleasePromises.get(referenceId)
      if (pendingRelease) {
        pendingReleases.add(pendingRelease)
        continue
      }
      nextReferenceIds.push(referenceId)
    }

    if (nextReferenceIds.length > 0) {
      let releasePromise: Promise<void>
      releasePromise = Promise.resolve()
        .then(() => dependencies.releaseReferences(nextReferenceIds))
        .then(
          () => {
            for (const referenceId of nextReferenceIds) {
              if (referenceReleasePromises.get(referenceId) === releasePromise) {
                referenceReleasePromises.delete(referenceId)
              }
              settledReferenceIds.add(referenceId)
            }
          },
          (error) => {
            for (const referenceId of nextReferenceIds) {
              if (referenceReleasePromises.get(referenceId) === releasePromise) {
                referenceReleasePromises.delete(referenceId)
              }
              if (!mounted) settledReferenceIds.add(referenceId)
            }
            throw error
          },
        )
      for (const referenceId of nextReferenceIds) {
        referenceReleasePromises.set(referenceId, releasePromise)
      }
      pendingReleases.add(releasePromise)
    }

    await Promise.all(pendingReleases)
  }

  const startDisposalRelease = (): void => {
    if (disposalReleaseStarted) return
    disposalReleaseStarted = true
    const referenceIds = dependencies.preserveDraftReferencesOnDispose ? [] : [...new Set(latestReferences.map((reference) => reference.referenceId))]
    latestReferences = []
    const release = releaseReferencesOnce(referenceIds)
    release.then(resolveDisposal, rejectDisposal)
  }

  return {
    syncReferences: (items) => {
      if (!mounted) return
      latestReferences = [...items]
    },
    beginReferenceReplacement: () => {
      const startedAtSubmitEpoch = submitEpoch
      const callbackGeneration = captureCallbackGeneration()
      const referenceIdsAtStart = new Set(latestReferences.map((reference) => reference.referenceId))
      let replaced = false
      return {
        replace: async (items) => {
          if (replaced) return { ok: true }
          replaced = true
          const incomingItems = items.filter((item) => !referenceIdsAtStart.has(item.referenceId))
          if (!mounted || submitEpoch !== startedAtSubmitEpoch || !isCallbackGenerationCurrent(callbackGeneration)) {
            await releaseReferencesOnce(incomingItems.map((reference) => reference.referenceId))
            return { ok: true }
          }

          const currentReferenceIds = new Set(latestReferences.map((reference) => reference.referenceId))
          const newlyOwnedItems = incomingItems.filter((item) => !currentReferenceIds.has(item.referenceId))
          if (newlyOwnedItems.length === 0) return { ok: true }
          const nextReferences = mergeStagedImageReferences(latestReferences, newlyOwnedItems)
          const configuredLimit = dependencies.getMaxReferenceImages()
          const maxReferenceImages = Number.isFinite(configuredLimit) ? Math.max(0, Math.floor(configuredLimit)) : 0
          if (maxReferenceImages <= 0 || nextReferences.length > maxReferenceImages) {
            await releaseReferencesOnce(newlyOwnedItems.map((reference) => reference.referenceId))
            return { ok: false, code: 'reference_limit' }
          }

          latestReferences = nextReferences
          runCallback(callbackGeneration, () => {
            dependencies.onReferencesChange(nextReferences)
          })
          return { ok: true }
        },
      }
    },
    acceptPendingReferences: (items) => {
      if (items.length === 0) return { status: 'empty' }
      const callbackGeneration = captureCallbackGeneration()
      if (!mounted || submitInFlight || !isCallbackGenerationCurrent(callbackGeneration)) {
        return { status: 'deferred' }
      }
      const referenceIds = [...new Set(items.map((reference) => reference.referenceId))]
      const merged = mergeStagedImageReferences(latestReferences, items)
      const configuredLimit = dependencies.getMaxReferenceImages()
      const maxReferenceImages = Number.isFinite(configuredLimit) ? Math.max(0, Math.floor(configuredLimit)) : 0
      if (maxReferenceImages <= 0 || merged.length > maxReferenceImages) {
        return { status: 'rejected', referenceIds }
      }

      latestReferences = merged
      runCallback(callbackGeneration, () => {
        dependencies.onReferencesChange(merged)
      })
      return { status: 'accepted', referenceIds }
    },
    replaceReferences: async (items) => {
      const callbackGeneration = captureCallbackGeneration()
      if (!mounted) {
        const ownedReferenceIds = new Set(latestReferences.map((reference) => reference.referenceId))
        await releaseReferencesOnce(
          items.map((reference) => reference.referenceId).filter((referenceId) => !ownedReferenceIds.has(referenceId)),
        )
        return
      }
      latestReferences = [...items]
      runCallback(callbackGeneration, () => {
        dependencies.onReferencesChange(latestReferences)
      })
    },
    releaseReferences: releaseReferencesOnce,
    submit: async ({ state, workspaceItemId }) => {
      if (submitInFlight) return undefined
      const callbackGeneration = captureCallbackGeneration()
      if (!isCallbackGenerationCurrent(callbackGeneration)) return undefined

      const result = buildRuntimeImageTaskRequest(state, workspaceItemId)
      if (!result.ok) return result
      const submittedDraftRevision = dependencies.getDraftRevision?.()

      const submittedIds = new Set(state.referenceImages.map((reference) => reference.referenceId))
      if (
        [...submittedIds].some(
          (referenceId) => settledReferenceIds.has(referenceId) || referenceReleasePromises.has(referenceId),
        )
      ) {
        return undefined
      }
      for (const referenceId of submittedIds) {
        submittedReferenceIds.add(referenceId)
      }
      submitInFlight = true
      submitEpoch += 1
      if (mounted) {
        runCallback(callbackGeneration, () => {
          dependencies.onSubmittingChange(true)
        })
      }

      try {
        const task = await dependencies.createImageTask(result.request)
        const draftUnchanged = submittedDraftRevision === dependencies.getDraftRevision?.()
        const retainedReferences = draftUnchanged
          ? latestReferences.filter((reference) => !submittedIds.has(reference.referenceId))
          : latestReferences
        const retainedIds = new Set(retainedReferences.map((reference) => reference.referenceId))
        for (const referenceId of submittedIds) {
          submittedReferenceIds.delete(referenceId)
          if (!retainedIds.has(referenceId)) settledReferenceIds.add(referenceId)
        }
        latestReferences = retainedReferences
        if (mounted && isCallbackGenerationCurrent(callbackGeneration)) {
          if (draftUnchanged) {
            runCallback(callbackGeneration, () => {
              dependencies.onReferencesChange(retainedReferences)
              dependencies.onPromptChange('')
            })
          }
          runCallback(callbackGeneration, () => {
            dependencies.onTaskCreated(task)
          })
        } else {
          if (!mounted) startDisposalRelease()
        }

        return { ok: true, task }
      } catch (error) {
        for (const referenceId of submittedIds) {
          submittedReferenceIds.delete(referenceId)
        }
        if (!mounted) startDisposalRelease()
        throw error
      } finally {
        submitInFlight = false
        if (mounted && isCallbackGenerationCurrent(callbackGeneration)) {
          runCallback(callbackGeneration, () => {
            dependencies.onSubmittingChange(false)
          })
        }
      }
    },
    stageArtifact: async (artifactId) => {
      if (!mounted || submitInFlight) return false

      const startedAtSubmitEpoch = submitEpoch
      const callbackGeneration = captureCallbackGeneration()
      const staged = await dependencies.stageArtifactReference(artifactId)
      if (!mounted || submitEpoch !== startedAtSubmitEpoch || !isCallbackGenerationCurrent(callbackGeneration)) {
        await releaseReferencesOnce([staged.referenceId])
        return false
      }

      const nextReferences = mergeStagedImageReferences(latestReferences, [staged])
      const maxReferenceImages = dependencies.getMaxReferenceImages()
      if (maxReferenceImages <= 0 || nextReferences.length > maxReferenceImages) {
        await releaseReferencesOnce([staged.referenceId])
        throw new Error('reference_limit')
      }

      latestReferences = nextReferences
      runCallback(callbackGeneration, () => {
        dependencies.onReferencesChange(nextReferences)
      })
      return true
    },
    dispose: () => {
      if (disposalPromise) return disposalPromise
      mounted = false
      submitEpoch += 1
      disposalPromise = new Promise<void>((resolve, reject) => {
        resolveDisposal = resolve
        rejectDisposal = reject
      })
      if (!submitInFlight) startDisposalRelease()
      return disposalPromise
    },
  }
}
