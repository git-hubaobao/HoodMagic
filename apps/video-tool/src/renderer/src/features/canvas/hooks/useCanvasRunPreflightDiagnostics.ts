import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useEffect, useMemo, useRef, useState } from 'react'

import { getCopy } from '../../../i18n'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { affectedStoryboardTargetIds, createStoryboardEventSequence } from '../storyboard/storyboardEventInvalidation'
import { createCanvasPreflightQueue } from './canvasPreflightQueue'
import type { CanvasRunApi } from './canvasRunCommandContracts'

type PreflightResult = Awaited<ReturnType<CanvasRunApi['preflightCanvasNodeGeneration']>>

type PreflightResults = Readonly<{
  byNodeId: ReadonlyMap<string, PreflightResult | undefined>
  workflowId: string
  workflowRevision: number
}>

const backgroundPreflightNodeLimit = 64
// Shared across effects and remounts: old IPCs still count after navigation.
const backgroundPreflightQueue = createCanvasPreflightQueue()
const preflightKey = (workflowId: string, revision: number, nodeId: string) =>
  JSON.stringify([workflowId, revision, nodeId])

export const shouldProjectCanvasPreflightDiagnostics = (
  workflowIsPersisted: boolean,
  generationNodeCount: number,
): boolean => workflowIsPersisted && generationNodeCount > 0

export const projectCanvasPreflightDiagnostic = (
  preflight: PreflightResult,
  language: 'en' | 'zh' = 'en',
): Readonly<{ diagnostic?: string; workflowRevision: number }> => {
  const { workflowRevision } = preflight
  if (preflight.ok) return Object.freeze({ workflowRevision })
  const firstDiagnostic = preflight.diagnostics[0]
  const diagnostic =
    language === 'zh' && preflight.mediaKind === 'audio' && firstDiagnostic?.code === 'model_unconfigured'
      ? getCopy(language).canvas.reasons.modelRequired
      : firstDiagnostic?.message ?? 'Canvas generation preflight failed.'
  return Object.freeze({ workflowRevision, diagnostic })
}

type UseCanvasRunPreflightDiagnosticsOptions = Readonly<{
  api: CanvasRunApi & Partial<Pick<import('../../../../../shared/video').VideoToolApi, 'onStoryboardChanged'>>
  language: 'en' | 'zh'
  persistence: WorkflowAutosaveSnapshot
  workflow: WorkflowDocument
}>

const isGenerationNode = (node: WorkflowDocument['nodes'][number]): boolean =>
  node.type === 'text_generation' ||
  node.type === 'image_generation' ||
  node.type === 'audio_generation' ||
  node.type === 'video_generation'

export const backgroundPreflightNodes = (nodes: WorkflowDocument['nodes'], edges: WorkflowDocument['edges']) => {
  if (nodes.length <= backgroundPreflightNodeLimit) return nodes.filter(isGenerationNode)

  const shotTargets = new Set<string>()
  for (const edge of edges) {
    if (edge.targetHandle === 'shotInput') shotTargets.add(edge.targetNodeId)
  }
  return nodes.filter((node) => isGenerationNode(node) && shotTargets.has(node.id))
}

/**
 * Main remains the source of truth for Canvas eligibility. This only projects
 * its identity-only preflight diagnostics into the existing button state.
 */
