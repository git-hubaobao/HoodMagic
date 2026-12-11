import type { WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import {
  encodeWorkflowAssetMention,
  encodeWorkflowMaterialMention,
  parseWorkflowMaterialMentions,
  parseWorkflowPromptMentions,
} from './workflowMention'

export type WorkflowReferenceKind =
  | 'node'
  | 'edge'
  | 'asset'
  | 'snapshot'
  | 'output'
  | 'run'
  | 'artifact'
  | 'input'
  | 'annotation'
  | 'content'
export type WorkflowReference = Readonly<{
  kind: WorkflowReferenceKind
  id: string
  ownership: 'graph' | 'immutable'
  path: string
}>
export type WorkflowReferenceMapper = (reference: WorkflowReference) => string

/** A frozen input keeps its producer even when its editable target is copied. */
export function workflowEdgeHasFixedOwner(node: WorkflowNode, edge: WorkflowEdge): boolean {
  if (edge.binding?.mode === 'pinned' || edge.binding?.mode === 'imported' || edge.binding?.mode === 'asset')
    return true
  if (edge.targetNodeId !== node.id) return false
  if (node.type === 'image_generation') return node.data.imageEditorSource?.edgeId === edge.id
  if (node.type !== 'video_generation') return false
  return [node.data, ...Object.values(node.data.videoOperationDrafts ?? {})].some(
    (data) =>
      data.frameInputs?.slots.some((slot) => slot.edgeId === edge.id) ||
      (data.primarySource && data.primarySource.kind !== 'asset' && data.primarySourceNodeId === edge.sourceNodeId),
  )
}

/** Explicit schema traversal. Arbitrary user strings, provider parameters and user document text are not searched. */
export function mapWorkflowNodeReferences<T extends WorkflowNode>(node: T, mapper: WorkflowReferenceMapper): T {
  const clone = structuredClone(node)
  if (clone.type === 'edit_sequence') {
    const sequence = clone.data.sequence
    clone.id = mapper({ kind: 'node', id: clone.id, ownership: 'graph', path: 'node.id' })
    clone.data.sequence = { ...sequence, tracks: sequence.tracks.map((track, trackIndex) => ({
      ...track, clips: track.clips.map((clip, clipIndex) => {
        const path = `node.data.sequence.tracks.${trackIndex}.clips.${clipIndex}.source`
        return { ...clip, source: { ...clip.source,
          nodeId: mapper({ kind: 'node', id: clip.source.nodeId, ownership: 'graph', path: `${path}.nodeId` }),
          assetId: mapper({ kind: clip.source.archive ? 'input' : clip.source.output ? 'content' : 'asset',
            id: clip.source.assetId, ownership: 'immutable', path: `${path}.assetId` }),
        } }
      }),
    })) }
    return clone
  }
  type RecordValue = Record<string, unknown>
  const record = (value: unknown): RecordValue | undefined =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : undefined
  const field = (
    value: RecordValue,
    key: string,
    kind: WorkflowReferenceKind,
    path: string,
    ownership: WorkflowReference['ownership'] = 'immutable',
  ) => {
    if (typeof value[key] === 'string') value[key] = mapper({ kind, id: value[key], ownership, path: `${path}.${key}` })
  }
  const reference = (value: unknown, path: string, ownership: WorkflowReference['ownership'] = 'immutable') => {
    const item = record(value)
    if (!item) return
    field(item, 'sourceNodeId', 'node', path, ownership)
    field(item, 'edgeId', 'edge', path, 'graph')
    for (const [key, kind] of [
      ['assetId', 'asset'],
      ['snapshotId', 'snapshot'],
      ['outputId', 'output'],
      ['runId', 'run'],
      ['artifactId', 'artifact'],
      ['inputId', 'input'],
    ] as const)
      field(item, key, kind, path)
  }
  const prompt = (data: RecordValue, key: string, path: string) => {
    if (typeof data[key] !== 'string') return
    data[key] = parseWorkflowMaterialMentions(data[key])
      .map((segment) => {
        if (segment.type === 'text')
          return parseWorkflowPromptMentions(segment.text)
            .map((legacy) =>
              legacy.type === 'text'
                ? legacy.text
                : encodeWorkflowAssetMention(
                    mapper({ kind: 'asset', id: legacy.assetId, ownership: 'immutable', path: `${path}.${key}` }),
                  ),
            )
            .join('')
        if (segment.bindingId.startsWith('annotation-')) return segment.marker
        if (segment.bindingId.startsWith('edge:'))
          return encodeWorkflowMaterialMention(
            `edge:${mapper({ kind: 'edge', id: segment.bindingId.slice(5), ownership: 'graph', path: `${path}.${key}` })}`,
          )
        const body = segment.bindingId.slice(7),
          separator = body.indexOf(':asset:')
        const nodeId = separator < 0 ? body : body.slice(0, separator)
        const mappedNode = mapper({ kind: 'node', id: nodeId, ownership: 'graph', path: `${path}.${key}` })
        const suffix =
          separator < 0
            ? ''
            : `:asset:${mapper({ kind: 'asset', id: body.slice(separator + 7), ownership: 'immutable', path: `${path}.${key}` })}`
        return encodeWorkflowMaterialMention(`direct:${mappedNode}${suffix}`)
      })
      .join('')
  }
  const edge = (value: WorkflowEdge, path: string, fixed: boolean) => {
    const item = value as unknown as RecordValue
    field(item, 'id', 'edge', path, 'graph')
    field(item, 'sourceNodeId', 'node', path, fixed ? 'immutable' : 'graph')
    field(item, 'targetNodeId', 'node', path, 'graph')
    reference(value.binding, `${path}.binding`, fixed ? 'immutable' : 'graph')
  }
  const data = (value: RecordValue, path: string, incomingEdges: readonly WorkflowEdge[] = []) => {
    prompt(value, 'prompt', path)
    prompt(value, 'generationPrompt', path)
    reference(value.sourceAsset, `${path}.sourceAsset`)
    reference(value.imageEditorSource, `${path}.imageEditorSource`, 'immutable')
    reference(value.primarySource, `${path}.primarySource`)
    field(
      value,
      'primarySourceNodeId',
      'node',
      path,
      record(value.primarySource)?.kind === 'asset' &&
        !incomingEdges.some(
          (edge) =>
            edge.sourceNodeId === value.primarySourceNodeId &&
            (edge.binding?.mode === 'pinned' || edge.binding?.mode === 'imported' || edge.binding?.mode === 'asset'),
        )
        ? 'graph'
        : 'immutable',
    )
    reference(value.binding, `${path}.binding`)
    reference(value.source, `${path}.source`)
    reference(value.reference, `${path}.reference`)
    reference(value.selection, `${path}.selection`)
    field(value, 'selectedRunId', 'run', path)
    field(value, 'selectedOutputId', 'output', path)
    field(value, 'assetId', 'asset', path)
    field(value, 'outputAssetId', 'asset', path)
    for (const key of [
      'invocationInputs',
      'imageReferenceAssets',
      'operationReferenceAssets',
      'audioReferenceAssets',
      'attachments',
    ]) {
      if (Array.isArray(value[key]))
        value[key].forEach((item, index) => {
          reference(item, `${path}.${key}.${index}`)
        })
    }
    const recipe = record(value.transferRecipe)
    if (Array.isArray(recipe?.inputs))
      recipe.inputs.forEach((item, index) => {
        const input = record(item)
        if (!input) return
        reference(input, `${path}.transferRecipe.inputs.${index}`)
        field(input, 'contentId', 'content', `${path}.transferRecipe.inputs.${index}`)
      })
    const annotation = record(value.annotationDocument)
    if (annotation) field(annotation, 'id', 'annotation', `${path}.annotationDocument`)
    const frame = record(value.frameInputs)
    if (Array.isArray(frame?.slots))
      frame.slots.forEach((slot, index) => {
        const item = record(slot)
        if (!item) return
        const slotPath = `${path}.frameInputs.slots.${index}`
        reference(item, slotPath, 'immutable')
        reference(item.source, `${slotPath}.source`)
      })
    const storyboardDraft=record(record(value.storyboardInput)?.localDraft)
    if (storyboardDraft) data(storyboardDraft, `${path}.storyboardInput.localDraft`, incomingEdges)
    const drafts = record(value.videoOperationDrafts)
    if (drafts)
      for (const [mode, draft] of Object.entries(drafts))
        if (record(draft)) data(record(draft)!, `${path}.videoOperationDrafts.${mode}`, incomingEdges)
    const sourceDrafts = record(value.videoOperationSourceDrafts)
    if (sourceDrafts)
      for (const [key, draft] of Object.entries(sourceDrafts))
        if (record(draft)) data(record(draft)!, `${path}.videoOperationSourceDrafts.${key}`, incomingEdges)
    const modes = record(record(value.audioContent)?.modePrompts)
    if (modes) for (const mode of Object.keys(modes)) prompt(modes, mode, `${path}.audioContent.modePrompts`)
  }
  const walk = (value: WorkflowNode, path: string, incomingEdges: readonly WorkflowEdge[] = []) => {
    field(value as unknown as RecordValue, 'id', 'node', path, 'graph')
    if (value.type === 'compatibility') {
      const archive = value.data.archive
      const kinds: Record<string, WorkflowReferenceKind> = {
        nodes: 'node',
        edges: 'edge',
        materials: 'asset',
        snapshots: 'snapshot',
        outputs: 'output',
        inputs: 'input',
        annotations: 'annotation',
      }
      archive.identityMap = Object.fromEntries(
        Object.entries(archive.identityMap).map(([kind, values]) => [
          kind,
          Object.fromEntries(
            Object.entries(values).map(([original, current]) => [
              original,
              kinds[kind]
                ? mapper({
                    kind: kinds[kind]!,
                    id: current,
                    ownership: 'immutable',
                    path: `${path}.data.archive.identityMap.${kind}.${original}`,
                  })
                : current,
            ]),
          ),
        ]),
      )
      archive.identityMap = {
        ...archive.identityMap,
        nodes: { ...archive.identityMap.nodes, [archive.originalId]: value.id },
      }
      archive.attachments = archive.attachments.map((item, index) => ({
        ...item,
        id: mapper({
          kind: item.kind === 'material' ? 'asset' : item.kind === 'snapshot' ? 'snapshot' : 'input',
          id: item.id,
          ownership: 'immutable',
          path: `${path}.data.archive.attachments.${index}`,
        }),
      }))
      return
    }
    if ('importedSelection' in value) reference(value.importedSelection, `${path}.importedSelection`)
    data(value.data as unknown as RecordValue, `${path}.data`, incomingEdges)
    if (value.type === 'prompt') prompt(value.data, 'text', `${path}.data`)
    if ('materialOrigin' in value && value.materialOrigin) {
      const fixed = value.materialOrigin.incomingEdges.map((item) =>
        workflowEdgeHasFixedOwner(value.materialOrigin!.node, item),
      )
      walk(value.materialOrigin.node, `${path}.materialOrigin.node`, value.materialOrigin.incomingEdges)
      value.materialOrigin.incomingEdges.forEach((item, index) => {
        edge(item, `${path}.materialOrigin.incomingEdges.${index}`, fixed[index]!)
      })
    }
  }
  walk(clone, 'node')
  return clone
}
export function visitWorkflowNodeReferences(node: WorkflowNode, visitor: (reference: WorkflowReference) => void): void {
  mapWorkflowNodeReferences(node, (reference) => {
    visitor(reference)
    return reference.id
  })
}
