import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const presentationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfacePresentation.ts', import.meta.url),
  'utf8',
)
const stageKeyboardSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasStageKeyboardActions.ts', import.meta.url),
  'utf8',
)

describe('CanvasWorkbench keyboard node action wiring', () => {
  it('connects generation state, run actions, Inspector selection, and artifact pinning to the stage handler', () => {
    expect(presentationSource).toContain('useCanvasKeyboardNodeActions,')
    expect(presentationSource).toContain("from './canvasKeyboardHooks'")
    expect(presentationSource).toContain('const executeNodeKeyboardIntent = useCanvasKeyboardNodeActions({')
    for (const contract of [
      'audioGenerationViews: audioGenerationState.views',
      'cancelAudioRun: runActions.audioGenerationActions.cancelRun',
      'cancelImageRun: runActions.cancelImageRun',
      'cancelTextRun: runActions.cancelTextRun',
      'historyRef',
      'imageGenerationViews',
      'nodeRunActions',
      'onActionError: onError',
      'openInspectorForNode',
      'pinAudioArtifact: runActions.audioGenerationActions.pin',
      'pinImageArtifact: runActions.pinImageGenerationArtifact',
      'pinTextArtifact: runActions.pinTextArtifact',
      'runsRef',
      'selectedNodeIdRef',
      'textGenerationViews',
      'executeNodeKeyboardIntent,',
    ]) {
      expect(presentationSource).toContain(contract)
    }
    expect(presentationSource.indexOf('const nodeRunActions = useCanvasNodeRunActions({')).toBeLessThan(
      presentationSource.indexOf('const executeNodeKeyboardIntent = useCanvasKeyboardNodeActions({'),
    )
    expect(presentationSource.indexOf('const executeNodeKeyboardIntent = useCanvasKeyboardNodeActions({')).toBeLessThan(
      presentationSource.indexOf('const handleStageKeyDown = useCanvasStageKeyboardActions({'),
    )
    expect(presentationSource.indexOf('const handleStageKeyDown = useCanvasStageKeyboardActions({')).toBeLessThan(
      presentationSource.indexOf('const flowStageProps = useCanvasFlowStageProps({'),
    )
  })

  it('keeps editable and IME isolation ahead of node-intent resolution', () => {
    expect(stageKeyboardSource.indexOf('shouldHandleCanvasShortcut(')).toBeLessThan(
      stageKeyboardSource.indexOf('canvasNodeKeyboardIntentForKeydown(event)'),
    )
  })
})
