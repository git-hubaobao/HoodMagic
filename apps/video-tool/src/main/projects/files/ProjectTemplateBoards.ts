import { creativeFingerprint } from '../../creative/CreativeStore'
import { randomUUID } from 'node:crypto'
import type { WorkflowEdge, WorkflowNode } from '@hoodmagic/video-core'
import {
  PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT,
  PORTABLE_STORYBOARD_CANVAS_SCHEMA, PORTABLE_STORYBOARD_DOCUMENT, type PortableProjectBundle,
} from '../../../shared/workbench/portableProject'
import type { CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { validatePortableBundleRelationships } from '../../workbench/projects/PortableProjectValidation'
import { createCanvasTemplateBlueprint } from '../../workbench/templates/CanvasTemplateBlueprint'
import type { ProjectFileEdits } from './ProjectFileEdits'
import type { ProjectCapture } from './ProjectFileModel'
import { ProjectTemplateBoardGraph } from './ProjectTemplateBoardGraph'

type Plugins = { storyboards: CreativeArchivePayload['storyboards']; edits: ProjectFileEdits }

// The root plugin projection owns the fresh book. Nested canvases must use that
// exact shell, not the captured copy (which can contain every historical take).
function nestedBooks(nodes: readonly WorkflowNode[], root: Plugins['storyboards']) {
  const ids = new Set<string>()
  for (const node of nodes) {
    if (node.type === 'storyboard_source') ids.add(node.data.bookId)
    if (node.type === 'video_generation' && node.data.storyboardInput?.source) ids.add(node.data.storyboardInput.source.bookId)
  }
  if (!ids.size) return undefined
  const books = root.books.filter(b => ids.has(b.document.book.bookId))
  if (books.length !== ids.size || books.some(b => b.snapshots.length || b.versions.length || b.retainedOnly))
    throw new Error('project_template_storyboard_shell_missing_or_not_empty')
  return { version: root.version, scope: root.scope, books, contents: [], bindingHints: [] }
}

function samePorts(before: readonly WorkflowEdge[] = [], after: readonly WorkflowEdge[] = []) {
  const edges = new Map(after.map(edge => [edge.id, edge]))
  return before.length === after.length && before.every(edge => {
    const other = edges.get(edge.id)
    return other && edge.sourceNodeId === other.sourceNodeId && edge.targetNodeId === other.targetNodeId &&
      edge.sourceHandle === other.sourceHandle && edge.targetHandle === other.targetHandle && edge.order === other.order && edge.inputRole === other.inputRole
  })
}

/** Synchronous, in-memory projection. No reads of source entries, project paths,
 * credentials, material bytes, provider catalogs or generation services. */
export function projectTemplateBoards(capture: ProjectCapture, plugins: Plugins): { boards: ProjectCapture['boards']; missing: string[] } {
  const boards: ProjectCapture['boards'] = new Map(), missing: string[] = []
  for (const [boardId, { bundle: { canvas } }] of capture.boards) {
    const graph = new ProjectTemplateBoardGraph(boardId, plugins.edits)
    const nodes = graph.nodes(canvas.nodes)
    const { x, y, zoom } = canvas.viewport
    const edges = canvas.edges.map(edge => graph.edge(edge))
    const archivedEdges = canvas.archivedEdges?.map(edge => graph.edge(edge))
    const storyboards = nestedBooks(nodes, plugins.storyboards)
    const schema = storyboards ? PORTABLE_STORYBOARD_CANVAS_SCHEMA : PORTABLE_CANVAS_SCHEMA
    const title = `画板 ${boards.size + 1}`
    const structure: PortableProjectBundle = {
      manifest: {
        format: PORTABLE_PROJECT_FORMAT, formatVersion: storyboards ? 2 : 1, canvasSchema: schema,
        documents: storyboards ? { ...PORTABLE_PROJECT_DOCUMENTS, storyboards: PORTABLE_STORYBOARD_DOCUMENT } : PORTABLE_PROJECT_DOCUMENTS,
        title, packageId: randomUUID(), createdAt: new Date().toISOString(), producerVersion: 'hoodmagic-desktop/1',
        files: [], runtimeBindingHints: graph.hints, externalDependencies: graph.dependencies,
      },
      canvas: { schema, name: title, viewport: { x, y, zoom }, nodes, edges, ...(archivedEdges ? { archivedEdges } : {}),
        groups: canvas.groups.map(({ id, color }, i) => ({ id, name: `分组 ${i + 1}`, ...(color ? { color } : {}) })) },
      materials: graph.materials, results: [], inputs: [], ...(storyboards ? { storyboards } : {}),
    }
    // Uses the native closure walk and assemblePortableProject. Never feed the
    // source to the blueprint directly: even no-examples mode keeps pinned bytes.
    const { assembled, requiredSlots } = createCanvasTemplateBlueprint(structure, [], { title, includeExamples: false })
    const projected = assembled.bundle.canvas
    if (projected.nodes.length !== nodes.length || projected.nodes.some((n, i) => n.type !== nodes[i]?.type || n.id !== nodes[i]?.id) ||
        assembled.bundle.materials.length !== graph.materials.length || !samePorts(edges, projected.edges) || !samePorts(archivedEdges, projected.archivedEdges))
      throw new Error('project_template_board_structure_changed')
    validatePortableBundleRelationships(assembled.bundle)
    const ordinals = new Map(nodes.map((node, i) => [node.id, i + 1]))
    for (const slot of requiredSlots) if (slot.required) missing.push(`${title} · 节点 ${ordinals.get(slot.nodeId)} · ${slot.field}：${slot.label}`)
    if (missing.length > 10000) throw new Error('project_template_too_many_slots')
    boards.set(boardId, assembled)
  }
  return { boards, missing }
}

// Normal project archives may contain pinned results, source recipes and
// model choices. Imported templates must already be in the inert language.
export function assertTemplateBoard(boardId:string,bundle:PortableProjectBundle,plugins:Plugins) {
  const graph=new ProjectTemplateBoardGraph(boardId,plugins.edits,true)
  const {canvas}=bundle
  const same=(a:unknown,b:unknown)=>creativeFingerprint(a)===creativeFingerprint(b)
  const nodes=graph.nodes(canvas.nodes)
  const edges=[...canvas.edges,...(canvas.archivedEdges??[])]
  if(bundle.inputs.length||bundle.results.length||bundle.transferredHistories?.length||
     !same(nodes,canvas.nodes)||!same(edges.map(e=>graph.edge(e)),edges)||
     !same(bundle.storyboards??null,nestedBooks(nodes,plugins.storyboards)??null)||
     graph.materials.length!==bundle.materials.length||bundle.materials.some(m=>m.content.kind!=='missing'||
       !graph.materials.some(v=>v.id===m.id&&v.name===m.name&&v.mediaKind===m.mediaKind)||!!m.fromResult||!!m.libraryOrigin||!!m.directorExportId)||
     bundle.manifest.externalDependencies.some(dep=>dep.kind!=='missing_original'))throw new Error('project_template_nonportable_board')
}
