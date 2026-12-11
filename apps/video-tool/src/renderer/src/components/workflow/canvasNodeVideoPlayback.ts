import { createContext } from 'react'
import type { CanvasMediaSource } from '../../../../shared/ipc/canvasMediaWindow'

type SelectionEvent = Readonly<{
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  stopPropagation(): void
}>

export const hasCanvasSelectionModifier = (event: SelectionEvent): boolean =>
  event.ctrlKey === true || event.metaKey === true || event.shiftKey === true

/** Bubble-only isolation: children receive their own input before the Canvas. */
export const isolateCanvasPlaybackControl = (event: SelectionEvent): void => {
  if (!hasCanvasSelectionModifier(event)) event.stopPropagation()
}

/** Graph deletion/history still belong to the stage; its input/modal guards run there. */
export const isCanvasMaterialKeyboardCommand = (
  event: SelectionEvent & Readonly<{ key: string }>,
): boolean =>
  event.key === 'Delete' ||
  event.key === 'Backspace' ||
  ((event.ctrlKey === true || event.metaKey === true) && ['z', 'y'].includes(event.key.toLowerCase()))

export const isolateCanvasPreviewKeyboard = (event: SelectionEvent & Readonly<{ key: string }>): void => {
  if (!isCanvasMaterialKeyboardCommand(event)) isolateCanvasPlaybackControl(event)
}

export const canvasNodeVideoIdentity = (
  input: Readonly<{
    projectId?: string | undefined
    workflowId?: string | undefined
    nodeId?: string | undefined
    source?: CanvasMediaSource | undefined
    artifactId?: string | undefined
    playbackIdentity?: string | undefined
    url?: string | undefined
  }>,
): string => {
  const source = input.source
  const sourceIdentity = !source
    ? input.artifactId
    : source.kind === 'generation_artifact'
      ? [source.kind, source.runId, source.artifactId]
      : source.kind === 'imported_result'
        ? [source.kind, source.snapshotId, source.outputId]
        : source.kind === 'asset'
          ? [source.kind, source.assetId]
          : source.kind === 'managed_input'
            ? [source.kind, source.inputId]
            : source.kind === 'image_artifact'
              ? [source.kind, source.artifactId]
              : [source.kind, source.taskId]
  return JSON.stringify([
    input.projectId,
    input.workflowId,
    input.nodeId,
    sourceIdentity,
    input.playbackIdentity,
    input.url,
  ])
}

/** Renderer-local ownership only. No source/session/draft enters playback IPC. */
export const CanvasNodeVideoPlaybackContext = createContext<
  | Readonly<{
      identity: string
      registerPause(pause: () => void): () => void
    }>
  | undefined
>(undefined)
