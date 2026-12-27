import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { PluginDocument, PluginId } from '../../shared/plugins/catalog'

/** Older projects can contain several links. Keep the first in project order
 * without rewriting other nodes or treating derivative outputs as originals. */
export class PluginBoards {
  private readonly links = new Map<string, { boardId: string; nodeId: string; graphRevision: number }>()

  index(boardId: string, graph: WorkflowDocument) {
    const add = (pluginId: PluginId, id: string, nodeId: string) => {
      const key = pluginId + '/' + id
      if (!this.links.has(key)) this.links.set(key, { boardId, nodeId, graphRevision: graph.revision })
    }
    for (const { pluginId, id, nodeId } of pluginSources(graph)) add(pluginId, id, nodeId)
  }

  locate(doc: PluginDocument): PluginDocument {
    const link = this.links.get(doc.pluginId + '/' + doc.id)
    return link ? { ...doc, ...link, attachable: false } : doc
  }
}

/** Only original source nodes bind works, never generated derivatives. */
export function* pluginSources(graph: WorkflowDocument) {
  const source = (pluginId: PluginId, id: string, nodeId: string) => ({ pluginId, id, nodeId })
  for (const node of graph.nodes) {
    switch (node.type) {
      case 'storyboard_source': yield source('storyboard', node.data.bookId, node.id); break
      case 'edit_sequence': if (node.data.editProjectId) yield source('editing', node.data.editProjectId, node.id); break
      case 'director_scene':
      case 'director_stage': yield source('director', node.data.documentId, node.id); break
      case 'photocraft_source': yield source('photocraft', node.data.documentId, node.id); break
      case 'animation_source': yield source('animation', node.data.documentId, node.id); break
    }
  }
}
