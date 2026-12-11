import type { WorkflowImageNodeRun, WorkflowNodeRun } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useMemo } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import {
  type NodeRunActionResult,
  type NodeRunActions,
  nodeRunActionSucceeded,
} from '../../../components/workflow/WorkflowNodeComponents'

type UseCanvasNodeRunActionsOptions = Readonly<{
  api: Pick<VideoToolApi, 'downloadAudioArtifact' | 'revealAudioArtifact' | 'revealImageArtifact'>
  cancelRun: (run: WorkflowNodeRun) => Promise<boolean>
  createImageResult: (run: WorkflowImageNodeRun, outputId: string) => boolean
  createResult: (run: WorkflowNodeRun) => boolean
  downloadImageArtifact: (artifactId: string) => Promise<boolean>
  downloadRun: (run: WorkflowNodeRun) => Promise<boolean>
  failureMessage: string
  retryRun: (run: WorkflowNodeRun) => Promise<boolean>
  runNode: (nodeId: string) => Promise<boolean>
  runsRef: RefObject<WorkflowNodeRun[]>
  selectRun: (nodeId: string, runId: string, outputId?: string) => Promise<boolean>
}>

export const useCanvasNodeRunActions = ({
  api,
  cancelRun,
  createImageResult,
  createResult,
  downloadImageArtifact,
  downloadRun,
  failureMessage,
  retryRun,
  runNode,
  runsRef,
  selectRun,
}: UseCanvasNodeRunActionsOptions): NodeRunActions =>
  useMemo(() => {
    const failed = (code: string): NodeRunActionResult => ({
      ok: false,
      error: { code, message: failureMessage },
    })
    const resultFor = async (
      operation: () => boolean | Promise<boolean>,
      code: string,
    ): Promise<NodeRunActionResult> => {
      try {
        return (await operation()) ? nodeRunActionSucceeded() : failed(code)
      } catch {
        return failed(code)
      }
    }
    const findRun = (runId: string): WorkflowNodeRun | undefined => runsRef.current.find((run) => run.id === runId)

    return {
      run: (nodeId) => resultFor(() => runNode(nodeId), 'run_failed'),
      cancel: (runId) => {
        const run = findRun(runId)
        return run ? resultFor(() => cancelRun(run), 'cancel_failed') : Promise.resolve(failed('run_not_found'))
      },
      retry: (runId) => {
        const run = findRun(runId)
        return run ? resultFor(() => retryRun(run), 'retry_failed') : Promise.resolve(failed('run_not_found'))
      },
      selectOutput: (command) =>
        resultFor(() => selectRun(command.nodeId, command.runId, command.outputId), 'selection_failed'),
      createResultNode: (command) => {
        const run = findRun(command.runId)
        if (!run || run.nodeId !== command.nodeId) return Promise.resolve(failed('run_not_found'))
        if (run.mediaKind !== 'image') return resultFor(() => createResult(run), 'result_failed')
        return typeof command.outputId === 'string'
          ? resultFor(() => createImageResult(run, command.outputId as string), 'result_failed')
          : Promise.resolve(failed('output_required'))
      },
      downloadArtifact: (artifactId) => {
        const imageRun = runsRef.current.find(
          (run) =>
            run.mediaKind === 'image' &&
            run.output?.artifacts.some((artifact) => artifact.source.artifactId === artifactId),
        )
        if (imageRun) return resultFor(() => downloadImageArtifact(artifactId), 'download_failed')
        const videoRun = runsRef.current.find((run) => run.mediaKind === 'video' && run.taskId === artifactId)
        return videoRun
          ? resultFor(() => downloadRun(videoRun), 'download_failed')
          : resultFor(async () => {
              const result = await api.downloadAudioArtifact(artifactId)
              return !result.cancelled
            }, 'download_failed')
      },
      revealArtifact: (artifactId) => {
        const imageRun = runsRef.current.find(
          (run) =>
            run.mediaKind === 'image' &&
            run.output?.artifacts.some((artifact) => artifact.source.artifactId === artifactId),
        )
        return resultFor(async () => {
          await (imageRun ? api.revealImageArtifact(artifactId) : api.revealAudioArtifact(artifactId))
          return true
        }, 'reveal_failed')
      },
    }
  }, [
    api,
    cancelRun,
    createImageResult,
    createResult,
    downloadImageArtifact,
    downloadRun,
    failureMessage,
    retryRun,
    runNode,
    runsRef,
    selectRun,
  ])
