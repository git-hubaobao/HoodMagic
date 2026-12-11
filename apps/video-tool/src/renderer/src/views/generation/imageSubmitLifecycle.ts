import type {
  ImageSubmissionResult,
  RuntimeImageSubmissionState,
  RuntimeImageValidationCode,
} from './imageComposerContracts'

export type { ImageSubmissionResult, PendingReferenceAcceptance } from './imageComposerContracts'

type ImageValidationCode = RuntimeImageValidationCode
type ImageSubmissionState = RuntimeImageSubmissionState

export type ImageComposerValidationCode = ImageValidationCode | 'reference_limit'

export type ImageSubmitLifecycleControllerDependencies = Readonly<{
  submit: (
    options: Readonly<{
      state: ImageSubmissionState
      workspaceItemId: string
    }>,
  ) => Promise<ImageSubmissionResult | undefined>
  onValidationError: (code: ImageValidationCode) => void
  onResetReferences: () => void
  onToast: () => void
  onError: (error: unknown) => void
}>

export type ImageSubmitLifecycleController = Readonly<{
  submit: (
    options: Readonly<{
      state: ImageSubmissionState
      workspaceItemId: string
    }>,
  ) => Promise<void>
  dispose: () => void
}>

export const createImageSubmitLifecycleController = (
  dependencies: ImageSubmitLifecycleControllerDependencies,
): ImageSubmitLifecycleController => {
  let generation = 0
  let disposed = false
  const isCurrent = (startedAtGeneration: number): boolean => !disposed && generation === startedAtGeneration

  return {
    submit: async (options) => {
      if (disposed) return
      const startedAtGeneration = generation
      try {
        const result = await dependencies.submit(options)
        if (!isCurrent(startedAtGeneration) || result === undefined) return
        if (!result.ok) {
          dependencies.onValidationError(result.code)
          return
        }

        dependencies.onResetReferences()
        if (isCurrent(startedAtGeneration)) dependencies.onToast()
      } catch (error) {
        if (isCurrent(startedAtGeneration)) dependencies.onError(error)
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      generation += 1
    },
  }
}

export type ImageComposerCallbackGenerationGuard = Readonly<{
  activate: () => number
  invalidate: () => void
  current: () => number
  isCurrent: (generation: number) => boolean
}>

export const createImageComposerCallbackGenerationGuard = (): ImageComposerCallbackGenerationGuard => {
  let generation = 0
  let active = false
  return {
    activate: () => {
      generation += 1
      active = true
      return generation
    },
    invalidate: () => {
      generation += 1
      active = false
    },
    current: () => generation,
    isCurrent: (candidateGeneration) => active && generation === candidateGeneration,
  }
}
