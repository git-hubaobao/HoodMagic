type CanvasNodeComposerParameterCopy = Readonly<{
  parameterCanvasLocked: string
  parameterNodeRunning: string
}>

export const resolveCanvasNodeComposerParameterState = (
  active: boolean,
  submissionUnknown: boolean,
  mutationsDisabled: boolean,
  copy: CanvasNodeComposerParameterCopy,
) => ({
  disabled: mutationsDisabled || active || submissionUnknown,
  disabledReason:
    active || submissionUnknown
      ? copy.parameterNodeRunning
      : mutationsDisabled
        ? copy.parameterCanvasLocked
        : undefined,
})
