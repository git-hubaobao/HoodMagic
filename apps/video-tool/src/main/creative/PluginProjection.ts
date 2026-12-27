import type { WorkflowDocument, WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../shared/animation/contracts'
import { creativeObjectLinks } from './CreativeObjectIdentity'
import type { CreativeProjectService } from './CreativeProjectService'
import { readDirectorExportSnapshot } from '../workbench/director/readDirectorExportSnapshot'
import type { CreativeBusinessPorts } from './tools/CreativeBusinessTools'
import { workerTimelineSummary, type WorkerTimelinePort } from './tools/NativeCanvasSequenceLinked'

type Binding = { nodeId: string; id: string } & (
  | { kind: 'storyboard'; rows: WorkflowStoryboardSourceNode['data']['rowScope'] }
  | { kind: 'director' | 'animation' | 'editing' | 'photocraft'; sourceRevision: number }
)
export type PluginReaders = {
  ports: CreativeBusinessPorts & Partial<WorkerTimelinePort>
  photoEditor?: Pick<import('../photo-editor/PhotoEditorService').PhotoEditorService, 'assertProject' | 'get'>
  animation: Pick<AnimationApi, 'get' | 'renders'>
}

// Pin only the binding, not the source's current revision: editing an original
// need not change the board. Neither upstream edges nor tool args select works.
export function selectedBindings(graph: WorkflowDocument, selected: readonly string[]) {
  const result: Binding[] = []
  for (const node of graph.nodes) {
    if (!selected.includes(node.id)) continue
    const nodeId = node.id
    switch (node.type) {
      case 'storyboard_source':
        result.push({ nodeId, kind: 'storyboard', id: node.data.bookId, rows: node.data.rowScope })
        break
      case 'photocraft_source':
        result.push({ nodeId, kind: 'photocraft', id: node.data.documentId, sourceRevision: node.data.sourceRevision })
        break
      case 'director_stage': case 'director_scene': case 'animation_source':
        result.push({ nodeId, kind: node.type !== 'animation_source' ? 'director' : 'animation',
          id: node.data.documentId, sourceRevision: node.data.sourceRevision })
        break
      case 'edit_sequence':
        if (node.data.editProjectId) result.push({ nodeId, kind: 'editing', id: node.data.editProjectId, sourceRevision: node.data.sequence.revision })
    }
  }
  return result
}

const invalid = () => new Error('Invalid Canvas source')
// An isolated file owns its plugin store (including toolbox works without a
// creative link). A shared profile requires positive project linkage. Timelines
// instead have an exclusive reverse link to the exact board owner and node.
async function assertOwners(projects: CreativeProjectService, projectId: string, bindings: readonly Binding[]) {
  const sources = bindings.filter(b => b.kind !== 'editing')
  if (!sources.length) return
  const [root, links] = await Promise.all([projects.get('settings', 'project-file-root-v2'), projects.list('link')])
  if (root) {
    const roots = await projects.list('project')
    if (root.value.projectId !== projectId || roots.length !== 1 || roots[0]?.id !== projectId) throw invalid()
  }
  for (const source of sources) {
    const owners = creativeObjectLinks(links, source)
    if ((!root && !owners.some(l => l.value.relation === 'owned')) || owners.some(l => l.projectId !== projectId || l.value.parentId != null ||
        (l.value.access !== 'read' && l.value.access !== 'write'))) throw invalid()
  }
}

// The interactive export list initializes recovery. Only inspect persisted
// completions, and resolve an output solely for a selected scene and revision.
async function currentExports(projects: CreativeProjectService, id: string, revision: number) {
  let cursor: { updatedAt: string; id: string } | undefined, count = 0
  for (;;) {
    const page = await projects.store.workbench({ type: 'listOperations', input: {
      kinds: ['director_render'], state: 'completed', limit: 100, ...(cursor ? { cursor } : {}),
    } })
    for (const job of page) {
      const result = job.publicResult as { sceneId?: string; sceneRevision?: number }
      if (result?.sceneId !== id || result.sceneRevision !== revision) continue
      const { output } = await readDirectorExportSnapshot(projects.store, job.id)
      if (output?.snapshot.sceneId === id && output.snapshot.sceneRevision === revision) count++
    }
    if (page.length < 100) return count
    const last = page.at(-1)!
    cursor = { updatedAt: last.updatedAt, id: last.id }
  }
}

async function summary(projects: CreativeProjectService, projectId: string, graph: WorkflowDocument, binding: Binding, { ports, animation, photoEditor }: PluginReaders) {
  const { id, kind } = binding
  if (!id || typeof id !== 'string' || id.trim() !== id || id.length > 256 || /\p{Cc}/u.test(id)) throw invalid()
  if (kind !== 'storyboard' && (!Number.isSafeInteger(binding.sourceRevision) || binding.sourceRevision < (kind === 'editing' ? 0 : 1))) throw invalid()
  switch (kind) {
    case 'storyboard': {
      const doc = await projects.store.workbench({ type: 'getStoryboardBook', input: { bookId: id } })
      if (!doc || doc.book.bookId !== id || doc.book.deletedAt) throw invalid()
      const rows = new Set(doc.rows.filter(r => r.bookId === id && !r.deletedAt).map(r => r.rowId))
      const columns = new Set(doc.columns.filter(c => c.bookId === id && !c.deletedAt).map(c => c.columnId))
      const scope = binding.rows
      const visible = scope.kind === 'all' ? rows : new Set(scope.rowIds)
      if (scope.kind !== 'all' && (scope.kind !== 'selected' || !visible.size || visible.size !== scope.rowIds.length ||
          scope.rowIds.some(row => !rows.has(row)))) throw invalid()
      let adoptedMediaSlots = 0
      for (const cell of doc.cells) {
        if (cell.bookId !== id || !visible.has(cell.rowId) || !columns.has(cell.columnId)) continue
        if (cell.value.kind === 'media' || cell.value.kind === 'motion')
          adoptedMediaSlots += cell.value.slots.filter(slot => !!slot.selectedVersionId).length
      }
      return { revision: doc.book.revision, structureRevision: doc.book.structureRevision, rows: visible.size,
        columns: columns.size, adoptedMediaSlots }
    }
    case 'director': {
      const scene = await projects.store.workbench({ type: 'getDirectorScene', input: { sceneId: id } })
      if (!scene || scene.deletedAt || scene.id !== id || scene.revision < binding.sourceRevision) throw invalid()
      const { objects, cameras, shots, timeline } = scene.content
      return { revision: scene.revision, objects: objects.length, cameras: cameras.length, shots: shots.length,
        frames: timeline.frameCount, fps: timeline.fps, currentExports: await currentExports(projects, id, scene.revision) }
    }
    case 'photocraft': {
      if (!photoEditor || !creativeObjectLinks(await projects.list('link', projectId), binding).length) throw invalid()
      photoEditor.assertProject(projectId)
      const doc = await photoEditor.get(id)
      if (doc.id !== id || doc.revision < binding.sourceRevision) throw invalid()
      return { revision: doc.revision, width: doc.width, height: doc.height, layers: doc.layers.length }
    }
    case 'animation': {
      const doc = await animation.get(id)
      if (doc.deletedAt || doc.id !== id || doc.revision < binding.sourceRevision) throw invalid()
      const { layers, audio, frameCount, fps } = doc.content
      const renders = await animation.renders(id)
      return { revision: doc.revision, layers: layers.length, audioTracks: audio.length, frames: frameCount, fps,
        currentRenders: renders.filter(r => r.animationId === id && r.sourceRevision === doc.revision &&
          r.state === 'succeeded' && r.contentId).length }
    }
    case 'editing': {
      const timeline = await ports[workerTimelineSummary]?.(graph, binding.nodeId)
      if (!timeline) throw invalid()
      const { revision, tracks, clips, subtitleCues, durationMs } = timeline
      return { revision, tracks, clips, subtitleCues, durationMs }
    }
  }
}

export async function selectedShotText(projects:CreativeProjectService,projectId:string,graph:WorkflowDocument,selected:readonly string[]) {
  const bindings=selectedBindings(graph,selected).filter(b=>b.kind==='storyboard')
  await assertOwners(projects,projectId,bindings)
  const result=[]
  let remaining=12000
  for (const binding of bindings) {
    if (binding.kind!=='storyboard' || binding.rows.kind!=='selected') continue
    const doc=await projects.store.workbench({type:'getStoryboardBook',input:{bookId:binding.id}})
    if(!doc || doc.book.deletedAt || doc.book.bookId!==binding.id || binding.rows.rowIds.length>32) throw invalid()
    const rows=binding.rows.rowIds.map(rowId=>{
      const row=doc.rows.find(r=>r.rowId===rowId && !r.deletedAt && r.bookId===binding.id)
      if(!row) throw invalid()
      const pieces=doc.cells.flatMap(cell=>{
        if(cell.rowId!==rowId || cell.bookId!==binding.id || (cell.value.kind!=='text' && cell.value.kind!=='motion')) return []
        const column=doc.columns.find(c=>c.columnId===cell.columnId && !c.deletedAt)
        if(column?.binding.kind!=='prompt') return []
        const text=cell.value.text.trim()
        if(!text || /[a-z]:[\\/]|\\\\|(?:file|https?):|(?:^|\s)\/\S+\/|bearer\s|api[_ -]?key|sk-[\w-]{12,}/iu.test(text)) return []
        remaining-=text.length
        if(remaining<0) throw invalid()
        return [{role:column.binding.role,text}]
      })
      return {shot:/^\d{1,10}$/u.test(row.shotNumber)?row.shotNumber:'',pieces}
    })
    result.push({node:binding.nodeId,revision:doc.book.revision,rows})
  }
  await assertOwners(projects,projectId,bindings)
  return result
}

export async function pluginProjections(projects: CreativeProjectService, projectId: string, graph: WorkflowDocument,
  selected: readonly string[], readers: PluginReaders) {
  const bindings = selectedBindings(graph, selected)
  await assertOwners(projects, projectId, bindings)
  const result = new Map<string, Record<string, number | string | boolean>>()
  for (const binding of bindings) {
    const fields = await summary(projects, projectId, graph, binding, readers)
    // No dynamic labels, paths, IDs, cell values, code, previews or native errors.
    if (!Object.values(fields).every(n => Number.isSafeInteger(n) && n >= 0)) throw invalid()
    result.set(binding.nodeId, { kind: binding.kind, readOnly: true, ...fields })
  }
  await assertOwners(projects, projectId, bindings)
  return result
}
