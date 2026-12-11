import type { WorkflowDocument, WorkflowEdge, WorkflowImportedResultRef } from '@hoodmagic/video-core'
import { useEffect, useRef, useState } from 'react'
import type {
  ImportedResultMedia,
  ImportedResultPreview,
  ImportedResultSummary,
} from '../../../../../shared/workbench/importedResults'
import { useImportedCanvasResults } from '../../projects/ImportedCanvasResultsContext'

export const composerImportedReferenceKey = (reference: WorkflowImportedResultRef): string =>
  JSON.stringify([reference.snapshotId, reference.outputId])

export type ComposerImportedReferences = Readonly<{
  workflowId: string
  workspaceItemId: string
  summaries: readonly ImportedResultSummary[]
  previews: ReadonlyMap<string, ImportedResultPreview>
  failed: ReadonlySet<string>
  loading: boolean
  error: boolean
}>

/** Display ownership follows the fixed edge, independently of the node's active selection. */
export function composerImportedReference(
  workflow: WorkflowDocument,
  edge: WorkflowEdge,
  summaries: readonly ImportedResultSummary[],
): { reference: WorkflowImportedResultRef; mediaKind: ImportedResultMedia; name: string } | undefined {
  const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
  const binding = edge.binding
  const reference =
    binding?.mode === 'imported'
      ? { snapshotId: binding.snapshotId, outputId: binding.outputId }
      : source?.type === 'imported_result' && !binding
        ? source.data.reference
        : undefined
  if (!source || !reference || (binding && (binding.mode !== 'imported' || binding.sourceNodeId !== source.id)))
    return undefined
  const snapshot = summaries.find((item) => item.id === reference.snapshotId)
  const output = snapshot?.outputs.find((item) => item.id === reference.outputId)
  if (
    !snapshot ||
    !output ||
    snapshot.workflowId !== workflow.id ||
    snapshot.workspaceItemId !== workflow.projectId ||
    snapshot.mediaKind !== output.mediaKind ||
    edge.sourceHandle !== output.mediaKind ||
    edge.targetHandle !==
      ({ image: 'referenceImages', video: 'referenceVideos', audio: 'referenceAudios', text: 'prompt' } as const)[
        output.mediaKind
      ]
  )
    return undefined
  if (source.type === 'imported_result') {
    if (
      source.data.mediaKind !== output.mediaKind ||
      source.data.reference.snapshotId !== reference.snapshotId ||
      source.data.reference.outputId !== reference.outputId
    )
      return undefined
  } else if (
    snapshot.sourceNodeId !== source.id ||
    (source.type !== `${output.mediaKind}_generation` && source.type !== `${output.mediaKind}_asset`)
  )
    return undefined
  return { reference, mediaKind: output.mediaKind, name: output.name }
}

/** Reuses Main's scoped preview cache; neither selections nor bindings are mutated. */
export function useCanvasComposerImportedReferences(
  workflow: WorkflowDocument,
  nodeId: string,
  enabled = true,
): ComposerImportedReferences {
  const imported = useImportedCanvasResults()
  const summaries = imported?.summaries
  const preview = imported?.preview
  const edges = workflow.edges.filter(
    (edge) =>
      edge.targetNodeId === nodeId &&
      (edge.binding?.mode === 'imported' ||
        workflow.nodes.some((source) => source.id === edge.sourceNodeId && source.type === 'imported_result')),
  )
  const scope = JSON.stringify([
    workflow.projectId,
    workflow.id,
    nodeId,
    enabled,
    edges.map((edge) => {
      const source = workflow.nodes.find((source) => source.id === edge.sourceNodeId)
      return [edge, source?.type, source?.type === 'imported_result' ? source.data : undefined]
    }),
  ])
  const ownsContext = imported?.workflow.id === workflow.id && imported.workflow.projectId === workflow.projectId
  const waiting = !ownsContext || !summaries || imported.loading
  const error = Boolean(imported?.error)
  const liveQuery = useRef({ scope, summaries, preview })
  liveQuery.current = { scope, summaries, preview }
  const [state, setState] = useState<{
    scope: string
    summaries: typeof summaries
    preview: typeof preview
    previews: ReadonlyMap<string, ImportedResultPreview>
    failed: ReadonlySet<string>
  }>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: scope captures the exact edge/endpoints and owner; mutable source selection, position and unrelated workflow edits must not invalidate a fixed preview.
  useEffect(() => {
    let active = true
    const live = () =>
      active &&
      liveQuery.current.scope === scope &&
      liveQuery.current.summaries === summaries &&
      liveQuery.current.preview === preview
    setState({ scope, summaries, preview, previews: new Map(), failed: new Set() })
    if (enabled && !waiting && !error && preview && summaries) {
      const requested = new Set<string>()
      for (const edge of edges) {
        const resolved = composerImportedReference(workflow, edge, summaries)
        if (!resolved) continue
        const key = composerImportedReferenceKey(resolved.reference)
        if (requested.has(key)) continue
        requested.add(key)
        void preview(resolved.reference).then(
          (value) => {
            if (!live()) return
            setState((current) =>
              current?.scope === scope
                ? {
                    ...current,
                    previews: new Map(current.previews).set(key, value),
                  }
                : current,
            )
          },
          () => {
            if (!live()) return
            setState((current) =>
              current?.scope === scope
                ? {
                    ...current,
                    failed: new Set(current.failed).add(key),
                  }
                : current,
            )
          },
        )
      }
    }
    return () => {
      active = false
    }
  }, [scope, summaries, preview, enabled, waiting, error])
  const current =
    !waiting && !error && state?.scope === scope && state.summaries === summaries && state.preview === preview
      ? state
      : undefined
  return {
    workflowId: workflow.id,
    workspaceItemId: workflow.projectId,
    summaries: waiting || error ? [] : (summaries ?? []),
    previews: current?.previews ?? new Map(),
    failed: current?.failed ?? new Set(),
    loading: waiting,
    error,
  }
}