export const useCanvasRunPreflightDiagnostics = ({
  api,
  language,
  persistence,
  workflow,
}: UseCanvasRunPreflightDiagnosticsOptions): Readonly<{
  diagnostics: ReadonlyMap<string, string | undefined>
}> => {
  const [results, setResults] = useState<PreflightResults | undefined>()
  const requestVersions = useRef(new Map<string, number>())
  const generationNodes = useMemo(
    () => backgroundPreflightNodes(workflow.nodes, workflow.edges),
    [workflow.nodes, workflow.edges],
  )
  const workflowIsPersisted = persistence.status === 'idle' && persistence.acknowledgedRevision === workflow.revision

  useEffect(() => {
    if (!shouldProjectCanvasPreflightDiagnostics(workflowIsPersisted, generationNodes.length)) return
    let cancelled = false
    const owner = Symbol('canvas-preflight')
    const identity = {
      workflowId: workflow.id,
      expectedWorkflowRevision: workflow.revision,
    }
    setResults({
      byNodeId: new Map(),
      workflowId: identity.workflowId,
      workflowRevision: identity.expectedWorkflowRevision,
    })
    for (const node of generationNodes) {
      const version = (requestVersions.current.get(node.id) ?? 0) + 1
      requestVersions.current.set(node.id, version)
      backgroundPreflightQueue.enqueue(preflightKey(workflow.id, workflow.revision, node.id), owner, () => {
        if (cancelled || requestVersions.current.get(node.id) !== version) return Promise.resolve()
        return api
          .preflightCanvasNodeGeneration({ ...identity, nodeId: node.id })
          .catch(() => {
            // Start performs another Main preflight, so a transient projection
            // failure must not create a durable renderer-only rejection.
            return undefined
          })
          .then((result) => {
            if (cancelled || requestVersions.current.get(node.id) !== version) return
            setResults((current) => {
              if (
                current?.workflowId !== identity.workflowId ||
                current.workflowRevision !== identity.expectedWorkflowRevision
              ) {
                return current
              }
              const byNodeId = new Map(current.byNodeId)
              byNodeId.set(node.id, result)
              return { ...current, byNodeId }
            })
          })
      })
    }
    return () => {
      cancelled = true
      backgroundPreflightQueue.cancel(owner)
    }
  }, [api, generationNodes, workflow.id, workflow.revision, workflowIsPersisted])
  useEffect(() => {
    if (!workflowIsPersisted) return
    let cancelled = false
    const owner = Symbol('canvas-preflight')
    const sequence = createStoryboardEventSequence()
    const unsubscribe = api.onStoryboardChanged?.((incoming) => {
      const event = sequence(incoming)
      if (!event) return
      for (const nodeId of affectedStoryboardTargetIds(workflow, event)) {
        const version = (requestVersions.current.get(nodeId) ?? 0) + 1
        requestVersions.current.set(nodeId, version)
        backgroundPreflightQueue.enqueue(
          preflightKey(workflow.id, workflow.revision, nodeId),
          owner,
          () => {
            if (cancelled || requestVersions.current.get(nodeId) !== version) return Promise.resolve()
            return api
              .preflightCanvasNodeGeneration({
                workflowId: workflow.id,
                expectedWorkflowRevision: workflow.revision,
                nodeId,
              })
              .catch(() => undefined)
              .then((result) => {
                if (cancelled || requestVersions.current.get(nodeId) !== version) return
                setResults((current) => {
                  if (current?.workflowId !== workflow.id || current.workflowRevision !== workflow.revision)
                    return current
                  const byNodeId = new Map(current.byNodeId)
                  byNodeId.set(nodeId, result)
                  return { ...current, byNodeId }
                })
              })
          },
          'event',
        )
      }
    })
    return () => {
      cancelled = true
      backgroundPreflightQueue.cancel(owner)
      unsubscribe?.()
    }
  }, [api, workflow, workflowIsPersisted])

  return useMemo(() => {
    if (!workflowIsPersisted || results?.workflowId !== workflow.id || results.workflowRevision !== workflow.revision) {
      return { diagnostics: new Map<string, string | undefined>() }
    }
    const diagnostics = new Map<string, string | undefined>()
    for (const node of generationNodes) {
      const result = results.byNodeId.get(node.id)
      if (result?.workflowRevision === workflow.revision) {
        diagnostics.set(node.id, projectCanvasPreflightDiagnostic(result, language).diagnostic)
      } else if (!result && results.byNodeId.has(node.id)) {
        diagnostics.set(node.id, undefined)
      }
    }
    return { diagnostics }
  }, [generationNodes, language, results, workflow.id, workflow.revision, workflowIsPersisted])
}
