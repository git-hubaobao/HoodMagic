import { createHash } from 'node:crypto'
import { visitWorkflowNodeReferences } from '@hoodmagic/video-core'
import type { PortableProjectBundle, PortableExternalDependency } from '../../../shared/workbench/portableProject'

/** Business-reference gaps are durable content facts, separate from container integrity. */
export function withPortableArchiveDiagnostics(bundle: PortableProjectBundle): PortableProjectBundle {
  const missing = new Map(bundle.manifest.externalDependencies.map(item => [item.id, item]))
  const nodes = new Set(bundle.canvas.nodes.map(node => node.id))
  const indexes: Record<string, ReadonlySet<string>> = {
    node: nodes, edge: new Set([...bundle.canvas.edges, ...(bundle.canvas.archivedEdges ?? [])].map(edge => edge.id)),
    asset: new Set(bundle.materials.map(item => item.id)), snapshot: new Set(bundle.results.map(item => item.id)),
    output: new Set(bundle.results.flatMap(item => item.outputs.map(output => output.id))),
    input: new Set(bundle.inputs.map(item => item.inputId)), annotation: new Set(bundle.inputs.filter(item => item.kind === 'video_annotation').map(item => item.inputId)),
  }
  const add = (nodeId: string, kind: string, id: string, slot: string) => {
    const key = 'unresolved-' + createHash('sha256').update(JSON.stringify([nodeId, kind, id, slot])).digest('hex')
    const item: PortableExternalDependency = { id: key, kind: 'missing_original',
      label: kind === 'node' || kind === 'edge' ? '断开的画板引用 / Disconnected Canvas reference' : '素材待补齐 / Missing content',
      reason: '原有引用已保留，迁移不受影响；生成前需补齐。 / The original reference is retained. Restore it before generation.',
      references: [{ nodeId, slot }] }
    missing.set(key, item)
  }
  for (const node of bundle.canvas.nodes) visitWorkflowNodeReferences(node, ref => {
    if (ref.path.includes('.identityMap.')) return // Mapping provenance is not an active dependency.
    const index = indexes[ref.kind]
    if (index && !index.has(ref.id)) add(node.id, ref.kind, ref.id, ref.path.slice(0, 200))
  })
  for (const edge of [...bundle.canvas.edges, ...(bundle.canvas.archivedEdges ?? [])]) {
    if (!nodes.has(edge.sourceNodeId)) add(edge.targetNodeId, 'node', edge.sourceNodeId, 'edge_source')
    if (!nodes.has(edge.targetNodeId)) add(edge.sourceNodeId, 'node', edge.targetNodeId, 'edge_target')
    if (edge.binding?.mode === 'imported') {
      if (!indexes.snapshot!.has(edge.binding.snapshotId) || !indexes.output!.has(edge.binding.outputId)) add(edge.sourceNodeId, 'snapshot', edge.binding.snapshotId, 'edge_output')
    }
  }
  return { ...bundle, manifest: { ...bundle.manifest, externalDependencies: [...missing.values()] } }
}
