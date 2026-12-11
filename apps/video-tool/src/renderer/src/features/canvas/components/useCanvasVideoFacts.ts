import { useEffect, useState } from 'react'
import type { VideoGenerationNodeViewDto } from '../../../../../shared/ipc/videoGeneration'
import { getVideoToolApi } from '../../../api'
import { videoInputSeconds } from '../../../components/generation/videoDurationProjection'
import type { ComposerInput } from './canvasNodeComposerInputs'

/** Identifier-only refresh; stale responses are scoped to the captured composer. */
export function useCanvasVideoFacts(
  context: string,
  workflowId: string,
  targetNodeId: string,
  inputs: readonly ComposerInput[],
  initial: ReadonlyMap<string, VideoGenerationNodeViewDto> | undefined,
) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{
    context: string
    state: 'loading' | 'ready' | 'missing' | 'failed'
    views: ReadonlyMap<string, VideoGenerationNodeViewDto>
  }>()
  const sourceKey = inputs.map((input) => `${input.identity}:${videoInputSeconds(input.metadata) ?? ''}`).join('|')
  useEffect(() => {
    if (inputs.every((input) => videoInputSeconds(input.metadata) !== undefined)) return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const views = new Map<string, VideoGenerationNodeViewDto>()
    const owners = [...(initial ?? [])]
      .filter(([, view]) =>
        view.artifacts.some((artifact) =>
          inputs.some((input) => input.identity === `artifact:${artifact.runId}:${artifact.id}`),
        ),
      )
      .map(([id]) => id)
    if (inputs.some((input) => input.identity?.startsWith('asset:'))) owners.push(targetNodeId)
    setResult({ context, state: 'loading', views })
    const api = getVideoToolApi()
    void Promise.race([
      Promise.all(
        owners.map(async (nodeId) => {
          if (api) views.set(nodeId, await api.getVideoGenerationNodeView({ workflowId, nodeId }))
        }),
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), 12000)
      }),
    ])
      .then(() => {
        if (alive) setResult({ context, state: owners.length ? 'ready' : 'missing', views })
      })
      .catch(() => {
        if (alive) setResult({ context, state: 'failed', views })
      })
      .finally(() => clearTimeout(timer))
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [context, workflowId, targetNodeId, sourceKey, retry])
  const inputMediaFacts =
    result?.context === context
      ? (Object.assign({}, ...[...result.views.values()].map((view) => view.inputMediaFacts ?? {})) as Record<
          string,
          import('../../../../../shared/ipc/videoGeneration').CanvasVideoInputMediaFact
        >)
      : {}
  return {
    inputMediaFacts,
    state: result?.context === context ? result.state : 'unresolved',
    views: result?.context === context ? new Map([...(initial ?? []), ...result.views]) : initial,
    retry: () => setRetry((value) => value + 1),
  }
}
